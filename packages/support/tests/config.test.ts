import { describe, expect, it } from 'vitest';
import { buildChatPayload, buildHandoffPayload, buildHeaders } from '../src/client';
import {
  DEFAULT_ACCENT_COLOR,
  DEFAULT_AI_NOTICE_VERSION,
  DEFAULT_API_BASE_URL,
  normalizeConfig,
  readableOn,
  SupportConfigError,
} from '../src/config';

describe('normalizeConfig', () => {
  it('needs only a tenant, and defaults the rest', () => {
    const config = normalizeConfig({ tenantId: 'oxy' });
    expect(config).toMatchObject({
      tenantId: 'oxy',
      apiBaseUrl: 'https://api.gemies.ai',
      locale: 'en',
      aiNoticeVersion: '2027-01-v1',
      branding: { accentColor: DEFAULT_ACCENT_COLOR, position: 'bottom-right' },
    });
    expect(DEFAULT_API_BASE_URL).toBe('https://api.gemies.ai');
    expect(DEFAULT_AI_NOTICE_VERSION).toBe('2027-01-v1');
    expect(config.getAuthToken).toBeUndefined();
    expect(config.clientContext).toBeUndefined();
  });

  it.each([
    ['', 'empty'],
    ['  ', 'blank'],
    ['-oxy', 'leading dash'],
    ['a b', 'space'],
    ['x'.repeat(65), 'too long'],
  ])('refuses a tenant id that is %j (%s)', (tenantId) => {
    expect(() => normalizeConfig({ tenantId })).toThrow(SupportConfigError);
  });

  it('refuses a missing config or tenant', () => {
    expect(() => normalizeConfig({} as never)).toThrow(SupportConfigError);
    expect(() => normalizeConfig(undefined as never)).toThrow(SupportConfigError);
  });

  it('trims the tenant and keeps its case', () => {
    expect(normalizeConfig({ tenantId: '  Oxy_Help-2 ' }).tenantId).toBe('Oxy_Help-2');
  });

  it('keeps an https API base without a trailing slash, and allows http on loopback', () => {
    expect(
      normalizeConfig({ tenantId: 'oxy', apiBaseUrl: 'https://api.example.com/' }).apiBaseUrl,
    ).toBe('https://api.example.com');
    expect(
      normalizeConfig({ tenantId: 'oxy', apiBaseUrl: 'https://api.example.com/v2//?x=1#y' })
        .apiBaseUrl,
    ).toBe('https://api.example.com/v2');
    expect(
      normalizeConfig({ tenantId: 'oxy', apiBaseUrl: 'http://localhost:4000' }).apiBaseUrl,
    ).toBe('http://localhost:4000');
    expect(normalizeConfig({ tenantId: 'oxy', apiBaseUrl: '  ' }).apiBaseUrl).toBe(
      DEFAULT_API_BASE_URL,
    );
  });

  it.each([
    'http://api.example.com',
    'ftp://x.test',
    'javascript:alert(1)',
    'not a url',
    '//api.example.com',
  ])('refuses the API base %j', (apiBaseUrl) => {
    expect(() => normalizeConfig({ tenantId: 'oxy', apiBaseUrl })).toThrow(SupportConfigError);
  });

  it('resolves the locale, falling back to English', () => {
    expect(normalizeConfig({ tenantId: 'oxy', locale: 'pt-BR' }).locale).toBe('pt');
    expect(normalizeConfig({ tenantId: 'oxy', locale: 'ja' }).locale).toBe('ja');
    expect(normalizeConfig({ tenantId: 'oxy', locale: 'tlh' }).locale).toBe('en');
  });

  it('keeps valid branding and drops what is malformed', () => {
    const good = normalizeConfig({
      tenantId: 'oxy',
      branding: {
        name: ' Oxy Help ',
        subtitle: 'Ask us',
        accentColor: '#0a7',
        logoUrl: 'https://cdn.example.com/logo.png',
        position: 'bottom-left',
        supportEmail: 'support@oxy.so',
      },
    }).branding;
    expect(good).toEqual({
      name: 'Oxy Help',
      subtitle: 'Ask us',
      accentColor: '#0a7',
      logoUrl: 'https://cdn.example.com/logo.png',
      position: 'bottom-left',
      supportEmail: 'support@oxy.so',
    });

    const bad = normalizeConfig({
      tenantId: 'oxy',
      branding: {
        name: '   ',
        accentColor: 'red; background:url(//evil)',
        logoUrl: 'javascript:alert(1)',
        position: 'top' as never,
        supportEmail: 'not-an-email',
      },
    }).branding;
    expect(bad).toEqual({ accentColor: DEFAULT_ACCENT_COLOR, position: 'bottom-right' });
    expect(
      normalizeConfig({ tenantId: 'oxy', branding: { logoUrl: 'http://cdn.example.com/x.png' } })
        .branding.logoUrl,
    ).toBeUndefined();
  });

  it('keeps the callbacks the host passes and ignores anything else', () => {
    const getAuthToken = () => 'token';
    const onRequestSignIn = () => undefined;
    const onHandoff = () => undefined;
    const config = normalizeConfig({ tenantId: 'oxy', getAuthToken, onRequestSignIn, onHandoff });
    expect(config.getAuthToken).toBe(getAuthToken);
    expect(config.onRequestSignIn).toBe(onRequestSignIn);
    expect(config.onHandoff).toBe(onHandoff);
    expect(
      normalizeConfig({ tenantId: 'oxy', getAuthToken: 'x' as never }).getAuthToken,
    ).toBeUndefined();
  });

  it('takes the notice version and the client context, bounded', () => {
    const config = normalizeConfig({
      tenantId: 'oxy',
      aiNoticeVersion: '2027-06-v2',
      clientContext: `/pricing${'x'.repeat(600)}`,
    });
    expect(config.aiNoticeVersion).toBe('2027-06-v2');
    expect(config.clientContext).toHaveLength(500);
    expect(
      normalizeConfig({ tenantId: 'oxy', aiNoticeVersion: 'has spaces!' }).aiNoticeVersion,
    ).toBe(DEFAULT_AI_NOTICE_VERSION);
  });
});

