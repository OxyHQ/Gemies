import { act, StrictMode } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  SupportLauncher,
  SupportProvider,
  SupportWidget,
  type SupportConfig,
  useSupport,
} from '../src';
import * as reactEntry from '../src/react';
import { MESSAGES } from '../src/i18n';
import { chatCalls, conversation, delta, DONE, fakeApi, json, sse } from './support/fake-api';
import { $, say, shadowOf, typeAndSend, waitForText } from './support/dom';

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

let container: HTMLDivElement;
let root: Root;
let api: ReturnType<typeof fakeApi>;
let hook: ReturnType<typeof useSupport> | undefined;

function Probe() {
  hook = useSupport();
  return <output data-open={String(hook.isOpen)} data-unread={String(hook.unread)} />;
}

function App({ config, strict = false }: { config: SupportConfig; strict?: boolean }) {
  const tree = (
    <SupportProvider config={config}>
      <Probe />
      <SupportLauncher />
      <SupportWidget />
    </SupportProvider>
  );
  return strict ? <StrictMode>{tree}</StrictMode> : tree;
}

const render = async (config: SupportConfig, strict = false) => {
  await act(async () => root.render(<App config={config} strict={strict} />));
};
const settle = () => act(async () => new Promise((resolve) => setTimeout(resolve, 20)));

const probe = (): string => {
  const { open, unread } = $(container, 'output').dataset;
  return `${open}:${unread}`;
};
const launcher = () => shadowOf(container, 'launcher');
const widget = () => shadowOf(container, 'widget');
const panelReady = () => vi.waitFor(() => expect(widget().querySelector('.panel')).not.toBeNull());

beforeEach(() => {
  container = document.createElement('div');
  document.body.append(container);
  root = createRoot(container);
  hook = undefined;
  api = fakeApi({
    'POST /support/chat': () =>
      sse([conversation('conv-1'), delta('Hello, '), delta('I can help.'), DONE]),
    'POST /support/handoff': () => json({ conversationId: 'conv-1' }),
    'GET /v1/action-approvals': () => json({ approvals: [] }),
  });
  vi.stubGlobal('fetch', api.fetch);
});

afterEach(async () => {
  await act(async () => root.unmount());
  container.remove();
  vi.unstubAllGlobals();
});

describe('exports', () => {
  it('serves the same surface from the root entry and /react', () => {
    expect(reactEntry.SupportProvider).toBe(SupportProvider);
    expect(reactEntry.SupportLauncher).toBe(SupportLauncher);
    expect(reactEntry.SupportWidget).toBe(SupportWidget);
    expect(reactEntry.useSupport).toBe(useSupport);
  });

  it('refuses to be used outside a provider', () => {
    const errors = vi.spyOn(console, 'error').mockImplementation(() => undefined);
    const lone = document.createElement('div');
    const loneRoot = createRoot(lone);
    expect(() => act(() => loneRoot.render(<SupportLauncher />))).toThrow(/SupportProvider/);
    errors.mockRestore();
  });
});

