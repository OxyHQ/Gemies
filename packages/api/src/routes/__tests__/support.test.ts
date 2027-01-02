/**
 * What is left of customer support beside the chat (`routes/support.ts`): the visitor's session and
 * the hand-off form, on a real Express app. The ticket tables are in-memory fakes
 * (`lib/support/__tests__/support.pgdb.test.ts` runs the real ones). The conversation itself is the
 * ordinary engine, tested in `support-chat.pgdb.test.ts`.
 */
import type { Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import express from 'express';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { createInternalCors } from '../../lib/cors-origins.js';

const holder = vi.hoisted(() => ({ store: null as unknown, turnstilePasses: true }));

vi.mock('../../lib/logger.js', () => {
  const child = { info: vi.fn(), warn: vi.fn(), error: vi.fn(), debug: vi.fn() };
  return { createLogger: () => child, log: new Proxy({}, { get: () => child }) };
});
vi.mock('../../db/index.js', () => ({ getDb: () => ({}) }));
vi.mock('../../middleware/auth.js', () => ({
  // `Bearer user:<id>` is a person; anything else, refused by Oxy.
  authenticateToken: (
    req: { headers: { authorization?: string }; user?: unknown; serviceApp?: unknown },
    res: { status: (code: number) => { json: (body: unknown) => void } },
    next: () => void,
  ) => {
    const token = req.headers.authorization?.replace(/^Bearer\s+/i, '') ?? '';
    if (token.startsWith('user:')) {
      const [, id, email] = token.split(':');
      req.user = {
        id,
        username: `u_${id}`,
        email: email ?? `${id}@example.test`,
        name: { displayName: `Name of ${id}` },
      };
      return next();
    }
    res.status(401).json({ error: 'unauthorized' });
  },
}));

import { resetLocalWindows } from '../../lib/sliding-window-limiter.js';
import { resetSupportRateLimits } from '../../lib/support/rate-limit.js';
import {
  readSupportSession,
  resetSupportSessions,
  SUPPORT_TOKEN_PREFIX,
} from '../../lib/support/session.js';
import { findSupportTenant, type SupportTenant } from '../../lib/support/tenants.js';
import { fakeStore } from '../../lib/support/__tests__/support-test-kit.js';
import type { SupportStore } from '../../lib/support/tools.js';
import { createSupportRouter } from '../support.js';

const ORIGIN = 'https://oxy.so';
const SESSION = 'session-abcdef12';
const NOTICE = '2027-01-v2';

let server: Server;
let base: string;
let store: ReturnType<typeof fakeStore>;

const listen = (app: express.Express) =>
  new Promise<Server>((resolve) => {
    const started = app.listen(0, '127.0.0.1', () => resolve(started));
  });
const urlOf = (of: Server) => `http://127.0.0.1:${(of.address() as AddressInfo).port}`;

beforeAll(async () => {
  const app = express();
  // Where `index.ts` has it: the internal allowlist answers first for everything but `/v1`, and must
  // leave `/support` to the tenants' own CORS.
  const internalCors = createInternalCors(undefined);
  app.use((req, res, next) => {
    if (req.path.startsWith('/v1')) return next();
    internalCors(req, res, next);
  });
  app.use(
    '/support',
    createSupportRouter({
      store: {
        createTicket: (...args: Parameters<SupportStore['createTicket']>) =>
          (holder.store as ReturnType<typeof fakeStore>).store.createTicket(...args),
        audit: (entry: Parameters<SupportStore['audit']>[0]) =>
          (holder.store as ReturnType<typeof fakeStore>).store.audit(entry),
      },
      turnstileFetch: (async () => Response.json({ success: holder.turnstilePasses })) as never,
    }),
  );
  server = await listen(app);
  base = urlOf(server);
});

afterAll(() => new Promise<void>((resolve) => server.close(() => resolve())));

beforeEach(() => {
  store = fakeStore();
  holder.store = store;
  holder.turnstilePasses = true;
  resetLocalWindows();
  resetSupportRateLimits();
  resetSupportSessions();
});

const headers = (extra: Record<string, string> = {}) => ({
  'Content-Type': 'application/json',
  'X-Support-Tenant': 'oxy',
  Origin: ORIGIN,
  ...extra,
});
const signedIn = (id = 'user1') => ({ Authorization: `Bearer user:${id}` });

describe('CORS', () => {
  const preflight = (origin: string, requested = 'content-type') =>
    fetch(`${base}/support/handoff`, {
      method: 'OPTIONS',
      headers: {
        Origin: origin,
        'Access-Control-Request-Method': 'POST',
        'Access-Control-Request-Headers': requested,
      },
    });

  it('admits a tenant site’s preflight, with the tenant header and a bearer', async () => {
    const res = await preflight(
      'https://mention.org',
      'content-type,authorization,x-support-tenant',
    );
    expect(res.status).toBe(204);
    expect(res.headers.get('access-control-allow-origin')).toBe('https://mention.org');
    const allowed = res.headers.get('access-control-allow-headers')?.toLowerCase();
    expect(allowed).toContain('x-support-tenant');
    expect(allowed).toContain('authorization');
  });

  it('answers no CORS headers to a site that is nobody’s tenant', async () => {
    const res = await preflight('https://evil.example');
    expect(res.headers.get('access-control-allow-origin')).toBeNull();
  });

  it('lists every tenant origin', async () => {
    for (const origin of [
      'https://oxy.so',
      'https://www.oxy.so',
      'https://mention.org',
      'https://gemies.ai',
    ]) {
      const res = await preflight(origin);
      expect(res.headers.get('access-control-allow-origin'), origin).toBe(origin);
    }
  });
});

describe('what was retired', () => {
  // `/support/chat` and `/support/embed.js` stay until oxy.so switches (`support-legacy.test.ts`).
  it.each([['GET', '/support/identity']])('%s %s is gone', async (method, path) => {
    const res = await fetch(`${base}${path}`, { method, headers: headers() });
    expect(res.status).toBe(404);
  });
});

describe('POST /support/handoff', () => {
  const handoff = (body: Record<string, unknown>, extra: Record<string, string> = {}) =>
    fetch(`${base}/support/handoff`, {
      method: 'POST',
      headers: headers(extra),
      body: JSON.stringify(body),
    });
  const handoffBody = (over: Record<string, unknown> = {}) => ({
    tenantId: 'oxy',
    locale: 'es',
    aiNoticeVersion: NOTICE,
    clientContext: '/pricing',
    sessionId: SESSION,
    conversationId: 'conversation-0003',
    email: 'Visitor@Example.test',
    reason: 'I want to talk to someone',
    transcript: [
      { role: 'user', content: 'Hello' },
      { role: 'assistant', content: 'Hi, I am an AI assistant.' },
    ],
    ...over,
  });

  it('stores the ticket, the transcript, the notice version and the audit entry', async () => {
    const res = await handoff(handoffBody());
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({
      ok: true,
      ticketId: 'ticket-1',
      status: 'open',
      // A visitor is handed the secret of their ticket once; only its hash is stored.
      ticketToken: expect.stringMatching(/^[A-Za-z0-9_-]{43}$/),
      conversationId: 'conversation-0003',
    });
    const [saved] = store.tickets;
    expect(saved?.ticket).toMatchObject({
      tenantId: 'oxy',
      conversationId: 'conversation-0003',
      sessionId: SESSION,
      userId: null,
      requesterEmail: 'visitor@example.test',
      category: 'general',
      aiNoticeVersion: NOTICE,
      locale: 'es',
      clientContext: '/pricing',
      reason: 'I want to talk to someone',
    });
    expect(saved?.transcript.map((message) => [message.senderType, message.body])).toEqual([
      ['customer', 'Hello'],
      ['ai', 'Hi, I am an AI assistant.'],
    ]);
    expect(saved?.audit).toMatchObject({
      action: 'handoff_created',
      aiNoticeVersion: NOTICE,
      conversationId: 'conversation-0003',
    });
  });

  it('needs a valid email from a visitor', async () => {
    const missing = await handoff(handoffBody({ email: undefined }));
    expect(missing.status).toBe(400);
    expect(((await missing.json()) as { error: string }).error).toBe('email_required');
    expect((await handoff(handoffBody({ email: 'not-an-email' }))).status).toBe(400);
    expect(store.tickets).toHaveLength(0);
  });

  it('files a signed-in person’s ticket under their account and email, ignoring a body email', async () => {
    const res = await handoff(handoffBody({ email: 'spoof@example.test' }), signedIn('user9'));
    expect(res.status).toBe(200);
    expect(store.tickets[0]?.ticket).toMatchObject({
      userId: 'user9',
      requesterEmail: 'user9@example.test',
      requesterName: 'Name of user9',
    });
  });

  it('paces a visitor’s hand-offs', async () => {
    for (let i = 0; i < 3; i += 1) expect((await handoff(handoffBody())).status).toBe(200);
    const limited = await handoff(handoffBody());
    expect(limited.status).toBe(429);
    expect(store.tickets).toHaveLength(3);
  });

  it('keeps one tenant’s tickets to that tenant', async () => {
    expect(
      (await handoff(handoffBody({ tenantId: 'other' }), { 'X-Support-Tenant': 'other' })).status,
    ).toBe(400);
  });
});

describe('the per-address ceiling', () => {
  it('answers 429 to a flood before it looks at credentials or bodies', async () => {
    const app = express();
    app.use('/support', createSupportRouter({ store: {} as never }));
    const lone = await listen(app);
    try {
      const statuses: number[] = [];
      for (let i = 0; i < 31; i += 1) {
        const res = await fetch(`${urlOf(lone)}/support/handoff`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json', Authorization: 'Bearer expired' },
          body: '{}',
        });
        statuses.push(res.status);
      }
      expect(statuses.slice(0, 30).every((status) => status === 401)).toBe(true);
      expect(statuses[30]).toBe(429);
    } finally {
      await new Promise<void>((resolve) => lone.close(() => resolve()));
    }
  });
});

