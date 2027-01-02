import { describe, expect, it, vi } from 'vitest';
import { normalizeConfig, type SupportConfig } from '../src/config';
import { createSupportController } from '../src/controller';
import { solveChallenge } from '../src/turnstile';
import {
  type Call,
  chatCalls,
  conversation,
  delta,
  DONE,
  fakeApi,
  flush,
  json,
  sse,
} from './support/fake-api';
import { fakeTurnstile } from './support/turnstile';

const memory = () => {
  const data = new Map<string, string>();
  return {
    getItem: (k: string) => data.get(k) ?? null,
    setItem: (k: string, v: string) => void data.set(k, v),
  };
};

const identity =
  (over: Record<string, unknown> = {}) =>
  () =>
    json({
      tenantId: 'oxy',
      gemie: { name: 'Oxana', avatarUrl: 'https://api.gemies.ai/support/avatar/oxana.png' },
      verification: { provider: 'turnstile', siteKey: '0x4AAAA-site-key' },
      ...over,
    });

const answer = () => sse([conversation('conv-1'), delta('Hello'), DONE]);
const sessionRoute =
  (token = 'sess-1') =>
  () =>
    json({ token, expiresInSeconds: 1800 });

function setup(
  config: Partial<SupportConfig>,
  routes: Parameters<typeof fakeApi>[0],
  verify: (request: { siteKey: string }) => Promise<string> = async () => 'ts-token',
) {
  const api = fakeApi(routes);
  const solved = vi.fn(verify);
  const controller = createSupportController(normalizeConfig({ tenantId: 'oxy', ...config }), {
    fetch: api.fetch,
    storage: memory(),
    verify: solved,
  });
  return { ...api, controller, solved };
}

const sessionCalls = (calls: readonly Call[]) =>
  calls.filter((c) => c.url.endsWith('/support/session'));
const identityCalls = (calls: readonly Call[]) =>
  calls.filter((c) => c.url.includes('/support/identity'));

describe('the identity of the gemie that answers', () => {
  it('is asked for the tenant, with no credentials, and kept', async () => {
    const { controller, calls, fetch } = setup({}, { 'GET /support/identity': identity() });
    await controller.loadIdentity();
    const [call] = identityCalls(calls);
    expect(call?.url).toBe('https://api.gemies.ai/support/identity?tenantId=oxy');
    expect(call?.method).toBe('GET');
    expect(call?.headers['X-Support-Tenant']).toBe('oxy');
    expect(call?.headers.Authorization).toBeUndefined();
    expect(fetch.mock.calls[0]?.[1]).toMatchObject({ credentials: 'omit' });
    expect(controller.getState().identity).toEqual({
      name: 'Oxana',
      avatarUrl: 'https://api.gemies.ai/support/avatar/oxana.png',
      siteKey: '0x4AAAA-site-key',
    });
    await controller.loadIdentity();
    expect(identityCalls(calls)).toHaveLength(1); // once, then kept in memory
  });

  it('keeps only what it can trust: an https avatar, a hex colour, a name of bounded length', async () => {
    const { controller } = setup(
      {},
      {
        'GET /support/identity': identity({
          gemie: {
            name: `  ${'N'.repeat(100)} `,
            avatarUrl: 'javascript:alert(1)',
            accentColor: 'red',
          },
        }),
      },
    );
    await controller.loadIdentity();
    const { identity: got } = controller.getState();
    expect(got?.name).toBe('N'.repeat(60));
    expect(got?.avatarUrl).toBeUndefined();
    expect(got?.accentColor).toBeUndefined();
    const accent = setup(
      {},
      { 'GET /support/identity': identity({ gemie: { name: 'Oxana', accentColor: '#7c3aed' } }) },
    );
    await accent.controller.loadIdentity();
    expect(accent.controller.getState().identity?.accentColor).toBe('#7c3aed');
  });

  it('is retried once, on the next open, when it failed; never more', async () => {
    const { controller, calls } = setup({}, { 'GET /support/identity': () => json({}, 503) });
    await controller.loadIdentity(); // the views ask when they mount
    expect(controller.getState().identity).toBeNull();
    controller.open();
    await flush();
    controller.close();
    controller.open();
    await flush();
    expect(identityCalls(calls)).toHaveLength(2);
    expect(controller.getState().identity).toBeNull();
  });

  it('is taken at the retry when the server is back', async () => {
    let attempts = 0;
    const { controller } = setup(
      {},
      {
        'GET /support/identity': () => (attempts++ === 0 ? json({}, 503) : identity()()),
      },
    );
    await controller.loadIdentity();
    controller.open();
    await flush();
    expect(controller.getState().identity?.name).toBe('Oxana');
  });
});