describe('SupportLauncher', () => {
  it('is an accessible, localized button bottom-right by default', async () => {
    await render({ tenantId: 'oxy', locale: 'es' });
    const shadow = launcher();
    const button = $<HTMLButtonElement>(shadow, 'button.launcher');
    expect(button.getAttribute('aria-label')).toBe(say('es', 'launcherLabel'));
    expect(button.getAttribute('aria-expanded')).toBe('false');
    expect(button.getAttribute('aria-haspopup')).toBe('dialog');
    expect(button.type).toBe('button');
    const tooltip = $(shadow, '[role=tooltip]');
    expect(tooltip.textContent).toBe(say('es', 'launcherLabel'));
    expect(button.getAttribute('aria-describedby')).toBe(tooltip.id);
    expect($(shadow, '.root').dataset.position).toBe('bottom-right');
  });

  it('goes bottom-left, takes the accent, and reads on it', async () => {
    await render({
      tenantId: 'oxy',
      branding: { position: 'bottom-left', accentColor: '#ffe066' },
    });
    const rootEl = $<HTMLElement>(launcher(), '.root');
    expect(rootEl.dataset.position).toBe('bottom-left');
    expect(rootEl.style.getPropertyValue('--accent')).toBe('#ffe066');
    expect(rootEl.style.getPropertyValue('--on-accent')).toBe('#000000');
  });

  it('opens and closes the chat, and says which', async () => {
    await render({ tenantId: 'oxy' });
    const button = $<HTMLButtonElement>(launcher(), 'button.launcher');
    await act(async () => button.click());
    expect(button.getAttribute('aria-expanded')).toBe('true');
    expect(probe()).toBe('true:0');
    await act(async () => button.click());
    expect(button.getAttribute('aria-expanded')).toBe('false');
  });

  it('shows a dot, and says so, when an answer finishes behind a closed panel', async () => {
    let finish: (() => void) | undefined;
    api = fakeApi({
      'POST /support/chat': async () => {
        await new Promise<void>((resolve) => {
          finish = resolve;
        });
        return sse([delta('late'), DONE]);
      },
    });
    vi.stubGlobal('fetch', api.fetch);
    await render({ tenantId: 'oxy', locale: 'fr' });
    await act(async () => hook?.open());
    await panelReady();
    await act(async () => typeAndSend(widget(), 'question'));
    await act(async () => hook?.close());
    await act(async () => {
      finish?.();
      await new Promise((resolve) => setTimeout(resolve, 30));
    });
    expect(probe()).toBe('false:1');
    const button = $<HTMLButtonElement>(launcher(), 'button.launcher');
    expect($<HTMLElement>(launcher(), '.badge').hidden).toBe(false);
    expect(button.getAttribute('aria-label')).toBe(
      `${say('fr', 'launcherLabel')}. ${MESSAGES.fr.launcherUnread}`,
    );
    await act(async () => button.click());
    expect($<HTMLElement>(launcher(), '.badge').hidden).toBe(true);
  });
});