describe('POST /support/session', () => {
  const oxy = findSupportTenant('oxy') as SupportTenant;
  const siteKey = oxy.turnstileSiteKey;
  const start = (over: Record<string, string | undefined> = {}) => {
    const sent = Object.entries({ ...headers(), ...over }).filter(
      (entry): entry is [string, string] => entry[1] !== undefined,
    );
    return fetch(`${base}/support/session`, {
      method: 'POST',
      headers: Object.fromEntries(sent),
      body: JSON.stringify({
        tenantId: 'oxy',
        locale: 'en',
        sessionId: SESSION,
        turnstileToken: 'widget-token',
      }),
    });
  };
  const configure = () => {
    vi.stubEnv('TURNSTILE_SECRET_KEY', 'for-tests');
  };
  const errorOf = async (res: Response) => ((await res.json()) as { error: string }).error;
  afterEach(() => {
    Object.assign(oxy, { turnstileSiteKey: siteKey });
    vi.unstubAllEnvs();
  });

  it('fails closed without the site key, without the secret, and without both', async () => {
    for (const [key, secret] of [
      [null, ''],
      [siteKey, ''],
      [null, 'for-tests'],
    ]) {
      Object.assign(oxy, { turnstileSiteKey: key });
      vi.stubEnv('TURNSTILE_SECRET_KEY', secret as string);
      const res = await start();
      expect(res.status).toBe(503);
      expect(await errorOf(res)).toBe('verification_unavailable');
    }
  });

  it('mints an opaque token that names a principal, bound to the tenant and the page', async () => {
    configure();
    const res = await start();
    expect(res.status).toBe(200);
    const { token, expiresInSeconds } = (await res.json()) as {
      token: string;
      expiresInSeconds: number;
    };
    expect(expiresInSeconds).toBe(1800);
    expect(token.startsWith(SUPPORT_TOKEN_PREFIX)).toBe(true);
    const record = await readSupportSession(token, { tenantId: 'oxy', origin: ORIGIN });
    expect(record?.principalId).toMatch(/^support-visitor:[A-Za-z0-9_-]{22}$/);
    expect(record?.sessionId).toBe(SESSION);
    // The token says nothing about whom it names.
    expect(token).not.toContain(record?.principalId.split(':')[1] ?? 'missing');
    for (const other of [
      { tenantId: 'other', origin: ORIGIN },
      { tenantId: 'oxy', origin: 'https://www.oxy.so' },
    ]) {
      expect(await readSupportSession(token, other)).toBeNull();
    }
    // Two visitors are two principals, even from one page session.
    const again = (await (await start()).json()) as { token: string };
    const second = await readSupportSession(again.token, { tenantId: 'oxy', origin: ORIGIN });
    expect(second?.principalId).not.toBe(record?.principalId);
  });

  it('refuses a token Cloudflare rejects, and a request that is not from a browser page', async () => {
    configure();
    holder.turnstilePasses = false;
    const failed = await start();
    expect(failed.status).toBe(400);
    expect(await errorOf(failed)).toBe('verification_failed');
    holder.turnstilePasses = true;
    expect((await start({ Origin: undefined })).status).toBe(403);
    expect((await start({ Origin: 'https://evil.example' })).status).toBe(403);
  });
});