describe('a signed-out visitor and the human check', () => {
  const routes = () => ({
    'GET /support/identity': identity(),
    'POST /support/session': sessionRoute(),
    'POST /support/chat': answer,
  });

  it('passes the check and gets a session before the first message, then sends it on every request', async () => {
    const { controller, calls, solved } = setup({ locale: 'de' }, routes());
    await controller.loadIdentity();
    await controller.send('hello');
    expect(solved).toHaveBeenCalledTimes(1);
    expect(solved.mock.calls[0]?.[0]).toMatchObject({ siteKey: '0x4AAAA-site-key', locale: 'de' });

    const [session] = sessionCalls(calls);
    expect(session?.body).toEqual({
      tenantId: 'oxy',
      sessionId: controller.getState().sessionId,
      locale: 'de',
      turnstileToken: 'ts-token',
    });
    expect(session?.headers.Authorization).toBeUndefined();
    expect(session?.headers['X-Support-Session']).toBeUndefined(); // the session is not asked for with one
    const [chat] = chatCalls(calls);
    expect(chat?.headers['X-Support-Session']).toBe('sess-1');
    expect(calls.indexOf(session as Call)).toBeLessThan(calls.indexOf(chat as Call));

    // The session is kept: the second message asks nothing of the visitor.
    await controller.send('again');
    expect(solved).toHaveBeenCalledTimes(1);
    expect(sessionCalls(calls)).toHaveLength(1);
    expect(chatCalls(calls)[1]?.headers['X-Support-Session']).toBe('sess-1');
    expect(controller.getState().error).toBeNull();
  });

  it('says the check is running while it runs', async () => {
    let release: ((token: string) => void) | undefined;
    const { controller } = setup({}, routes(), () => new Promise((resolve) => (release = resolve)));
    await controller.loadIdentity();
    const sending = controller.send('hello');
    await flush();
    expect(controller.getState().checking).toBe(true);
    release?.('ts-token');
    await sending;
    expect(controller.getState().checking).toBe(false);
  });

  it('sends the session on the request for a person too, and on nothing else', async () => {
    const { controller, calls } = setup(
      {},
      { ...routes(), 'POST /support/handoff': () => json({ conversationId: 'conv-1' }) },
    );
    await controller.loadIdentity();
    await controller.send('hello');
    await controller.requestHandoff({ email: 'me@example.com' });
    const withSession = calls.filter((c) => c.headers['X-Support-Session'] !== undefined);
    expect(withSession.map((c) => c.url)).toEqual([
      'https://api.gemies.ai/support/chat',
      'https://api.gemies.ai/support/handoff',
    ]);
  });

  it('never asks a signed-in person for a check or a session', async () => {
    const { controller, calls, solved } = setup({ getAuthToken: () => 'oxy-token' }, routes());
    await controller.loadIdentity();
    await controller.send('hello');
    expect(solved).not.toHaveBeenCalled();
    expect(sessionCalls(calls)).toHaveLength(0);
    const [chat] = chatCalls(calls);
    expect(chat?.headers.Authorization).toBe('Bearer oxy-token');
    expect(chat?.headers['X-Support-Session']).toBeUndefined();
  });

  it('does not treat a signed-in 401 as a missing session', async () => {
    const { controller, calls, solved } = setup(
      { getAuthToken: () => 'oxy-token' },
      { ...routes(), 'POST /support/chat': () => json({ error: 'session_required' }, 401) },
    );
    await controller.loadIdentity();
    await controller.send('hello');
    expect(chatCalls(calls)).toHaveLength(1);
    expect(solved).not.toHaveBeenCalled();
    expect(controller.getState().error).toBe('generic');
  });

  it('starts the check again, and retries once, when the session expired (401 session_required)', async () => {
    let chats = 0;
    let sessions = 0;
    const { controller, calls, solved } = setup(
      {},
      {
        ...routes(),
        'POST /support/session': () =>
          json({ token: `sess-${++sessions}`, expiresInSeconds: 1800 }),
        'POST /support/chat': () =>
          ++chats === 2 ? json({ error: 'session_required' }, 401) : answer(),
      },
    );
    await controller.loadIdentity();
    await controller.send('first');
    await controller.send('second'); // its session has expired: 401, a new check, the same message again
    expect(solved).toHaveBeenCalledTimes(2);
    expect(chatCalls(calls).map((c) => c.headers['X-Support-Session'])).toEqual([
      'sess-1',
      'sess-1',
      'sess-2',
    ]);
    expect(controller.getState().error).toBeNull();
    const texts = controller.getState().messages.map((m) => [m.role, m.content]);
    expect(texts).toEqual([
      ['assistant', ''],
      ['user', 'first'],
      ['assistant', 'Hello'],
      ['user', 'second'],
      ['assistant', 'Hello'], // one answer, not two
    ]);
  });

  it('retries once, not forever, when the server keeps asking for a session', async () => {
    const { controller, calls } = setup(
      {},
      { ...routes(), 'POST /support/chat': () => json({ error: 'session_required' }, 401) },
    );
    await controller.loadIdentity();
    await controller.send('hello');
    expect(chatCalls(calls)).toHaveLength(2);
    expect(controller.getState().error).toBe('generic');
  });

  it('sends the first request without a session while it does not know about the check, and obeys the 401', async () => {
    let attempts = 0;
    let chats = 0;
    const { controller, calls, solved } = setup(
      {},
      {
        'GET /support/identity': () => (attempts++ === 0 ? json({}, 503) : identity()()),
        'POST /support/session': sessionRoute(),
        'POST /support/chat': () =>
          ++chats === 1 ? json({ error: 'session_required' }, 401) : answer(),
      },
    );
    await controller.loadIdentity(); // failed
    await controller.send('hello');
    expect(chatCalls(calls).map((c) => c.headers['X-Support-Session'])).toEqual([
      undefined,
      'sess-1',
    ]);
    expect(solved).toHaveBeenCalledTimes(1);
    expect(controller.getState().error).toBeNull();
  });

  it('keeps a retry of the session after a network failure, the retry button works', async () => {
    let fail = true;
    const { controller } = setup(
      {},
      {
        ...routes(),
        'POST /support/session': () => {
          if (fail) throw new TypeError('offline');
          return json({ token: 'sess-9', expiresInSeconds: 1800 });
        },
      },
    );
    await controller.loadIdentity();
    await controller.send('hello');
    expect(controller.getState().error).toBe('network');
    fail = false;
    await controller.retry();
    expect(controller.getState().error).toBeNull();
    expect(controller.getState().messages.at(-1)?.content).toBe('Hello');
  });
});