describe('SupportWidget', () => {
  it('draws nothing of the panel until it is first opened, then loads it', async () => {
    await render({ tenantId: 'oxy' });
    expect(widget().querySelector('.panel')).toBeNull();
    expect(chatCalls(api.calls)).toHaveLength(0);
    await act(async () => hook?.open());
    await panelReady();
    const panel = $(widget(), '.panel');
    expect(panel.getAttribute('role')).toBe('dialog');
    expect(panel.getAttribute('aria-label')).toBe(say('en', 'launcherLabel'));
    expect(panel.hidden).toBe(false);
  });

  it('tells the visitor it is an AI, in the header and in the first message', async () => {
    await render({ tenantId: 'oxy' });
    await act(async () => hook?.open());
    await panelReady();
    const notice = $(widget(), '.notice');
    expect(notice.textContent).toBe('You are talking to Support, an AI assistant, not a person.');
    expect(notice.getAttribute('role')).toBe('note');
    const first = $(widget(), '.msg');
    expect(first.textContent).toContain("I'm Support, an AI assistant.");
    // It stays once the conversation has begun.
    await act(async () => typeAndSend(widget(), 'hi'));
    await waitForText(widget(), 'I can help.');
    expect($(widget(), '.notice').textContent).toBe(say('en', 'aiNoticeBanner'));
  });

  it('sends the notice version with every request', async () => {
    await render({ tenantId: 'oxy', aiNoticeVersion: '2027-03-v9' });
    await act(async () => hook?.open());
    await panelReady();
    await act(async () => typeAndSend(widget(), 'hi'));
    await waitForText(widget(), 'I can help.');
    expect(chatCalls(api.calls)[0]?.body?.aiNoticeVersion).toBe('2027-03-v9');
  });

  it('talks to signed-out visitors: no token, tenant and context in the request', async () => {
    await render({ tenantId: 'oxy', locale: 'de', clientContext: '/pricing' });
    await act(async () => hook?.open());
    await panelReady();
    await act(async () => typeAndSend(widget(), 'What does it cost?'));
    await waitForText(widget(), 'Hello, I can help.');

    const [call] = chatCalls(api.calls);
    expect(call?.headers.Authorization).toBeUndefined();
    expect(call?.headers['X-Support-Tenant']).toBe('oxy');
    expect(call?.body).toMatchObject({
      tenantId: 'oxy',
      locale: 'de',
      clientContext: '/pricing',
      messages: [{ role: 'user', content: 'What does it cost?' }],
    });
    expect($<HTMLTextAreaElement>(widget(), 'textarea').value).toBe('');
    expect(widget().textContent).toContain('What does it cost?');
  });

  it('offers to sign in, and calls the host, only when the host has a sign-in', async () => {
    const onRequestSignIn = vi.fn();
    await render({ tenantId: 'oxy', onRequestSignIn, locale: 'it' });
    await act(async () => hook?.open());
    await panelReady();
    const bar = $<HTMLElement>(widget(), '.bar:not([data-kind])');
    expect(bar.hidden).toBe(false);
    expect(bar.textContent).toContain(MESSAGES.it.signInPrompt);
    await act(async () => $<HTMLButtonElement>(bar, 'button').click());
    expect(onRequestSignIn).toHaveBeenCalledTimes(1);
  });

  it('does not offer to sign in when the host has no sign-in, or when signed in', async () => {
    await render({ tenantId: 'oxy' });
    await act(async () => hook?.open());
    await panelReady();
    expect($<HTMLElement>(widget(), '.bar:not([data-kind])').hidden).toBe(true);

    await act(async () => hook?.close());
    await render({ tenantId: 'oxy', onRequestSignIn: () => undefined, getAuthToken: () => 'tok' });
    await act(async () => hook?.open());
    await settle();
    expect($<HTMLElement>(widget(), '.bar:not([data-kind])').hidden).toBe(true);
  });

  it('talks to signed-in people with their Oxy session', async () => {
    await render({ tenantId: 'oxy', getAuthToken: async () => 'oxy-session' });
    await act(async () => hook?.open());
    await panelReady();
    await act(async () => typeAndSend(widget(), 'Why was I charged?'));
    await waitForText(widget(), 'I can help.');
    expect(chatCalls(api.calls)[0]?.headers.Authorization).toBe('Bearer oxy-session');
  });

  it('draws the assistant as text, never as markup, and links only http(s)', async () => {
    api = fakeApi({
      'POST /support/chat': () =>
        sse([
          delta('<img src=x onerror="window.__pwned=1"> see https://oxy.so/help. '),
          delta(
            'and javascript:alert(1) and [x](javascript:alert(2)) <b onmouseover="window.__pwned=2">bold</b>',
          ),
          DONE,
        ]),
    });
    vi.stubGlobal('fetch', api.fetch);
    await render({ tenantId: 'oxy' });
    await act(async () => hook?.open());
    await panelReady();
    await act(async () => typeAndSend(widget(), 'hi'));
    await waitForText(widget(), 'javascript:alert(1)');
    expect(widget().querySelector('.log img')).toBeNull();
    expect((window as { __pwned?: number }).__pwned).toBeUndefined();
    const links = [...widget().querySelectorAll<HTMLAnchorElement>('.msg a')];
    expect(links.map((a) => a.href)).toEqual(['https://oxy.so/help']);
    expect(links[0]?.rel).toBe('noopener noreferrer');
    expect(links[0]?.target).toBe('_blank');
  });

  it('says so and offers a retry when the service cannot be reached', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn(async () => Promise.reject(new TypeError('offline'))),
    );
    await render({ tenantId: 'oxy', locale: 'es' });
    await act(async () => hook?.open());
    await panelReady();
    await act(async () => typeAndSend(widget(), 'hola'));
    await vi.waitFor(() =>
      expect($<HTMLElement>(widget(), '.bar[data-kind=error]').hidden).toBe(false),
    );
    expect($(widget(), '.bar[data-kind=error]').textContent).toContain(MESSAGES.es.errorNetwork);
    expect($(widget(), '.bar[data-kind=error]').getAttribute('role')).toBe('alert');

    vi.stubGlobal('fetch', api.fetch);
    await act(async () => $<HTMLButtonElement>(widget(), '.bar[data-kind=error] button').click());
    await waitForText(widget(), 'I can help.');
    expect($<HTMLElement>(widget(), '.bar[data-kind=error]').hidden).toBe(true);
  });

  it('closes on Escape and gives focus back to the launcher', async () => {
    await render({ tenantId: 'oxy' });
    await act(async () => $<HTMLButtonElement>(launcher(), 'button.launcher').click());
    await panelReady();
    const input = $<HTMLTextAreaElement>(widget(), 'textarea');
    await act(async () => input.focus());
    expect(widget().activeElement).toBe(input);
    await act(async () => {
      input.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
    });
    expect($<HTMLElement>(widget(), '.panel').hidden).toBe(true);
    expect(probe()).toBe('false:0');
    expect(launcher().activeElement).toBe($(launcher(), 'button.launcher'));
  });

  it('keeps Shift+Enter for a new line and does not send while composing', async () => {
    await render({ tenantId: 'oxy' });
    await act(async () => hook?.open());
    await panelReady();
    const input = $<HTMLTextAreaElement>(widget(), 'textarea');
    input.value = 'draft';
    input.dispatchEvent(
      new KeyboardEvent('keydown', {
        key: 'Enter',
        shiftKey: true,
        bubbles: true,
        cancelable: true,
      }),
    );
    input.dispatchEvent(
      new KeyboardEvent('keydown', {
        key: 'Enter',
        isComposing: true,
        bubbles: true,
        cancelable: true,
      }),
    );
    await settle();
    expect(chatCalls(api.calls)).toHaveLength(0);
    expect(input.value).toBe('draft');
  });

  it('switches language in place when the locale changes', async () => {
    await render({ tenantId: 'oxy', locale: 'en' });
    await act(async () => hook?.open());
    await panelReady();
    await act(async () => typeAndSend(widget(), 'hi'));
    await waitForText(widget(), 'I can help.');
    await render({ tenantId: 'oxy', locale: 'ja' });
    expect($(widget(), '.notice').textContent).toBe(say('ja', 'aiNoticeBanner'));
    expect($(launcher(), 'button.launcher').getAttribute('aria-label')).toBe(
      say('ja', 'launcherLabel'),
    );
    expect(widget().textContent).toContain('I can help.'); // the conversation is not lost
    expect(widget().textContent).toContain(say('ja', 'openingMessage'));
  });

  it('is right to left in Arabic', async () => {
    await render({ tenantId: 'oxy', locale: 'ar' });
    expect($<HTMLElement>(launcher(), '.root').dir).toBe('rtl');
    await render({ tenantId: 'oxy', locale: 'en' });
    expect($<HTMLElement>(launcher(), '.root').dir).toBe('ltr');
  });

  it('starts a conversation with a draft in the composer, without sending it', async () => {
    await render({ tenantId: 'oxy' });
    await act(async () => hook?.startConversation('I want a refund'));
    await panelReady();
    expect($<HTMLTextAreaElement>(widget(), 'textarea').value).toBe('I want a refund');
    expect($<HTMLElement>(widget(), '.panel').hidden).toBe(false);
    expect(chatCalls(api.calls)).toHaveLength(0);
    // The visitor sends it when they choose.
    await act(async () => typeAndSend(widget(), 'I want a refund'));
    await waitForText(widget(), 'I can help.');
    expect(chatCalls(api.calls)).toHaveLength(1);
  });

  it('starts a new conversation from the header once there is one', async () => {
    await render({ tenantId: 'oxy' });
    await act(async () => hook?.open());
    await panelReady();
    expect($<HTMLElement>(widget(), '.icon').hidden).toBe(true);
    await act(async () => typeAndSend(widget(), 'hi'));
    await waitForText(widget(), 'I can help.');
    const fresh = $<HTMLButtonElement>(widget(), '.head .icon');
    expect(fresh.hidden).toBe(false);
    expect(fresh.getAttribute('aria-label')).toBe(MESSAGES.en.newConversation);
    await act(async () => fresh.click());
    expect(widget().textContent).not.toContain('I can help.');
  });

  it('uses the tenant name and logo in the header, and the default otherwise', async () => {
    await render({
      tenantId: 'oxy',
      branding: {
        name: 'Oxy Help',
        subtitle: 'We reply fast',
        logoUrl: 'https://cdn.example.com/logo.png',
      },
    });
    await act(async () => hook?.open());
    await panelReady();
    expect($(widget(), '.name').textContent).toBe('Oxy Help');
    expect($(widget(), '.subtitle').textContent).toBe('We reply fast');
    const logo = $<HTMLImageElement>(widget(), '.logo');
    expect(logo.hidden).toBe(false);
    expect(logo.getAttribute('src')).toBe('https://cdn.example.com/logo.png');
    await render({ tenantId: 'oxy', locale: 'ko' });
    expect($(widget(), '.name').textContent).toBe(MESSAGES.ko.defaultName);
    expect($<HTMLElement>(widget(), '.logo').hidden).toBe(true);
  });
});

