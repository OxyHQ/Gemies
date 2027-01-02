/**
 * The anonymous support principal is refused everywhere but on its own short list (ADR 0054).
 *
 * The list of routes is not written here: it is read off the running routers. `index.ts` cannot be
 * imported (importing it starts the server), so its mounts are read from its source, every router it
 * mounts is imported for real, and every route those routers declare is asked for with a valid
 * visitor's token. A route added tomorrow is in this walk without anybody remembering it.
 */
import { readFileSync } from 'node:fs';
import type { Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { fileURLToPath } from 'node:url';
import express from 'express';
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  createSupportSession,
  resetSupportSessions,
  SESSION_TTL_SECONDS,
  SUPPORT_TOKEN_PREFIX,
} from '../../lib/support/session.js';
import { OXANA_GEMIE_ID } from '../../lib/support/tenants.js';
import { supportPrincipalGate, VISITOR_ROUTES } from '../support-principal.js';

const ORIGIN = 'https://oxy.so';
const INDEX = fileURLToPath(new URL('../../index.ts', import.meta.url));

interface Route {
  method: string;
  /** As the routers declare it, mounts joined: `/v1/conversations/:id`. */
  pattern: string;
}

/** What `Router.use` was given, by layer: Express 4 keeps only the compiled expression. */
const mountPaths = new WeakMap<object, string>();

type Layer = {
  route?: { path: string | RegExp | (string | RegExp)[]; methods: Record<string, boolean> };
  handle: { stack?: Layer[] };
};

/** Every `use(path, router)` made from now on remembers its path. */
function rememberMounts(): void {
  const proto = express.Router as unknown as {
    use: (this: { stack: Layer[] }, ...args: unknown[]) => unknown;
  };
  const original = proto.use;
  proto.use = function (...args) {
    const before = this.stack.length;
    const result = original.apply(this, args);
    const path = typeof args[0] === 'string' ? args[0] : Array.isArray(args[0]) ? null : '';
    for (const layer of this.stack.slice(before)) {
      if (layer.handle.stack === undefined) continue;
      if (path === null) throw new Error('A router mounted on several paths: teach this walk.');
      mountPaths.set(layer, path);
    }
    return result;
  };
}

function walk(stack: readonly Layer[], prefix: string): Route[] {
  return stack.flatMap((layer) => {
    if (layer.route) {
      const paths = [layer.route.path].flat();
      return paths.flatMap((path) => {
        if (typeof path !== 'string') throw new Error(`A RegExp route under ${prefix}`);
        return Object.keys(layer.route?.methods ?? {}).map((method) => ({
          method: method === '_all' ? 'POST' : method.toUpperCase(),
          pattern: `${prefix}${path === '/' ? '' : path}` || '/',
        }));
      });
    }
    if (layer.handle.stack === undefined) return [];
    const mounted = mountPaths.get(layer);
    if (mounted === undefined) throw new Error(`A router under ${prefix} was mounted unseen`);
    return walk(layer.handle.stack, prefix + (mounted === '/' ? '' : mounted));
  });
}

/** The routers `index.ts` mounts, in order, from its own imports. */
function mountsOfIndex(): { path: string; module: string; at: number }[] {
  const source = readFileSync(INDEX, 'utf8');
  const modules = new Map(
    [...source.matchAll(/^import (\w+) from '(\.\/routes\/[^']+)';$/gm)].map((match) => [
      match[1] as string,
      match[2] as string,
    ]),
  );
  return [...source.matchAll(/^app\.use\('([^']+)', (\w+)\);$/gm)].flatMap((match) => {
    const module = modules.get(match[2] as string);
    return module ? [{ path: match[1] as string, module, at: match.index }] : [];
  });
}

/** A path the pattern matches, with her id wherever an id goes: the most a visitor could ask for. */
const concrete = (pattern: string): string =>
  pattern.replace(/:\w+(?:\([^)]*\))?\??/g, OXANA_GEMIE_ID).replaceAll('*', 'x');

let server: Server;
let base: string;
let reached: { user: unknown; principal: unknown; authorization: string | undefined } | null;
let address = 0;

beforeAll(async () => {
  rememberMounts();
  const app = express();
  // Each request is its own address, so the walk is not stopped by the gate's own ceiling.
  app.set('trust proxy', true);
  app.use(supportPrincipalGate);
  app.use((req, res) => {
    reached = {
      user: (req as { user?: unknown }).user,
      principal: req.supportPrincipal,
      authorization: req.headers.authorization,
    };
    res.json({ reached: true });
  });
  await new Promise<void>((resolve) => {
    server = app.listen(0, '127.0.0.1', () => resolve());
  });
  base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
});
afterAll(() => new Promise<void>((resolve) => server.close(() => resolve())));
beforeEach(() => {
  reached = null;
  resetSupportSessions();
});

