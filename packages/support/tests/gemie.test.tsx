import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  SupportLauncher,
  SupportProvider,
  SupportWidget,
  type SupportConfig,
  useSupport,
} from '../src';
import { MESSAGES } from '../src/i18n';
import { createOxySupport, type OxySupportApi } from '../src/embed';
import { chatCalls, conversation, delta, DONE, fakeApi, json, sse } from './support/fake-api';
import { $, say, shadowOf, typeAndSend, waitForText } from './support/dom';
import { fakeTurnstile } from './support/turnstile';

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

let container: HTMLDivElement;
let root: Root;
let api: ReturnType<typeof fakeApi>;
let hook: ReturnType<typeof useSupport> | undefined;
let turnstile: ReturnType<typeof fakeTurnstile> | undefined;

function Probe() {
  hook = useSupport();
  return null;
}

const render = async (config: SupportConfig) =>
  act(async () =>
    root.render(
      <SupportProvider config={config}>
        <Probe />
        <SupportLauncher />
        <SupportWidget />
      </SupportProvider>,
    ),
  );
const launcher = () => shadowOf(container, 'launcher');
const widget = () => shadowOf(container, 'widget');
const panelReady = () => vi.waitFor(() => expect(widget().querySelector('.panel')).not.toBeNull());
const open = async (config: SupportConfig) => {
  await render(config);
  await act(async () => hook?.open());
  await panelReady();
};

const OXANA = {
  name: 'Oxana',
  avatarUrl: 'https://api.gemies.ai/support/avatar/oxana.png',
  accentColor: '#7c3aed',
};
const identityRoute =
  (over: Record<string, unknown> = {}) =>
  () =>
    json({
      tenantId: 'oxy',
      gemie: OXANA,
      verification: { provider: 'turnstile', siteKey: '0x4AAAA-site-key' },
      ...over,
    });
const answer = () => sse([conversation('conv-1'), delta('Hello, '), delta('I can help.'), DONE]);

const routes = (over: Parameters<typeof fakeApi>[0] = {}) => ({
  'GET /support/identity': identityRoute(),
  'POST /support/session': () => json({ token: 'sess-1', expiresInSeconds: 1800 }),
  'POST /support/chat': answer,
  'POST /support/handoff': () => json({ conversationId: 'conv-1' }),
  ...over,
});
const useApi = (over: Parameters<typeof fakeApi>[0] = {}) => {
  api = fakeApi(routes(over));
  vi.stubGlobal('fetch', api.fetch);
};

beforeEach(() => {
  container = document.createElement('div');
  document.body.append(container);
  root = createRoot(container);
  hook = undefined;
  turnstile = undefined;
  useApi();
});

