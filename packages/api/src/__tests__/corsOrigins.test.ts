import express from 'express';
import type { Express } from 'express';
import type { Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import { createOxyCors } from '@oxy.so/core/server';
import { DEV_ORIGINS, PRODUCTION_ORIGINS, createInternalCors } from '../lib/cors-origins.js';

/**
 * What the internal-routes CORS middleware actually answers, driven over a real
 * socket.
 *
 * A gate over the allowlist alone would pass with a correct list and a broken
 * matcher, so this measures the middleware `index.ts` mounts, built by the
 * function `index.ts` calls, against the same origins that were probed on
 * production. `vitest.config.ts` aliases `@oxy.so/core/server` to a mock; that
 * mock re-exports the REAL `createOxyCors` precisely so this file cannot end up
 * measuring a stub of the rule it is here to check.
 */

/**
 * Three middlewares on one server, so the leak and its absence are read the
 * same way, through the same client.
 *
 * `/unfiltered` deliberately hands `exp://localhost:8150` straight to
 * `createOxyCors`. This locks the shared helper's repaired behavior in addition
 * to Alia's own defensive filtering: neither layer may turn one opaque origin
 * into permission for every custom scheme.
 */
const MOUNTS = {
  shipped: '/shipped',
  webUrl: '/web-url',
  unfiltered: '/unfiltered',
} as const;

const CUSTOM_SCHEME_ORIGINS = [
  'vscode-webview://abc123',
  'capacitor://localhost',
  'chrome-extension://abcdefghijklmnopabcdefghijklmnop',
  'exp://localhost:8150',
  'app://alia',
] as const;

let server: Server;
let base: string;

function app(): Express {
  const instance = express();
  instance.use(MOUNTS.shipped, createInternalCors(undefined));
  // Deployment configuration is not a literal in this repo: `WEB_URL` reaches
  // the allowlist from the environment, where no scan of source can see it.
  instance.use(MOUNTS.webUrl, createInternalCors('exp://localhost:8150'));
  instance.use(
    MOUNTS.unfiltered,
    createOxyCors({
      appOrigins: [...PRODUCTION_ORIGINS, 'exp://localhost:8150'],
      methods: ['GET', 'POST', 'OPTIONS'],
    }),
  );
  instance.use((_req, res) => {
    res.status(200).json({ ok: true });
  });
  return instance;
}

interface Answer {
  readonly status: number;
  readonly allowOrigin: string | null;
  readonly allowCredentials: string | null;
}

async function ask(mount: string, origin: string | undefined, method = 'GET'): Promise<Answer> {
  const headers: Record<string, string> = origin === undefined ? {} : { Origin: origin };
  if (method === 'OPTIONS') headers['Access-Control-Request-Method'] = 'GET';
  const response = await fetch(`${base}${mount}/catalogue`, { method, headers });
  await response.arrayBuffer();
  return {
    status: response.status,
    allowOrigin: response.headers.get('access-control-allow-origin'),
    allowCredentials: response.headers.get('access-control-allow-credentials'),
  };
}

beforeAll(async () => {
  server = await new Promise<Server>((resolve) => {
    const listening = app().listen(0, '127.0.0.1', () => resolve(listening));
  });
  base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
});

afterAll(
  async () =>
    await new Promise<void>((resolve, reject) => {
      server.close((error) => (error ? reject(error) : resolve()));
    }),
);

describe('the internal-routes CORS middleware', () => {
  it('rejects every custom scheme when one opaque origin is on the list', async () => {
    /**
     * This was the original reproduction: every custom scheme serialises to an
     * opaque origin. The shared helper now rejects that configuration instead
     * of echoing the raw Origin header, and this direct mount prevents a future
     * dependency change from silently reopening the hole.
     */
    for (const origin of CUSTOM_SCHEME_ORIGINS) {
      const answer = await ask(MOUNTS.unfiltered, origin);
      expect(answer.allowOrigin).toBeNull();
      expect(answer.allowCredentials).toBeNull();
    }

    // Normal web and literal opaque origins remain refused as well.
    expect((await ask(MOUNTS.unfiltered, 'https://evil.example.com')).allowOrigin).toBeNull();
    expect((await ask(MOUNTS.unfiltered, 'null')).allowOrigin).toBeNull();
  });

  it('answers no custom scheme, on the middleware that ships', async () => {
    for (const origin of [
      ...CUSTOM_SCHEME_ORIGINS,
      'file://',
      'null',
      'https://evil.example.com',
    ]) {
      const answer = await ask(MOUNTS.shipped, origin);
      expect({ origin, ...answer }).toEqual({
        origin,
        status: 200,
        allowOrigin: null,
        allowCredentials: null,
      });
    }
  });

  it('answers every first-party origin, with credentials', async () => {
    // The positive control for the assertion above, read over the real lists
    // rather than a sample: an empty or mis-built allowlist fails here.
    expect([...PRODUCTION_ORIGINS, ...DEV_ORIGINS].length).toBeGreaterThanOrEqual(7);
    for (const origin of [...PRODUCTION_ORIGINS, ...DEV_ORIGINS]) {
      expect(await ask(MOUNTS.shipped, origin)).toEqual({
        status: 200,
        allowOrigin: origin,
        allowCredentials: 'true',
      });
    }
  });

  it('carries the same answers through preflight', async () => {
    // A GET is the wrong half to check on its own: a browser asks OPTIONS
    // first, and a preflight that leaked would admit the request before any GET
    // was made.
    expect(await ask(MOUNTS.shipped, 'vscode-webview://abc123', 'OPTIONS')).toEqual({
      status: 204,
      allowOrigin: null,
      allowCredentials: null,
    });
    expect(await ask(MOUNTS.shipped, 'https://alia.onl', 'OPTIONS')).toEqual({
      status: 204,
      allowOrigin: 'https://alia.onl',
      allowCredentials: 'true',
    });
  });

  it("admits the SDK's app assertion header through preflight", async () => {
    // @gemies/sdk sends X-Oxy-App-Assertion beside the session (ADR 0045);
    // a preflight that did not list it refused every such request before it
    // was made (clarity.surf on /v1, 2026-10-20; the same list is here).
    const response = await fetch(`${base}${MOUNTS.shipped}/catalogue`, {
      method: 'OPTIONS',
      headers: {
        Origin: 'https://alia.onl',
        'Access-Control-Request-Method': 'POST',
        'Access-Control-Request-Headers': 'authorization,content-type,x-oxy-app-assertion',
      },
    });
    await response.arrayBuffer();
    expect(response.headers.get('access-control-allow-origin')).toBe('https://alia.onl');
    expect(
      response.headers
        .get('access-control-allow-headers')
        ?.toLowerCase()
        .split(',')
        .map((header) => header.trim()),
    ).toContain('x-oxy-app-assertion');
  });

  it("admits the SDK's Idempotency-Key header through preflight", async () => {
    // @gemies/sdk names every turn request with it (ADR 0049); a preflight that did not list it
    // would refuse every turn a browser sends.
    const response = await fetch(`${base}${MOUNTS.shipped}/catalogue`, {
      method: 'OPTIONS',
      headers: {
        Origin: 'https://alia.onl',
        'Access-Control-Request-Method': 'POST',
        'Access-Control-Request-Headers': 'authorization,content-type,idempotency-key',
      },
    });
    await response.arrayBuffer();
    expect(
      response.headers
        .get('access-control-allow-headers')
        ?.toLowerCase()
        .split(',')
        .map((header) => header.trim()),
    ).toContain('idempotency-key');
  });

  it('allows Mention, on both of its web hosts, to read the catalogue over GET and preflight', async () => {
    for (const origin of ['https://mention.earth', 'https://mention.org']) {
      expect(await ask(MOUNTS.shipped, origin)).toEqual({
        status: 200,
        allowOrigin: origin,
        allowCredentials: 'true',
      });
      expect(await ask(MOUNTS.shipped, origin, 'OPTIONS')).toEqual({
        status: 204,
        allowOrigin: origin,
        allowCredentials: 'true',
      });
    }
    expect((await ask(MOUNTS.shipped, 'https://mention.org.evil.example')).allowOrigin).toBeNull();
  });

  it('allows the Gemies web app, but not www, over GET and preflight', async () => {
    expect(await ask(MOUNTS.shipped, 'https://gemies.ai')).toEqual({
      status: 200,
      allowOrigin: 'https://gemies.ai',
      allowCredentials: 'true',
    });
    expect(await ask(MOUNTS.shipped, 'https://gemies.ai', 'OPTIONS')).toEqual({
      status: 204,
      allowOrigin: 'https://gemies.ai',
      allowCredentials: 'true',
    });
    // `www.gemies.ai` redirects to the apex (`packages/app/worker/index.js`): it runs no app.
    expect((await ask(MOUNTS.shipped, 'https://www.gemies.ai')).allowOrigin).toBeNull();
  });

  it('allows the temporary beta host, exact origin only, over GET and preflight', async () => {
    // beta.gemies.ai: remove with its entry in cors-origins.ts.
    for (const origin of ['https://beta.gemies.ai']) {
      expect(await ask(MOUNTS.shipped, origin)).toEqual({
        status: 200,
        allowOrigin: origin,
        allowCredentials: 'true',
      });
      expect(await ask(MOUNTS.shipped, origin, 'OPTIONS')).toEqual({
        status: 204,
        allowOrigin: origin,
        allowCredentials: 'true',
      });
    }
    // A neighbouring host, or Mention's retired beta, is not admitted: no wildcard, no suffix match.
    for (const origin of [
      'https://evil.gemies.ai',
      'https://evil.mention.org',
      'https://beta.mention.org',
      'https://beta.gemies.ai.evil.example',
      'https://beta2.gemies.ai',
      'http://beta.gemies.ai',
    ]) {
      expect((await ask(MOUNTS.shipped, origin)).allowOrigin).toBeNull();
    }
  });

  it("allows the Bloom app's web working copy on localhost:4317, exact origin only", async () => {
    expect(await ask(MOUNTS.shipped, 'http://localhost:4317')).toEqual({
      status: 200,
      allowOrigin: 'http://localhost:4317',
      allowCredentials: 'true',
    });
    expect(await ask(MOUNTS.shipped, 'http://localhost:4317', 'OPTIONS')).toEqual({
      status: 204,
      allowOrigin: 'http://localhost:4317',
      allowCredentials: 'true',
    });
    for (const origin of [
      'http://localhost:4318',
      'https://localhost:4317',
      'http://127.0.0.1:4317',
    ]) {
      expect((await ask(MOUNTS.shipped, origin)).allowOrigin).toBeNull();
    }
  });

  it('allows Inbosh (inbo.sh), which no *.oxy.so rule covers, over GET and preflight', async () => {
    expect(await ask(MOUNTS.shipped, 'https://inbo.sh')).toEqual({
      status: 200,
      allowOrigin: 'https://inbo.sh',
      allowCredentials: 'true',
    });
    expect(await ask(MOUNTS.shipped, 'https://inbo.sh', 'OPTIONS')).toEqual({
      status: 204,
      allowOrigin: 'https://inbo.sh',
      allowCredentials: 'true',
    });
  });

  it('drops an opaque WEB_URL instead of admitting every scheme through it', async () => {
    expect((await ask(MOUNTS.webUrl, 'exp://localhost:8150')).allowOrigin).toBeNull();
    expect((await ask(MOUNTS.webUrl, 'vscode-webview://abc123')).allowOrigin).toBeNull();
    // Dropped, not fatal: the rest of the allowlist still answers.
    expect((await ask(MOUNTS.webUrl, 'https://alia.onl')).allowOrigin).toBe('https://alia.onl');
  });

  it('leaves a request with no Origin header alone', async () => {
    // Why deleting the `exp://` entry breaks no native client: CORS is a
    // browser rule, and `packages/app` on a device sends no Origin at all, so
    // it never took a decision from this middleware in the first place.
    expect(await ask(MOUNTS.shipped, undefined)).toEqual({
      status: 200,
      allowOrigin: null,
      allowCredentials: null,
    });
  });
});
