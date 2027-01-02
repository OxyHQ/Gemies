import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  autoInit,
  configFromScript,
  createOxySupport,
  findEmbedScript,
  type OxySupportApi,
} from '../src/embed';
import { SupportConfigError } from '../src/config';
import { MESSAGES, SUPPORT_LOCALES, translate } from '../src/i18n';
import {
  chatCalls,
  conversation,
  delta,
  DONE,
  fakeApi,
  flush,
  json,
  sse,
} from './support/fake-api';
import { $, shadowOf, typeAndSend, waitForText } from './support/dom';

let api: ReturnType<typeof fakeApi>;
let support: OxySupportApi;

const scriptTag = (attributes: Record<string, string>): HTMLScriptElement => {
  const script = document.createElement('script');
  script.src = 'https://oxy.so/support/embed.js';
  script.async = true;
  for (const [name, value] of Object.entries(attributes)) script.setAttribute(name, value);
  document.head.append(script);
  return script;
};

const embed = () => shadowOf(document.body, 'embed');
const panelReady = () => vi.waitFor(() => expect(embed().querySelector('.panel')).not.toBeNull());

beforeEach(() => {
  document.head.innerHTML = '';
  document.body.innerHTML = '';
  document.documentElement.removeAttribute('lang');
  api = fakeApi({
    'POST /support/chat': () =>
      sse([conversation('conv-1'), delta('Hi, '), delta('how can I help?'), DONE]),
    'POST /support/handoff': () => json({}),
  });
  vi.stubGlobal('fetch', api.fetch);
  support = createOxySupport(document);
});

afterEach(() => {
  support.destroy();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
  delete (window as { OxySupport?: unknown }).OxySupport;
});

describe('configFromScript', () => {
  it('reads the data-* attributes of the documented one-line embed', () => {
    const script = scriptTag({
      'data-tenant': 'oxy',
      'data-locale': 'pt-BR',
      'data-api-base': 'https://api.gemies.ai',
      'data-support-email': 'support@oxy.so',
      'data-name': 'Oxy Help',
      'data-subtitle': 'Ask us',
      'data-accent-color': '#0a7',
      'data-logo-url': 'https://oxy.so/logo.png',
      'data-position': 'bottom-left',
      'data-ai-notice-version': '2027-02-v1',
      'data-client-context': '/docs',
    });
    expect(configFromScript(script)).toEqual({
      tenantId: 'oxy',
      apiBaseUrl: 'https://api.gemies.ai',
      locale: 'pt-BR',
      clientContext: '/docs',
      aiNoticeVersion: '2027-02-v1',
      branding: {
        name: 'Oxy Help',
        subtitle: 'Ask us',
        accentColor: '#0a7',
        logoUrl: 'https://oxy.so/logo.png',
        supportEmail: 'support@oxy.so',
        position: 'bottom-left',
      },
    });
  });

  it('needs a tenant', () => {
    expect(configFromScript(scriptTag({ 'data-locale': 'en' }))).toBeNull();
    expect(configFromScript(scriptTag({ 'data-tenant': '  ' }))).toBeNull();
  });

  it('takes the locale from the page, then the browser, and the context from the path', () => {
    document.documentElement.lang = 'ko-KR';
    const withLang = configFromScript(scriptTag({ 'data-tenant': 'oxy' }));
    expect(withLang?.locale).toBe('ko-KR');
    expect(withLang?.clientContext).toBe(window.location.pathname);

    document.documentElement.removeAttribute('lang');
    expect(configFromScript(scriptTag({ 'data-tenant': 'oxy' }))?.locale).toBe(
      window.navigator.language,
    );
  });

  it('ignores a position it does not know', () => {
    const config = configFromScript(scriptTag({ 'data-tenant': 'oxy', 'data-position': 'top' }));
    expect(config?.branding).not.toHaveProperty('position');
  });
});

describe('findEmbedScript and autoInit', () => {
  it('finds the page’s tagged script, the last one if there are several', () => {
    scriptTag({ 'data-tenant': 'first' });
    const second = scriptTag({ 'data-tenant': 'second' });
    expect(findEmbedScript(document)).toBe(second);
    document.head.innerHTML = '';
    expect(findEmbedScript(document)).toBeNull();
  });

  it('starts the widget from the script tag', () => {
    scriptTag({ 'data-tenant': 'oxy', 'data-locale': 'de' });
    expect(autoInit(support, document, window)).toBe(true);
    expect($(embed(), 'button.launcher').getAttribute('aria-label')).toBe(
      translate('de', 'launcherLabel', { name: MESSAGES.de.defaultName }),
    );
  });

  it('warns and starts nothing without a tenant, or with one it cannot use', () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => undefined);
    document.head.append(Object.assign(document.createElement('script'), { src: 'x.js' }));
    expect(autoInit(support, document, window)).toBe(false);

    scriptTag({ 'data-tenant': 'ok', 'data-api-base': 'http://insecure.example.com' });
    expect(autoInit(support, document, window)).toBe(false);
    expect(warn).toHaveBeenCalledWith(expect.stringContaining('apiBaseUrl'));
    expect(document.querySelector('[data-oxy-support]')).toBeNull();
  });
});