describe('readableOn', () => {
  it('picks the text colour that reads on the accent', () => {
    expect(readableOn('#ffffff')).toBe('#000000');
    expect(readableOn('#fff')).toBe('#000000');
    expect(readableOn('#000')).toBe('#ffffff');
    expect(readableOn('#2563eb')).toBe('#ffffff');
    expect(readableOn('#ffe066')).toBe('#000000');
  });
});

describe('what goes on the wire', () => {
  const config = normalizeConfig({
    tenantId: 'acme',
    locale: 'fr',
    clientContext: '/billing',
    aiNoticeVersion: '2027-02-v3',
    apiBaseUrl: 'https://api.acme.test',
  });

  it('names the tenant in a header, and sends the token only when there is one', () => {
    expect(buildHeaders(config, null, 'text/event-stream')).toEqual({
      'Content-Type': 'application/json',
      Accept: 'text/event-stream',
      'X-Support-Tenant': 'acme',
    });
    expect(buildHeaders(config, 'tok', 'application/json')).toMatchObject({
      Authorization: 'Bearer tok',
      'X-Support-Tenant': 'acme',
    });
  });

  it('builds the chat payload of /support/chat', () => {
    const payload = buildChatPayload(config, {
      messages: [{ role: 'user', content: 'hi' }],
      sessionId: 'sess-1',
      conversationId: 'conv-1',
      onText: () => undefined,
      onConversation: () => undefined,
    });
    expect(payload).toEqual({
      tenantId: 'acme',
      locale: 'fr',
      aiNoticeVersion: '2027-02-v3',
      messages: [{ role: 'user', content: 'hi' }],
      clientContext: '/billing',
      sessionId: 'sess-1',
      conversationId: 'conv-1',
    });
  });

  it('leaves out what it does not have, and carries no model', () => {
    const bare = normalizeConfig({ tenantId: 'oxy' });
    const payload = buildChatPayload(bare, {
      messages: [],
      sessionId: 's',
      onText: () => undefined,
      onConversation: () => undefined,
    });
    expect(Object.keys(payload).sort()).toEqual([
      'aiNoticeVersion',
      'locale',
      'messages',
      'sessionId',
      'tenantId',
    ]);
  });

  it('builds the handoff payload, with at most the last 30 messages', () => {
    const transcript = Array.from({ length: 40 }, (_, i) => ({
      role: 'user' as const,
      content: `m${i}`,
    }));
    const payload = buildHandoffPayload(config, {
      sessionId: 's',
      email: 'a@b.co',
      reason: 'billing',
      transcript,
    });
    expect(payload).toMatchObject({
      tenantId: 'acme',
      locale: 'fr',
      aiNoticeVersion: '2027-02-v3',
      clientContext: '/billing',
      sessionId: 's',
      email: 'a@b.co',
      reason: 'billing',
    });
    expect(payload.transcript).toHaveLength(30);
    expect(payload.transcript[0]?.content).toBe('m10');
  });
});