describe('confirm-gated writes (ADR 0044)', () => {
  const card = (status: string) => ({
    id: 'ap-1',
    preview: { title: 'Refund €20', fields: [{ name: 'amount', label: 'Amount', value: '€20' }] },
    status,
  });

  it('shows the draft as a card the person can approve', async () => {
    let status = 'pending';
    api = fakeApi({
      'POST /support/chat': () => sse([conversation('conv-1'), delta('I drafted it.'), DONE]),
      'GET /v1/action-approvals': () => json({ approvals: [card(status)] }),
      'POST /v1/action-approvals/ap-1/approve': () => {
        status = 'executed';
        return json({});
      },
    });
    vi.stubGlobal('fetch', api.fetch);
    await render({ tenantId: 'oxy', getAuthToken: () => 'tok', locale: 'de' });
    await act(async () => hook?.open());
    await panelReady();
    await act(async () => typeAndSend(widget(), 'refund'));
    await vi.waitFor(() => expect(widget().querySelector('.card')).not.toBeNull());

    const cardEl = $(widget(), '.card');
    expect(cardEl.textContent).toContain(MESSAGES.de.approvalTitle);
    expect(cardEl.textContent).toContain('Refund €20');
    expect(cardEl.textContent).toContain('€20');
    const [approve, reject] = [...cardEl.querySelectorAll<HTMLButtonElement>('button')];
    expect(approve?.textContent).toBe(MESSAGES.de.approvalApprove);
    expect(reject?.textContent).toBe(MESSAGES.de.approvalReject);

    await act(async () => approve?.click());
    await vi.waitFor(() =>
      expect($(widget(), '.card .state').textContent).toBe(MESSAGES.de.approvalDone),
    );
    expect(
      api.calls.some(
        (c) => c.method === 'POST' && c.url.endsWith('/v1/action-approvals/ap-1/approve'),
      ),
    ).toBe(true);
    expect(widget().querySelectorAll('.card button')).toHaveLength(0);
  });

  it('never shows cards to a signed-out visitor', async () => {
    api = fakeApi({
      'POST /support/chat': () => sse([delta('hi'), DONE]),
      'GET /v1/action-approvals': () => json({ approvals: [card('pending')] }),
    });
    vi.stubGlobal('fetch', api.fetch);
    await render({ tenantId: 'oxy' });
    await act(async () => hook?.open());
    await panelReady();
    await act(async () => typeAndSend(widget(), 'hi'));
    await waitForText(widget(), 'hi');
    expect(widget().querySelector('.card')).toBeNull();
  });
});