describe('the standalone bundle', () => {
  it('defines window.OxySupport and starts itself from its own script tag', async () => {
    scriptTag({
      'data-tenant': 'oxy',
      'data-locale': 'fr',
      'data-support-email': 'support@oxy.so',
    });
    vi.resetModules();
    await import('../src/embed-global');
    const global = (window as { OxySupport?: OxySupportApi }).OxySupport;
    expect(Object.keys(global ?? {}).sort()).toEqual([
      'close',
      'destroy',
      'init',
      'open',
      'startConversation',
    ]);
    expect($(embed(), 'button.launcher').getAttribute('aria-label')).toBe(
      translate('fr', 'launcherLabel', { name: MESSAGES.fr.defaultName }),
    );
    global?.destroy();
  });
});

describe('window.OxySupport', () => {
  it('draws one host in the body, with everything inside a Shadow root', () => {
    support.init({ tenantId: 'oxy' });
    const hosts = document.body.querySelectorAll('[data-oxy-support]');
    expect(hosts).toHaveLength(1);
    const host = hosts[0] as HTMLElement;
    // The page cannot reach it: none of the widget is in the page's own tree.
    expect(host.children).toHaveLength(0);
    expect(document.querySelector('button')).toBeNull();
    expect(document.querySelector('.launcher')).toBeNull();
    expect(host.shadowRoot?.querySelector('style')?.textContent).toContain(':host{all:initial}');
    expect(host.shadowRoot?.querySelector('button.launcher')).not.toBeNull();
  });

  it('opens, closes and toggles the panel, loading it on first open', async () => {
    support.init({ tenantId: 'oxy', locale: 'it' });
    expect(embed().querySelector('.panel')).toBeNull();
    support.open();
    await panelReady();
    const panel = $<HTMLElement>(embed(), '.panel');
    expect(panel.hidden).toBe(false);
    expect($(embed(), 'button.launcher').getAttribute('aria-expanded')).toBe('true');
    expect($(embed(), '.notice').textContent).toBe(
      translate('it', 'aiNoticeBanner', { name: MESSAGES.it.defaultName }),
    );
    support.close();
    expect(panel.hidden).toBe(true);
    $<HTMLButtonElement>(embed(), 'button.launcher').click();
    expect(panel.hidden).toBe(false);
  });

  it('starts a conversation with a draft, and sends nothing until the visitor does', async () => {
    support.init({ tenantId: 'oxy' });
    support.startConversation('Where is my invoice?');
    await panelReady();
    expect($<HTMLTextAreaElement>(embed(), 'textarea').value).toBe('Where is my invoice?');
    await flush();
    expect(chatCalls(api.calls)).toHaveLength(0);
  });

  it('chats as a signed-out visitor, with the tenant and the AI notice version', async () => {
    support.init({
      tenantId: 'oxy',
      locale: 'es',
      clientContext: '/precios',
      aiNoticeVersion: '2027-01-v2',
    });
    support.open();
    await panelReady();
    typeAndSend(embed(), '¿Cuánto cuesta?');
    await waitForText(embed(), 'Hi, how can I help?');
    const [call] = chatCalls(api.calls);
    expect(call?.url).toBe('https://api.gemies.ai/support/chat');
    expect(call?.headers).toMatchObject({ 'X-Support-Tenant': 'oxy' });
    expect(call?.headers.Authorization).toBeUndefined();
    expect(call?.body).toMatchObject({
      tenantId: 'oxy',
      locale: 'es',
      aiNoticeVersion: '2027-01-v2',
      clientContext: '/precios',
      messages: [{ role: 'user', content: '¿Cuánto cuesta?' }],
    });
  });

  it('signs in through the host page when it gives a token', async () => {
    support.init({ tenantId: 'oxy', getAuthToken: () => 'page-token' });
    support.open();
    await panelReady();
    typeAndSend(embed(), 'hello');
    await waitForText(embed(), 'Hi, how can I help?');
    expect(chatCalls(api.calls)[0]?.headers.Authorization).toBe('Bearer page-token');
  });

  it('hands off to a person, with the address as the fallback', async () => {
    const onHandoff = vi.fn();
    support.init({ tenantId: 'oxy', onHandoff, branding: { supportEmail: 'support@oxy.so' } });
    support.open();
    await panelReady();
    expect($<HTMLAnchorElement>(embed(), '.foot a').href).toBe('mailto:support@oxy.so');
    $<HTMLButtonElement>(embed(), '.foot button').click();
    const form = $<HTMLFormElement>(embed(), 'form.handoff');
    $<HTMLInputElement>(form, 'input[type=email]').value = 'me@example.com';
    form.dispatchEvent(new Event('submit', { bubbles: true, cancelable: true }));
    await vi.waitFor(() => expect(form.textContent).toContain(MESSAGES.en.handoffSent));
    expect(api.calls.find((c) => c.url.endsWith('/support/handoff'))?.body).toMatchObject({
      tenantId: 'oxy',
      email: 'me@example.com',
    });
    expect(onHandoff).toHaveBeenCalledTimes(1);
  });

  it('replaces the widget on a second init, and removes it on destroy', () => {
    support.init({ tenantId: 'first' });
    support.init({ tenantId: 'second', locale: 'ja' });
    expect(document.querySelectorAll('[data-oxy-support]')).toHaveLength(1);
    expect($(embed(), 'button.launcher').getAttribute('aria-label')).toBe(
      translate('ja', 'launcherLabel', { name: MESSAGES.ja.defaultName }),
    );
    support.destroy();
    expect(document.querySelector('[data-oxy-support]')).toBeNull();
    support.destroy(); // twice is fine
  });

  it('does nothing before init and after destroy', () => {
    expect(() => {
      support.open();
      support.close();
      support.startConversation('x');
      support.destroy();
    }).not.toThrow();
    support.init({ tenantId: 'oxy' });
    support.destroy();
    expect(() => support.open()).not.toThrow();
  });

  it('refuses an unusable config', () => {
    expect(() => support.init({ tenantId: '' })).toThrow(SupportConfigError);
    expect(() => support.init({ tenantId: 'oxy', apiBaseUrl: 'http://evil.example' })).toThrow(
      SupportConfigError,
    );
    expect(document.querySelector('[data-oxy-support]')).toBeNull();
  });

  it('waits for the body when an async script runs before it exists', () => {
    const { body } = document;
    body.remove();
    support.init({ tenantId: 'oxy' });
    expect(document.querySelector('[data-oxy-support]')).toBeNull();
    document.documentElement.append(body);
    document.dispatchEvent(new Event('DOMContentLoaded'));
    expect(document.querySelectorAll('[data-oxy-support]')).toHaveLength(1);
  });

  it('starts nothing if it is destroyed before the body exists', () => {
    const { body } = document;
    body.remove();
    support.init({ tenantId: 'oxy' });
    support.destroy();
    document.documentElement.append(body);
    document.dispatchEvent(new Event('DOMContentLoaded'));
    expect(document.querySelector('[data-oxy-support]')).toBeNull();
  });
});