const mint = () =>
  createSupportSession({ tenantId: 'oxy', origin: ORIGIN, sessionId: 'session-abcdef12' });

async function ask(
  token: string,
  method: string,
  path: string,
  over: Record<string, string | undefined> = {},
  body?: string,
) {
  reached = null;
  address += 1;
  const headers = Object.entries({
    Authorization: `Bearer ${token}`,
    Origin: ORIGIN,
    'X-Support-Tenant': 'oxy',
    'X-Forwarded-For': `10.${(address >> 16) & 255}.${(address >> 8) & 255}.${address & 255}`,
    ...over,
  }).filter((entry): entry is [string, string] => entry[1] !== undefined);
  const res = await fetch(`${base}${path}`, {
    method,
    headers: Object.fromEntries(headers),
    ...(method === 'GET' || method === 'HEAD' ? {} : { body: body ?? '{}' }),
  });
  const text = await res.text();
  return { status: res.status, code: text.startsWith('{') ? JSON.parse(text).error?.code : null };
}

describe('the routes a visitor may call', () => {
  const ALLOWED = [
    'GET /v1/agents/:id/profile',
    'GET /v1/agents/:id/features',
    'POST /v1/conversations/new',
    'GET /v1/conversations',
    'GET /v1/conversations/:id',
    'POST /v1/conversations/:id/read',
    'POST /v1/chat/completions',
    'POST /v1/chat/turns/:turnId/cancel',
    'GET /v1/chat/turns/:turnId/stream',
  ];

  it('are these, of every route the API declares, and no other', async () => {
    const mounts = mountsOfIndex();
    const routes: Route[] = [];
    for (const mount of mounts) {
      const { default: router } = (await import(
        /* @vite-ignore */ `../../${mount.module.slice(2).replace(/\.js$/, '.ts')}`
      )) as { default: { stack: Layer[] } };
      routes.push(...walk(router.stack, mount.path));
    }
    // The walk has to have walked: each of these surfaces, and its hundreds of routes.
    expect(mounts.length).toBeGreaterThan(35);
    expect(routes.length).toBeGreaterThan(350);
    for (const surface of [
      '/v1/',
      '/alia/chat',
      '/agents',
      '/conversations',
      '/me/accounts',
      '/mcp',
      '/billing',
      '/credits',
      '/memory',
      '/support/',
      '/internal',
      '/skills',
      '/webhooks',
    ]) {
      expect(
        routes.some((route) => route.pattern.startsWith(surface)),
        surface,
      ).toBe(true);
    }

    const token = await mint();
    const passed = new Set<string>();
    for (const route of routes) {
      const answer = await ask(token, route.method, concrete(route.pattern));
      const name = `${route.method} ${route.pattern}`;
      if (reached !== null) passed.add(name);
      else expect(answer, name).toEqual({ status: 403, code: 'support_route_unsupported' });
    }
    expect([...passed].sort()).toEqual([...ALLOWED].sort());
    expect(VISITOR_ROUTES).toHaveLength(ALLOWED.length);
  }, 120_000);

  it('are decided before any router of the API, and before the limit that asks Oxy', () => {
    const source = readFileSync(INDEX, 'utf8');
    const gate = source.indexOf('\napp.use(supportPrincipalGate);');
    expect(gate).toBeGreaterThan(-1);
    expect(source.match(/app\.use\(supportPrincipalGate\)/g)).toHaveLength(1);
    expect(source.indexOf('createOxyRateLimit(oxy')).toBeGreaterThan(gate);
    for (const mount of mountsOfIndex()) expect(mount.at, mount.path).toBeGreaterThan(gate);
  });

  it('do not stretch: another verb, a deeper path, an encoded or differently written one', async () => {
    const token = await mint();
    for (const [method, path] of [
      ['DELETE', '/v1/conversations/abc'],
      ['PATCH', '/v1/conversations/abc'],
      ['PUT', '/v1/conversations/abc'],
      ['HEAD', '/v1/conversations'],
      ['POST', '/v1/conversations'],
      ['GET', '/v1/conversations/'],
      ['GET', '/V1/conversations'],
      ['GET', '/v1//conversations'],
      ['GET', '/v1/conversations/abc/messages'],
      ['GET', '/v1/conversations/abc%2F..%2F..%2Fagents'],
      ['POST', '/v1/chat/completions/'],
      ['POST', '/alia/chat'],
      ['GET', `/agents/${OXANA_GEMIE_ID}/profile`],
      ['GET', '/me'],
      ['GET', '/socket.io/?EIO=4&transport=polling'],
      ['GET', '/'],
    ]) {
      const { status } = await ask(token, method as string, path as string);
      expect(status, `${method} ${path}`).toBe(403);
      expect(reached).toBeNull();
    }
  });
});