describe('when chat cannot be had', () => {
  const routes = (over: Parameters<typeof fakeApi>[0] = {}) => ({
    'GET /support/identity': identity(),
    'POST /support/session': sessionRoute(),
    'POST /support/chat': answer,
    'POST /support/handoff': () => json({ conversationId: 'conv-1' }),
    ...over,
  });

  const expectForm = (controller: ReturnType<typeof setup>['controller']) => {
    const state = controller.getState();
    expect(state.error).toBe('unavailable');
    expect(state.handoff).toEqual({ visible: true, status: 'idle', error: null });
    expect(state.turn).toBe('idle');
    expect(state.checking).toBe(false);
  };

  it('turns to the form for a person when the check cannot be passed', async () => {
    const { controller, calls } = setup({}, routes(), async () => {
      throw new Error('challenge failed');
    });
    await controller.loadIdentity();
    await controller.send('hello');
    expectForm(controller);
    expect(chatCalls(calls)).toHaveLength(0);
    // The words stay: they are the transcript of the request for a person.
    expect(controller.getState().messages.map((m) => m.content)).toEqual(['', 'hello']);
  });

  it.each([
    [400, 'verification_failed'],
    [503, 'verification_unavailable'],
  ])('turns to the form for a person when the server answers %i %s', async (status, error) => {
    const { controller, calls } = setup(
      {},
      routes({ 'POST /support/session': () => json({ error }, status) }),
    );
    await controller.loadIdentity();
    await controller.send('hello');
    expectForm(controller);
    expect(chatCalls(calls)).toHaveLength(0);
  });

  it('keeps the current behaviour for a 429 on the session', async () => {
    const { controller } = setup(
      {},
      routes({
        'POST /support/session': () =>
          new Response('{}', { status: 429, headers: { 'Retry-After': '30' } }),
      }),
    );
    await controller.loadIdentity();
    await controller.send('hello');
    expect(controller.getState().error).toBe('generic');
    expect(controller.getState().handoff.visible).toBe(false);
  });

  it('treats a server with no check (verification: null) like an unavailable one, without asking anything', async () => {
    const { controller, calls, solved } = setup(
      {},
      routes({ 'GET /support/identity': identity({ verification: null }) }),
    );
    await controller.loadIdentity();
    await controller.send('hello');
    expectForm(controller);
    expect(solved).not.toHaveBeenCalled();
    expect(sessionCalls(calls)).toHaveLength(0);
    expect(chatCalls(calls)).toHaveLength(0);
  });

  it('lets the request for a person through with no session when there is none', async () => {
    const { controller, calls } = setup(
      {},
      routes({ 'GET /support/identity': identity({ verification: null }) }),
    );
    await controller.loadIdentity();
    await controller.send('my order is missing');
    await controller.requestHandoff({ email: 'me@example.com' });
    const handoff = calls.find((c) => c.url.endsWith('/support/handoff'));
    expect(handoff?.headers['X-Support-Session']).toBeUndefined();
    expect(handoff?.body?.transcript).toEqual([{ role: 'user', content: 'my order is missing' }]);
    expect(controller.getState().handoff.status).toBe('sent');
  });

  it('checks again, and retries once, when the request for a person needs a session', async () => {
    let handoffs = 0;
    const { controller, calls, solved } = setup(
      {},
      routes({
        'POST /support/handoff': () =>
          ++handoffs === 1 ? json({ error: 'session_required' }, 401) : json({}),
      }),
    );
    await controller.loadIdentity();
    await controller.requestHandoff({ email: 'me@example.com' });
    expect(solved).toHaveBeenCalledTimes(1);
    const handoffCalls = calls.filter((c) => c.url.endsWith('/support/handoff'));
    expect(handoffCalls.map((c) => c.headers['X-Support-Session'])).toEqual([undefined, 'sess-1']);
    expect(controller.getState().handoff.status).toBe('sent');
  });

  it.each(['support_budget_exhausted', 'support_busy'])(
    'turns to the form for a person on the %s error frame',
    async (code) => {
      const { controller } = setup(
        {},
        routes({
          'POST /support/chat': () =>
            sse([`event: alia.error\ndata: ${JSON.stringify({ error: { code } })}\n\n`]),
        }),
      );
      await controller.loadIdentity();
      await controller.send('hello');
      expectForm(controller);
    },
  );

  it('keeps the generic error for any other code, and for a 429', async () => {
    const other = setup(
      {},
      routes({
        'POST /support/chat': () =>
          sse(['event: alia.error\ndata: {"error":{"code":"support_unavailable"}}\n\n']),
      }),
    );
    await other.controller.loadIdentity();
    await other.controller.send('hello');
    expect(other.controller.getState().error).toBe('generic');
    expect(other.controller.getState().handoff.visible).toBe(false);

    const limited = setup({}, routes({ 'POST /support/chat': () => json({}, 429) }));
    await limited.controller.loadIdentity();
    await limited.controller.send('hello');
    expect(limited.controller.getState().error).toBe('generic');
    expect(limited.controller.getState().handoff.visible).toBe(false);
  });
});