describe('talking to a person', () => {
  const open = async (config: SupportConfig) => {
    await render(config);
    await act(async () => hook?.open());
    await panelReady();
  };
  const person = () => $<HTMLButtonElement>(widget(), '.foot button');

  it('offers it in the footer, with the support address as a fallback', async () => {
    await open({ tenantId: 'oxy', locale: 'fr', branding: { supportEmail: 'support@oxy.so' } });
    expect(person().textContent).toBe(MESSAGES.fr.talkToPerson);
    const link = $<HTMLAnchorElement>(widget(), '.foot a');
    expect(link.href).toBe('mailto:support@oxy.so');
    expect($(widget(), '.foot p').textContent).toBe(
      'Vous pouvez aussi nous écrire à support@oxy.so.',
    );
  });

  it('shows no address when the tenant gave none', async () => {
    await open({ tenantId: 'oxy' });
    expect($<HTMLElement>(widget(), '.foot p').hidden).toBe(true);
  });

  it('asks a signed-out visitor for an email, checks it, and sends the request', async () => {
    const onHandoff = vi.fn();
    await open({
      tenantId: 'oxy',
      onHandoff,
      branding: { supportEmail: 'support@oxy.so' },
      clientContext: '/help',
    });
    await act(async () => typeAndSend(widget(), 'my order is missing'));
    await waitForText(widget(), 'I can help.');
    await act(async () => person().click());

    const form = $<HTMLFormElement>(widget(), 'form.handoff');
    expect(form.hidden).toBe(false);
    expect($<HTMLElement>(widget(), 'form.composer').hidden).toBe(true);
    expect(form.textContent).toContain(MESSAGES.en.handoffIntro);

    const email = $<HTMLInputElement>(form, 'input[type=email]');
    email.value = 'not an email';
    await act(async () =>
      form.dispatchEvent(new Event('submit', { bubbles: true, cancelable: true })),
    );
    expect($<HTMLElement>(form, '.field-error').hidden).toBe(false);
    expect(email.getAttribute('aria-invalid')).toBe('true');
    expect(api.calls.some((c) => c.url.endsWith('/support/handoff'))).toBe(false);

    email.value = 'me@example.com';
    await act(async () =>
      form.dispatchEvent(new Event('submit', { bubbles: true, cancelable: true })),
    );
    await vi.waitFor(() => expect(form.textContent).toContain(MESSAGES.en.handoffSent));

    const call = api.calls.find((c) => c.url.endsWith('/support/handoff'));
    expect(call?.url).toBe('https://api.gemies.ai/support/handoff');
    expect(call?.body).toMatchObject({
      tenantId: 'oxy',
      email: 'me@example.com',
      conversationId: 'conv-1',
      clientContext: '/help',
      transcript: [
        { role: 'user', content: 'my order is missing' },
        { role: 'assistant', content: 'Hello, I can help.' },
      ],
    });
    expect(onHandoff).toHaveBeenCalledWith({ conversationId: 'conv-1' });
    expect($<HTMLAnchorElement>(form, 'a').href).toBe('mailto:support@oxy.so');

    await act(async () => $<HTMLButtonElement>(form, 'button[type=button]').click());
    expect(form.hidden).toBe(true);
    expect($<HTMLElement>(widget(), 'form.composer').hidden).toBe(false);
  });

  it('asks a signed-in person for nothing, and sends their session', async () => {
    await open({ tenantId: 'oxy', getAuthToken: () => 'tok' });
    await act(async () => person().click());
    await settle();
    const form = $<HTMLFormElement>(widget(), 'form.handoff');
    expect($<HTMLElement>(form, 'input[type=email]').closest<HTMLElement>('div')?.hidden).toBe(
      true,
    );
    expect(form.textContent).toContain(MESSAGES.en.handoffIntroSignedIn);
    await act(async () =>
      form.dispatchEvent(new Event('submit', { bubbles: true, cancelable: true })),
    );
    await vi.waitFor(() => expect(form.textContent).toContain(MESSAGES.en.handoffSent));
    expect(api.calls.find((c) => c.url.endsWith('/support/handoff'))?.headers.Authorization).toBe(
      'Bearer tok',
    );
  });

  it('says so, and shows the address, when the request fails', async () => {
    api = fakeApi({ 'POST /support/handoff': () => json({}, 503) });
    vi.stubGlobal('fetch', api.fetch);
    await open({ tenantId: 'oxy', branding: { supportEmail: 'support@oxy.so' }, locale: 'pt' });
    await act(async () => person().click());
    const form = $<HTMLFormElement>(widget(), 'form.handoff');
    $<HTMLInputElement>(form, 'input[type=email]').value = 'me@example.com';
    await act(async () =>
      form.dispatchEvent(new Event('submit', { bubbles: true, cancelable: true })),
    );
    await vi.waitFor(() => expect(form.textContent).toContain(MESSAGES.pt.handoffFailed));
    const fallback = [...form.querySelectorAll<HTMLElement>('p')].find((p) =>
      p.textContent?.includes('support@oxy.so'),
    );
    expect(fallback?.hidden).toBe(false);
  });
});

