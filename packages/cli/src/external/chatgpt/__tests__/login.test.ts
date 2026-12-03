import { existsSync, readFileSync } from 'node:fs';
import { afterEach, describe, expect, it } from 'vitest';
import { signInWithChatgpt, type LoginDeps, type LoginResult } from '../login.js';
import {
  CLIENT_ID,
  fakeFetch,
  idToken,
  json,
  NOW,
  staticJwks,
  tempStore,
  tokenResponse,
} from './kit.js';

const cleanups: (() => void)[] = [];
afterEach(() => {
  for (const cleanup of cleanups.splice(0)) cleanup();
});

interface Run {
  result: LoginResult;
  urls: URL[];
  exchanges: URLSearchParams[];
  store: ReturnType<typeof tempStore>['store'];
  hostFileExistedWhenBrowserOpened: boolean[];
}

/**
 * Drives a whole sign-in against this computer's real loopback server, with OpenAI replaced by a
 * fake `fetch`. `browser` plays the person's browser: it receives the authorize URL and decides what
 * OpenAI redirects back with.
 */
async function signIn(options: {
  store?: ReturnType<typeof tempStore>['store'];
  browser?: (
    url: URL,
    redirect: (query: Record<string, string>, path?: string) => Promise<number>,
  ) => Promise<void>;
  token?: (url: URL, body: URLSearchParams) => Response;
  idClaims?: Record<string, unknown>;
  issued?: string | null;
}): Promise<Run> {
  const made = options.store ? { store: options.store } : tempStore();
  if (!options.store) cleanups.push((made as ReturnType<typeof tempStore>).cleanup);
  const store = made.store;
  const urls: URL[] = [];
  const exchanges: URLSearchParams[] = [];
  const hostFileExistedWhenBrowserOpened: boolean[] = [];
  const { fetch } = fakeFetch((call) => {
    const body = new URLSearchParams(call.body);
    exchanges.push(body);
    const url = urls[urls.length - 1] as URL;
    if (options.token) return options.token(url, body);
    return json(
      tokenResponse({
        id_token: idToken({
          nonce: url.searchParams.get('nonce'),
          aud: body.get('client_id'),
          ...(options.idClaims ?? {}),
        }),
      }),
    );
  });
  const deps: LoginDeps = {
    store,
    fetch,
    now: () => NOW,
    jwks: staticJwks(),
    print: () => undefined,
    timeoutMs: 5000,
    openBrowser: (raw) => {
      const url = new URL(raw);
      urls.push(url);
      hostFileExistedWhenBrowserOpened.push(existsSync(store.hostPath));
      const redirect = async (query: Record<string, string>, path = '/auth/callback') => {
        const target = new URL(url.searchParams.get('redirect_uri') as string);
        target.pathname = path;
        for (const [key, value] of Object.entries(query)) target.searchParams.set(key, value);
        return (await globalThis.fetch(target)).status;
      };
      const issued = options.issued === undefined ? CLIENT_ID : options.issued;
      void (
        options.browser ??
        (async (u, go) => {
          await go({
            state: u.searchParams.get('state') as string,
            code: 'auth-code',
            ...(issued && u.searchParams.get('client_id') === 'dynamic_agent_client'
              ? { client_id: issued }
              : {}),
          });
        })
      )(url, redirect);
    },
  };
  return {
    result: await signInWithChatgpt(deps),
    urls,
    exchanges,
    store,
    hostFileExistedWhenBrowserOpened,
  };
}