describe('solveChallenge (the Turnstile widget)', () => {
  it('draws an interaction-only widget in the host, in the locale, and removes it once it has a token', async () => {
    const turnstile = fakeTurnstile('manual');
    const host = document.createElement('div');
    const solving = solveChallenge({ siteKey: 'site-key', host, locale: 'pt' });
    await vi.waitFor(() => expect(turnstile.rendered).toHaveLength(1));
    expect(turnstile.rendered[0]?.host).toBe(host);
    expect(turnstile.rendered[0]?.options).toMatchObject({
      sitekey: 'site-key',
      appearance: 'interaction-only',
      theme: 'auto',
      language: 'pt-br',
    });
    turnstile.callback('the-token');
    await expect(solving).resolves.toBe('the-token');
    expect(turnstile.removed).toEqual(['widget-1']);
    turnstile.uninstall();
  });

  it('gives up after 20 seconds, and takes the widget away', async () => {
    vi.useFakeTimers();
    try {
      const turnstile = fakeTurnstile('manual');
      const solving = solveChallenge({
        siteKey: 'site-key',
        host: document.createElement('div'),
        locale: 'en',
      });
      const caught = expect(solving).rejects.toThrow();
      await vi.advanceTimersByTimeAsync(19_000);
      expect(turnstile.removed).toEqual([]);
      await vi.advanceTimersByTimeAsync(1_500);
      await caught;
      expect(turnstile.removed).toEqual(['widget-1']);
      turnstile.uninstall();
    } finally {
      vi.useRealTimers();
    }
  });

  it('fails when Cloudflare reports an error, and when it is abandoned', async () => {
    const turnstile = fakeTurnstile('manual');
    const failing = solveChallenge({
      siteKey: 'k',
      host: document.createElement('div'),
      locale: 'en',
    });
    await vi.waitFor(() => expect(turnstile.rendered).toHaveLength(1));
    turnstile.error();
    await expect(failing).rejects.toThrow();

    const abort = new AbortController();
    const abandoned = solveChallenge({
      siteKey: 'k',
      host: document.createElement('div'),
      locale: 'en',
      signal: abort.signal,
    });
    await vi.waitFor(() => expect(turnstile.rendered).toHaveLength(2));
    abort.abort();
    await expect(abandoned).rejects.toThrow();
    expect(turnstile.removed).toEqual(['widget-1', 'widget-2']);
    turnstile.uninstall();
  });

  it('loads the Turnstile script only when there is a check, once, and fails when it cannot load', async () => {
    const before = document.head.querySelectorAll('script').length;
    const solving = solveChallenge({
      siteKey: 'k',
      host: document.createElement('div'),
      locale: 'en',
    });
    const scripts = [...document.head.querySelectorAll('script')].slice(before);
    expect(scripts).toHaveLength(1);
    expect(scripts[0]?.src).toBe(
      'https://challenges.cloudflare.com/turnstile/v0/api.js?render=explicit',
    );
    const again = solveChallenge({
      siteKey: 'k',
      host: document.createElement('div'),
      locale: 'en',
    });
    expect(document.head.querySelectorAll('script').length).toBe(before + 1); // once per document
    scripts[0]?.dispatchEvent(new Event('error'));
    await expect(solving).rejects.toThrow();
    await expect(again).rejects.toThrow();
    expect(document.head.querySelectorAll('script').length).toBe(before); // a failed script is not kept
  });
});