describe('all 15 locales, in the embed', () => {
  it.each(SUPPORT_LOCALES)(
    '%s: launcher, disclosure, composer, handoff and direction',
    async (locale) => {
      support.init({ tenantId: 'oxy', locale, branding: { supportEmail: 'support@oxy.so' } });
      const messages = MESSAGES[locale];
      // Until the server names a gemie, every `{name}` is the localized word for "Support".
      const say = (key: keyof typeof messages) =>
        translate(locale, key, { name: messages.defaultName });
      const launcher = $(embed(), 'button.launcher');
      expect(launcher.getAttribute('aria-label')).toBe(say('launcherLabel'));
      expect($(embed(), '[role=tooltip]').textContent).toBe(say('launcherLabel'));

      support.open();
      await panelReady();
      expect($(embed(), '.root').getAttribute('dir')).toBe(locale === 'ar' ? 'rtl' : 'ltr');
      expect($(embed(), '.root').getAttribute('lang')).toBe(locale);
      expect($(embed(), '.panel').getAttribute('aria-label')).toBe(say('launcherLabel'));
      expect($(embed(), '.name').textContent).toBe(messages.defaultName);
      expect($(embed(), '.subtitle').textContent).toBe(messages.defaultSubtitle);
      expect($(embed(), '.notice').textContent).toBe(say('aiNoticeBanner'));
      expect($(embed(), '.msg').textContent).toContain(say('openingMessage'));
      expect($(embed(), 'textarea').getAttribute('aria-label')).toBe(messages.composerLabel);
      expect($<HTMLTextAreaElement>(embed(), 'textarea').placeholder).toBe(
        messages.composerPlaceholder,
      );
      expect($(embed(), '.send').getAttribute('aria-label')).toBe(messages.send);
      expect($(embed(), '.head .icon:last-child').getAttribute('aria-label')).toBe(
        messages.closeLabel,
      );
      expect($(embed(), '.foot button').textContent).toBe(messages.talkToPerson);
      expect($(embed(), '.foot p').textContent).toBe(
        messages.handoffFallback.replace('{email}', 'support@oxy.so'),
      );

      $<HTMLButtonElement>(embed(), '.foot button').click();
      const form = $(embed(), 'form.handoff');
      expect(form.textContent).toContain(messages.handoffIntro);
      expect($(form, 'label').textContent).toBe(messages.handoffEmailLabel);
      expect($(form, 'button[type=submit]').textContent).toBe(messages.handoffSubmit);
      expect($(form, 'button[type=button]').textContent).toBe(messages.handoffBack);
    },
  );
});