afterEach(async () => {
  await act(async () => root.unmount());
  container.remove();
  turnstile?.uninstall();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

describe('the gemie named by the server', () => {
  it('is on the launcher at once, and on everything the panel says', async () => {
    await render({ tenantId: 'oxy' });
    await vi.waitFor(() =>
      expect($(launcher(), 'button.launcher').getAttribute('aria-label')).toBe(
        say('en', 'launcherLabel', 'Oxana'),
      ),
    );
    expect($(launcher(), 'button.launcher').getAttribute('aria-label')).toBe(
      'Chat with Oxana, our AI assistant',
    );
    expect($(launcher(), '[role=tooltip]').textContent).toBe('Chat with Oxana, our AI assistant');

    await act(async () => hook?.open());
    await panelReady();
    expect($(widget(), '.panel').getAttribute('aria-label')).toBe(
      'Chat with Oxana, our AI assistant',
    );
    expect($(widget(), '.name').textContent).toBe('Oxana');
    expect($(widget(), '.notice').textContent).toBe(
      'You are talking to Oxana, an AI assistant, not a person.',
    );
    expect($(widget(), '.msg').textContent).toContain("I'm Oxana, an AI assistant.");

    const logo = $<HTMLImageElement>(widget(), '.logo');
    expect(logo.hidden).toBe(false);
    expect(logo.getAttribute('src')).toBe(OXANA.avatarUrl);
    expect(logo.getAttribute('alt')).toBe('Oxana (AI)');
    expect(logo.getAttribute('referrerpolicy')).toBe('no-referrer');
    expect($(widget(), '.root').style.getPropertyValue('--accent')).toBe('#7c3aed');
  });

  it('labels the answers, and the wait for them, with its name, in every language', async () => {
    turnstile = fakeTurnstile();
    let finish: (() => void) | undefined;
    useApi({
      'POST /support/chat': async () => {
        await new Promise<void>((resolve) => {
          finish = resolve;
        });
        return answer();
      },
    });
    await open({ tenantId: 'oxy', locale: 'es' });
    await act(async () => typeAndSend(widget(), 'hola'));
    await vi.waitFor(() =>
      expect($(widget(), '.typing').textContent).toBe('Oxana está escribiendo…'),
    );
    await act(async () => finish?.());
    await waitForText(widget(), 'I can help.');
    const speakers = [...widget().querySelectorAll('.msg .sr')].map((el) => el.textContent);
    expect(speakers).toEqual(['Oxana (IA): ', 'Tú: ', 'Oxana (IA): ']);
    expect($(widget(), '.notice').textContent).toBe(
      'Estás hablando con Oxana, un asistente de IA, no con una persona.',
    );
  });

  it("lets the host's own branding override the server's, field by field", async () => {
    await open({
      tenantId: 'oxy',
      branding: {
        name: 'Oxy Help',
        logoUrl: 'https://cdn.example.com/logo.png',
        accentColor: '#0a7',
      },
    });
    await vi.waitFor(() =>
      expect(api.calls.some((c) => c.url.includes('/support/identity'))).toBe(true),
    );
    await act(async () => new Promise((resolve) => setTimeout(resolve, 20)));
    expect($(widget(), '.name').textContent).toBe('Oxy Help');
    expect($(widget(), '.logo').getAttribute('src')).toBe('https://cdn.example.com/logo.png');
    expect($(widget(), '.root').style.getPropertyValue('--accent')).toBe('#0a7');
    expect($(widget(), '.notice').textContent).toBe(
      'You are talking to Oxy Help, an AI assistant, not a person.',
    );

    // A host that sets only the name keeps the server's photo and colour.
    await render({ tenantId: 'oxy', branding: { name: 'Oxy Help' } });
    expect($(widget(), '.logo').getAttribute('src')).toBe(OXANA.avatarUrl);
    expect($(widget(), '.root').style.getPropertyValue('--accent')).toBe('#7c3aed');
  });

  it('works with a generic name when the identity cannot be had, and asks once more at the next open', async () => {
    useApi({ 'GET /support/identity': () => json({}, 503) });
    await render({ tenantId: 'oxy', locale: 'de' });
    await act(async () => new Promise((resolve) => setTimeout(resolve, 20)));
    const button = $(launcher(), 'button.launcher');
    expect(button.getAttribute('aria-label')).toBe(say('de', 'launcherLabel'));
    expect(button.getAttribute('aria-label')).toBe(
      'Mit Kundenservice, unserem KI-Assistenten, chatten',
    );

    await act(async () => hook?.open());
    await panelReady();
    expect($(widget(), '.name').textContent).toBe(MESSAGES.de.defaultName);
    expect($<HTMLImageElement>(widget(), '.logo').hidden).toBe(true);
    await act(async () => new Promise((resolve) => setTimeout(resolve, 20)));
    expect(api.calls.filter((c) => c.url.includes('/support/identity'))).toHaveLength(2);

    // And it still chats: the server decides about the check.
    await act(async () => typeAndSend(widget(), 'Hallo'));
    await waitForText(widget(), 'I can help.');
    expect(chatCalls(api.calls)).toHaveLength(1);
  });

  it('is the same in the script embed, which runs the same controller', async () => {
    document.body.innerHTML = '';
    const embed: OxySupportApi = createOxySupport(document);
    try {
      embed.init({ tenantId: 'oxy', locale: 'fr' });
      await vi.waitFor(() =>
        expect(
          $(shadowOf(document.body, 'embed'), 'button.launcher').getAttribute('aria-label'),
        ).toBe('Discuter avec Oxana, notre assistant IA'),
      );
      embed.open();
      await vi.waitFor(() =>
        expect(shadowOf(document.body, 'embed').querySelector('.name')?.textContent).toBe('Oxana'),
      );
      expect($(shadowOf(document.body, 'embed'), '.notice').textContent).toBe(
        'Vous parlez à Oxana, un assistant IA, pas à une personne.',
      );
    } finally {
      embed.destroy();
    }
  });
});

describe('the human check, in the panel', () => {
  it('waits for the first message, then checks, gets a session, and sends the message with it', async () => {
    const fake = fakeTurnstile('manual');
    turnstile = fake;
    await open({ tenantId: 'oxy', locale: 'en' });
    await act(async () => new Promise((resolve) => setTimeout(resolve, 20)));
    expect(fake.api.render).not.toHaveBeenCalled(); // not at page load, not at open

    await act(async () => typeAndSend(widget(), 'Where is my order?'));
    await vi.waitFor(() => expect(fake.rendered).toHaveLength(1));
    const [shown] = fake.rendered;
    expect(widget().querySelector('.challenge')).toBe(shown?.host);
    expect(shown?.options).toMatchObject({
      sitekey: '0x4AAAA-site-key',
      appearance: 'interaction-only',
      language: 'en',
    });
    expect($(widget(), '.typing').textContent).toBe('Checking that you are human…');
    expect(chatCalls(api.calls)).toHaveLength(0);

    await act(async () => fake.callback('the-token'));
    await waitForText(widget(), 'I can help.');
    const session = api.calls.find((c) => c.url.endsWith('/support/session'));
    expect(session?.body).toMatchObject({
      tenantId: 'oxy',
      locale: 'en',
      turnstileToken: 'the-token',
    });
    const [chat] = chatCalls(api.calls);
    expect(chat?.headers['X-Support-Session']).toBe('sess-1');
    expect(chat?.body?.messages).toEqual([{ role: 'user', content: 'Where is my order?' }]);
    expect(fake.removed).toEqual(['widget-1']);
    expect($(widget(), '.typing').hidden).toBe(true);

    // A second message needs no second check.
    await act(async () => typeAndSend(widget(), 'And the invoice?'));
    await vi.waitFor(() => expect(chatCalls(api.calls)).toHaveLength(2));
    expect(fake.rendered).toHaveLength(1);
  });

  it('never checks a signed-in person', async () => {
    turnstile = fakeTurnstile();
    await open({ tenantId: 'oxy', getAuthToken: () => 'oxy-token' });
    await act(async () => typeAndSend(widget(), 'hi'));
    await waitForText(widget(), 'I can help.');
    expect(turnstile.api.render).not.toHaveBeenCalled();
    expect(api.calls.some((c) => c.url.endsWith('/support/session'))).toBe(false);
    expect(chatCalls(api.calls)[0]?.headers['X-Support-Session']).toBeUndefined();
  });

  it('takes the widget away when the page removes the chat in the middle of the check', async () => {
    turnstile = fakeTurnstile('manual');
    await open({ tenantId: 'oxy' });
    await act(async () => new Promise((resolve) => setTimeout(resolve, 20)));
    await act(async () => typeAndSend(widget(), 'hi'));
    await vi.waitFor(() => expect(turnstile?.rendered).toHaveLength(1));
    await act(async () => root.unmount());
    expect(turnstile.removed).toEqual(['widget-1']);
    root = createRoot(container);
  });

  const expectFormForAPerson = async (notice: string) => {
    await vi.waitFor(() => expect($<HTMLElement>(widget(), 'form.handoff').hidden).toBe(false));
    expect($<HTMLElement>(widget(), 'form.composer').hidden).toBe(true);
    const form = $(widget(), 'form.handoff');
    expect($<HTMLInputElement>(form, 'input[type=email]')).toBeTruthy();
    expect($(form, 'button[type=submit]').textContent).toBe('Request a person');
    // Why, in words, beside the form, with the support address in view.
    const bar = $<HTMLElement>(widget(), '.bar[data-kind=error]');
    expect(bar.hidden).toBe(false);
    expect(bar.closest('[hidden]')).toBeNull();
    expect(bar.textContent).toContain(notice);
    const link = $<HTMLAnchorElement>(form, 'a');
    expect(link.href).toBe('mailto:support@oxy.so');
    expect($<HTMLElement>(form, 'a').closest('p')?.hidden).toBe(false);
    expect(form.textContent).toContain('support@oxy.so');
  };
  const config = { tenantId: 'oxy', branding: { supportEmail: 'support@oxy.so' } } as const;

  it('turns to the form for a person, with the support address, when the script cannot load', async () => {
    // No `window.turnstile`, and the script fails.
    const append = vi.spyOn(document.head, 'append');
    await open(config);
    await act(async () => new Promise((resolve) => setTimeout(resolve, 20)));
    await act(async () => typeAndSend(widget(), 'hi'));
    await vi.waitFor(() => expect(append).toHaveBeenCalled());
    const script = append.mock.calls
      .flat()
      .find((n): n is HTMLScriptElement => n instanceof HTMLScriptElement);
    expect(script?.src).toContain('challenges.cloudflare.com/turnstile/v0/api.js');
    await act(async () => script?.dispatchEvent(new Event('error')));
    await expectFormForAPerson('Chat is unavailable right now.');
    expect(chatCalls(api.calls)).toHaveLength(0);
  });

  it('turns to the form for a person when the server says the check is unavailable', async () => {
    turnstile = fakeTurnstile();
    useApi({ 'POST /support/session': () => json({ error: 'verification_unavailable' }, 503) });
    await open(config);
    await act(async () => new Promise((resolve) => setTimeout(resolve, 20)));
    await act(async () => typeAndSend(widget(), 'hi'));
    await expectFormForAPerson('Chat is unavailable right now.');
  });

  it('turns to the form for a person when the server takes no signed-out chat (verification: null)', async () => {
    turnstile = fakeTurnstile();
    useApi({ 'GET /support/identity': identityRoute({ verification: null }) });
    await open(config);
    await act(async () => new Promise((resolve) => setTimeout(resolve, 20)));
    await act(async () => typeAndSend(widget(), 'hi'));
    await expectFormForAPerson('Chat is unavailable right now.');
    expect(turnstile.api.render).not.toHaveBeenCalled();
  });

  it('turns to the form for a person when the assistant is out of budget or busy', async () => {
    turnstile = fakeTurnstile();
    useApi({
      'POST /support/chat': () =>
        sse(['event: alia.error\ndata: {"error":{"code":"support_budget_exhausted"}}\n\n']),
    });
    await open(config);
    await act(async () => new Promise((resolve) => setTimeout(resolve, 20)));
    await act(async () => typeAndSend(widget(), 'hi'));
    await expectFormForAPerson('Chat is unavailable right now.');

    // The visitor can go back to the chat, and is told why it does not answer.
    const form = $(widget(), 'form.handoff');
    await act(async () => $<HTMLButtonElement>(form, 'button[type=button]').click());
    expect($<HTMLElement>(widget(), 'form.composer').hidden).toBe(false);
    expect($(widget(), '.bar[data-kind=error]').textContent).toContain(
      'Chat is unavailable right now.',
    );
    expect($<HTMLElement>(widget(), '.bar [class=link], .bar button.btn').hidden).toBe(true); // no "Try again"
  });

  it('sends the request for a person with the words of the chat, and no session', async () => {
    turnstile = fakeTurnstile();
    useApi({ 'GET /support/identity': identityRoute({ verification: null }) });
    await open(config);
    await act(async () => new Promise((resolve) => setTimeout(resolve, 20)));
    await act(async () => typeAndSend(widget(), 'my order is missing'));
    await expectFormForAPerson('Chat is unavailable right now.');
    const form = $<HTMLFormElement>(widget(), 'form.handoff');
    $<HTMLInputElement>(form, 'input[type=email]').value = 'me@example.com';
    await act(async () =>
      form.dispatchEvent(new Event('submit', { bubbles: true, cancelable: true })),
    );
    await vi.waitFor(() => expect(form.textContent).toContain(MESSAGES.en.handoffSent));
    const call = api.calls.find((c) => c.url.endsWith('/support/handoff'));
    expect(call?.headers['X-Support-Session']).toBeUndefined();
    expect(call?.body).toMatchObject({
      email: 'me@example.com',
      transcript: [{ role: 'user', content: 'my order is missing' }],
    });
  });
});
