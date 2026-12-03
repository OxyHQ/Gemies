import { readdirSync, readFileSync, statSync } from 'node:fs';
import { afterEach, describe, expect, it } from 'vitest';
import type { ChatgptTurnError } from '../errors.js';
import { REFRESH_LEAD_MS, TokenManager } from '../token-manager.js';
import { fakeFetch, json, NOW, tempStore, tokenResponse, tokensAt } from './kit.js';

const cleanups: (() => void)[] = [];
afterEach(() => {
  for (const cleanup of cleanups.splice(0)) cleanup();
});

function setup(
  stored = tokensAt(),
  handler: Parameters<typeof fakeFetch>[0] = () => json(tokenResponse()),
) {
  const made = tempStore();
  cleanups.push(made.cleanup);
  if (stored) made.store.saveTokens(stored);
  const net = fakeFetch(handler);
  const clock = { now: NOW };
  const manager = new TokenManager({ store: made.store, fetch: net.fetch, now: () => clock.now });
  return { ...made, ...net, manager, clock };
}

const failure = async (promise: Promise<unknown>) => {
  try {
    await promise;
  } catch (err) {
    return err as ChatgptTurnError;
  }
  throw new Error('expected a failure');
};

describe('TokenManager', () => {
  it('hands out the stored token while it has time left, without any request', async () => {
    const { manager, calls } = setup();
    expect(await manager.accessToken()).toBe('access-token-AAAAAAAA');
    expect(calls).toHaveLength(0);
  });

  it('renews before expiry, replacing access, refresh, expiry and scopes together', async () => {
    const { manager, store, clock, calls } = setup(tokensAt(), () =>
      json(
        tokenResponse({
          scope: 'openid chatgpt.tokens.use.direct offline_access',
          earliest_refresh_at: 1_900_000_000,
        }),
      ),
    );
    clock.now = NOW + 3_600_000 - REFRESH_LEAD_MS + 1;
    expect(await manager.accessToken()).toBe('access-token-NEWNEWNEW');
    expect(calls).toHaveLength(1);
    expect(store.tokens()).toEqual(
      tokensAt({
        accessToken: 'access-token-NEWNEWNEW',
        refreshToken: 'refresh-token-NEWNEWNEW',
        expiresAt: clock.now + 3_600_000,
        earliestRefreshAt: 1_900_000_000_000,
        scopes: ['openid', 'chatgpt.tokens.use.direct', 'offline_access'],
      }),
    );
    expect(statSync(store.tokensPath).mode & 0o777).toBe(0o600);
  });

  it('serialises concurrent renewals: one request, every caller gets the new token', async () => {
    let release!: () => void;
    const gate = new Promise<void>((resolve) => {
      release = resolve;
    });
    const { manager, clock, calls } = setup(tokensAt(), async () => {
      await gate;
      return json(tokenResponse());
    });
    clock.now = NOW + 3_600_000 - 1000;
    const all = Promise.all([manager.accessToken(), manager.accessToken(), manager.accessToken()]);
    await new Promise((r) => setTimeout(r, 20));
    expect(calls).toHaveLength(1);
    release();
    expect(await all).toEqual(Array(3).fill('access-token-NEWNEWNEW'));
    expect(calls).toHaveLength(1);
  });

  it('renews a token OpenAI refused, but not when a newer one is already stored', async () => {
    const { manager, calls } = setup();
    expect(await manager.accessToken({ rejected: 'access-token-AAAAAAAA' })).toBe(
      'access-token-NEWNEWNEW',
    );
    expect(calls).toHaveLength(1);
    // The refused token is no longer the stored one: no second renewal.
    expect(await manager.accessToken({ rejected: 'access-token-AAAAAAAA' })).toBe(
      'access-token-NEWNEWNEW',
    );
    expect(calls).toHaveLength(1);
  });

  it('signs out for good when the refresh token is dead, and deletes the file', async () => {
    for (const code of [
      'invalid_grant',
      'refresh_token_expired',
      'refresh_token_reused',
      'refresh_token_invalidated',
    ]) {
      const { manager, store, clock } = setup(tokensAt(), () => json({ error: code }, 400));
      clock.now = NOW + 3_600_000;
      const error = await failure(manager.accessToken());
      expect(error.code).toBe('signin_required');
      expect(store.signedIn()).toBe(false);
      // Nothing more is served until a new sign-in.
      expect((await failure(manager.accessToken())).code).toBe('signin_required');
    }
  });

  it('keeps the tokens through a network failure or a server error', async () => {
    const { manager, store, clock } = setup(tokensAt(), () => json({ error: 'server_error' }, 503));
    clock.now = NOW + 3_600_000;
    expect((await failure(manager.accessToken())).code).toBe('upstream');
    expect(store.tokens()).toEqual(tokensAt());
    const down = setup(tokensAt(), () => {
      throw new Error('offline');
    });
    down.clock.now = NOW + 3_600_000;
    expect((await failure(down.manager.accessToken())).code).toBe('upstream');
    expect(down.store.signedIn()).toBe(true);
  });

  it('signs out when a renewal no longer carries chatgpt.tokens.use.direct', async () => {
    const { manager, store, clock } = setup(tokensAt(), () =>
      json(tokenResponse({ scope: 'openid profile' })),
    );
    clock.now = NOW + 3_600_000;
    expect((await failure(manager.accessToken())).code).toBe('signin_required');
    expect(store.signedIn()).toBe(false);
  });

  it('does not renew before earliest_refresh_at while the token still works', async () => {
    const stored = tokensAt({
      expiresAt: NOW + 30_000,
      earliestRefreshAt: NOW + 120_000,
    });
    const { manager, calls } = setup(stored);
    expect(await manager.accessToken()).toBe('access-token-AAAAAAAA');
    expect(calls).toHaveLength(0);
  });

  it('only the tokens file ever holds a token', async () => {
    const { manager, dir, clock } = setup();
    clock.now = NOW + 3_600_000;
    await manager.accessToken();
    const files = readdirSync(dir);
    expect(files.sort()).toEqual(['chatgpt-tokens.json']);
    expect(readFileSync(`${dir}/chatgpt-tokens.json`, 'utf8')).toContain('NEWNEWNEW');
  });
});