describe('what an admitted request carries', () => {
  it('is a principal, never a user, and no token', async () => {
    await ask(await mint(), 'POST', '/v1/chat/completions');
    expect(reached?.user).toBeUndefined();
    expect(reached?.authorization).toBeUndefined();
    expect(reached?.principal).toEqual({
      id: expect.stringMatching(/^support-visitor:/),
      tenantId: 'oxy',
      agentId: OXANA_GEMIE_ID,
      sessionId: 'session-abcdef12',
    });
  });

  it('reaches her profile and no other gemie’s', async () => {
    const token = await mint();
    expect((await ask(token, 'GET', `/v1/agents/${OXANA_GEMIE_ID}/profile`)).status).toBe(200);
    expect(
      await ask(token, 'GET', '/v1/agents/01a2d51f-0000-759f-9ca5-06c6d1582b0d/profile'),
    ).toEqual({
      status: 404,
      code: 'agent_unavailable',
    });
  });

  it('leaves every other credential, and none, exactly as it came', async () => {
    for (const authorization of ['Bearer an.oxy.jwt', 'Bearer oxy_sk_x', undefined]) {
      const res = await fetch(`${base}/v1/agents`, {
        headers: authorization ? { Authorization: authorization } : {},
      });
      expect(res.status).toBe(200);
      expect(reached?.authorization).toBe(authorization);
      expect(reached?.principal).toBeUndefined();
    }
  });
});

describe('what is refused', () => {
  const chat = (token: string, over: Record<string, string | undefined> = {}, body?: string) =>
    ask(token, 'POST', '/v1/chat/completions', over, body);

  it('a token that is unknown, expired, or used from another site or tenant', async () => {
    const token = await mint();
    const required = { status: 401, code: 'support_session_required' };
    expect(await chat(`${SUPPORT_TOKEN_PREFIX}made-up`)).toEqual(required);
    expect(await chat(token, { Origin: 'https://www.oxy.so' })).toEqual(required);
    expect(await chat(token, { Origin: 'https://evil.example' })).toEqual(required);
    expect(await chat(token, { Origin: undefined })).toEqual(required);
    expect(await chat(token, { 'X-Support-Tenant': 'other' })).toEqual(required);
    expect(await chat(token, { 'X-Support-Tenant': undefined })).toEqual(required);
    expect((await chat(token)).status).toBe(200);
    vi.useFakeTimers({ toFake: ['Date'], now: Date.now() + SESSION_TTL_SECONDS * 1000 + 1 });
    try {
      expect(await chat(token)).toEqual(required);
    } finally {
      vi.useRealTimers();
    }
  });

  it('a body that is large, or that could become large', async () => {
    const token = await mint();
    const large = { status: 413, code: 'request_too_large' };
    expect(await chat(token, {}, 'x'.repeat(256 * 1024 + 1))).toEqual(large);
    expect(await chat(token, { 'Content-Encoding': 'gzip' })).toEqual(large);
  });

  it('a flood from one address', async () => {
    const token = await mint();
    const statuses: number[] = [];
    for (let i = 0; i < 121; i += 1) {
      statuses.push((await chat(token, { 'X-Forwarded-For': '192.0.2.7' })).status);
    }
    expect(statuses.slice(0, 120).every((status) => status === 200)).toBe(true);
    expect(statuses[120]).toBe(429);
  });
});

describe('the sockets', () => {
  it('never take a visitor’s token, and never ask Oxy about it', async () => {
    const asked = vi.spyOn(globalThis, 'fetch').mockRejectedValue(new Error('no network'));
    try {
      const { authenticateSocketSession, authenticateSocketToken } = await import(
        '../../lib/socket-session-auth.js'
      );
      const token = await mint();
      expect(await authenticateSocketSession(token)).toBeNull();
      expect(await authenticateSocketToken(token)).toBeNull();
      expect(asked).not.toHaveBeenCalled();
    } finally {
      asked.mockRestore();
    }
  });
});