describe('React lifecycle', () => {
  it('works under StrictMode, which mounts and unmounts every effect twice', async () => {
    await render({ tenantId: 'oxy' }, true);
    const button = $<HTMLButtonElement>(launcher(), 'button.launcher');
    await act(async () => button.click());
    await panelReady();
    expect(launcher().querySelectorAll('button.launcher')).toHaveLength(1);
    expect(widget().querySelectorAll('.panel')).toHaveLength(1);
    await act(async () => typeAndSend(widget(), 'hi'));
    await waitForText(widget(), 'I can help.');
  });

  it('starts a new conversation for a new tenant, and keeps it for a new locale', async () => {
    await render({ tenantId: 'oxy' });
    await act(async () => hook?.open());
    await panelReady();
    await act(async () => typeAndSend(widget(), 'hi'));
    await waitForText(widget(), 'I can help.');
    await render({ tenantId: 'oxy', locale: 'de' });
    expect(widget().textContent).toContain('I can help.');
    await render({ tenantId: 'acme' });
    await settle();
    expect(widget().textContent).not.toContain('I can help.');
  });

  it('removes what it drew when it unmounts', async () => {
    await render({ tenantId: 'oxy' });
    await act(async () => hook?.open());
    await panelReady();
    await act(async () => root.render(<div />));
    expect(document.querySelector('[data-oxy-support]')).toBeNull();
  });

  it('refuses a tenant it cannot use, while rendering', async () => {
    const errors = vi.spyOn(console, 'error').mockImplementation(() => undefined);
    const lone = createRoot(document.createElement('div'));
    await expect(
      act(async () => lone.render(<SupportProvider config={{ tenantId: '' }} />)),
    ).rejects.toThrow(/tenantId/);
    errors.mockRestore();
  });
});