describe('sign in with ChatGPT', () => {
  it('registers, exchanges, validates and stores the tokens; the host id was on disk first', async () => {
    const run = await signIn({});
    expect(run.result).toEqual({ ok: true, clientId: CLIENT_ID, email: 'person@example.com' });
    expect(run.hostFileExistedWhenBrowserOpened).toEqual([true]);
    expect(run.urls[0]?.searchParams.get('client_id')).toBe('dynamic_agent_client');
    expect(run.urls[0]?.searchParams.get('ext_agent_host_id')).toBe(run.store.host().hostId);
    expect(run.exchanges[0]?.get('client_id')).toBe(CLIENT_ID);
    expect(run.exchanges[0]?.get('redirect_uri')).toBe(
      run.urls[0]?.searchParams.get('redirect_uri'),
    );
    expect(run.exchanges[0]?.get('code_verifier')).toBeTruthy();
    expect(run.store.tokens()).toMatchObject({
      clientId: CLIENT_ID,
      accessToken: 'access-token-NEWNEWNEW',
      refreshToken: 'refresh-token-NEWNEWNEW',
      expiresAt: NOW + 3_600_000,
    });
    expect(run.store.host()).toMatchObject({ clientId: CLIENT_ID, account: { sub: 'user-1' } });
  });

  it('uses 127.0.0.1 with a random port, and the same host id and issued client on the next sign-in', async () => {
    const first = await signIn({});
    const second = await signIn({ store: first.store });
    expect(first.urls[0]?.searchParams.get('redirect_uri')).toMatch(
      /^http:\/\/127\.0\.0\.1:\d+\/auth\/callback$/,
    );
    expect(second.urls[0]?.searchParams.get('client_id')).toBe(CLIENT_ID);
    expect(second.urls[0]?.searchParams.has('agent_name_hint')).toBe(false);
    expect(second.urls[0]?.searchParams.get('login_hint')).toBe('person@example.com');
    expect(second.urls[0]?.searchParams.get('ext_agent_host_id')).toBe(
      first.urls[0]?.searchParams.get('ext_agent_host_id'),
    );
    expect(second.result.ok).toBe(true);
  });

  it('ignores a request with the wrong state and still finishes with the real redirect', async () => {
    let strayStatus = 0;
    const run = await signIn({
      browser: async (url, go) => {
        strayStatus = await go({ state: 'attacker-state', code: 'evil' });
        await go({
          state: url.searchParams.get('state') as string,
          code: 'auth-code',
          client_id: CLIENT_ID,
        });
      },
    });
    expect(strayStatus).toBe(400);
    expect(run.result.ok).toBe(true);
    expect(run.exchanges).toHaveLength(1);
    expect(run.exchanges[0]?.get('code')).toBe('auth-code');
  });

  it('answers 404 for other paths', async () => {
    let status = 0;
    await signIn({
      browser: async (url, go) => {
        status = await go({}, '/elsewhere');
        await go({
          state: url.searchParams.get('state') as string,
          code: 'c',
          client_id: CLIENT_ID,
        });
      },
    });
    expect(status).toBe(404);
  });

  it('stops without exchanging anything when the person declines', async () => {
    const run = await signIn({
      browser: async (url, go) => {
        await go({ state: url.searchParams.get('state') as string, error: 'access_denied' });
      },
    });
    expect(run.result).toMatchObject({ ok: false, message: expect.stringContaining('declined') });
    expect(run.exchanges).toHaveLength(0);
    expect(run.store.signedIn()).toBe(false);
  });

  it('treats a new registration without an issued client id as incomplete', async () => {
    const run = await signIn({ issued: null });
    expect(run.result).toMatchObject({ ok: false, message: expect.stringContaining('incomplete') });
    expect(run.exchanges).toHaveLength(0);
  });

  it('refuses an ID token for another client, another nonce, or a forged signature', async () => {
    for (const claims of [
      { aud: 'oaiapp_other' },
      { nonce: 'not-ours' },
      { iss: 'https://evil.example' },
    ]) {
      const run = await signIn({
        token: (url, body) =>
          json(
            tokenResponse({
              id_token: idToken({
                nonce: url.searchParams.get('nonce'),
                aud: body.get('client_id'),
                ...claims,
              }),
            }),
          ),
      });
      expect(run.result.ok).toBe(false);
      expect(run.store.signedIn()).toBe(false);
    }
    const forged = await signIn({
      token: (url, body) =>
        json(
          tokenResponse({
            id_token: idToken(
              { nonce: url.searchParams.get('nonce'), aud: body.get('client_id') },
              { signWithOtherKey: true },
            ),
          }),
        ),
    });
    expect(forged.result).toMatchObject({
      ok: false,
      message: expect.stringContaining('could not be verified'),
    });
    expect(forged.store.signedIn()).toBe(false);
  });

  it('refuses a grant without chatgpt.tokens.use.direct, saying so, and stores no tokens', async () => {
    const run = await signIn({
      token: (url, body) =>
        json(
          tokenResponse({
            scope: 'openid profile email offline_access resource.invoke',
            id_token: idToken({ nonce: url.searchParams.get('nonce'), aud: body.get('client_id') }),
          }),
        ),
    });
    expect(run.result).toMatchObject({
      ok: false,
      message: expect.stringContaining('plan usage was not enabled'),
    });
    expect(run.store.signedIn()).toBe(false);
    expect(existsSync(run.store.tokensPath)).toBe(false);
  });

  it('keeps the saved sign-in untouched when another ChatGPT account answers', async () => {
    const first = await signIn({});
    const before = readFileSync(first.store.tokensPath, 'utf8');
    const second = await signIn({ store: first.store, idClaims: { sub: 'someone-else' } });
    expect(second.result).toMatchObject({
      ok: false,
      message: expect.stringContaining('different ChatGPT account'),
    });
    expect(readFileSync(first.store.tokensPath, 'utf8')).toBe(before);
  });

  it('reports an exchange refusal without echoing anything OpenAI sent', async () => {
    const run = await signIn({
      token: () => json({ error: 'invalid_grant', error_description: 'code SECRET-123' }, 400),
    });
    expect(run.result.ok).toBe(false);
    expect(JSON.stringify(run.result)).not.toContain('SECRET-123');
  });

  it('times out when the browser never comes back', async () => {
    const made = tempStore();
    cleanups.push(made.cleanup);
    const result = await signInWithChatgpt({
      store: made.store,
      print: () => undefined,
      openBrowser: () => undefined,
      timeoutMs: 50,
    });
    expect(result).toMatchObject({ ok: false, message: expect.stringContaining('timed out') });
  });
});
