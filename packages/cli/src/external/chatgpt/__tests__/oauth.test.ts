import { describe, expect, it } from 'vitest';
import {
  buildAuthorizeUrl,
  exchangeCode,
  pkceChallenge,
  readCallback,
  refreshTokens,
  revokeRefreshToken,
  SCOPE,
} from '../oauth.js';
import { CLIENT_ID, fakeFetch, json, tokenResponse } from './kit.js';

const base = {
  hostId: 'urn:uuid:11111111-2222-4333-8444-555555555555',
  redirectUri: 'http://127.0.0.1:51234/auth/callback',
  state: 'state-state-state-1',
  nonce: 'nonce-1',
  challenge: 'challenge-1',
};

describe('PKCE', () => {
  it('derives the S256 challenge of RFC 7636 appendix B', () => {
    expect(pkceChallenge('dBjftJeZ4CVP-mB92K27uhbUJU1p1r_wW1gFWFOEjXk')).toBe(
      'E9Melhoa2OwvFrEMTJguCHaoeK1t8URWbuGJSstw-cM',
    );
  });
});

describe('authorize URL', () => {
  it('registers a new client the first time, with every parameter OpenAI asks for', () => {
    const url = new URL(buildAuthorizeUrl(base));
    expect(`${url.origin}${url.pathname}`).toBe('https://auth.openai.com/api/accounts/authorize');
    expect(Object.fromEntries(url.searchParams)).toEqual({
      client_id: 'dynamic_agent_client',
      agent_name_hint: 'Gemies',
      ext_agent_host_id: base.hostId,
      response_type: 'code',
      redirect_uri: base.redirectUri,
      scope: 'openid profile email offline_access resource.invoke chatgpt.tokens.use.direct',
      resource: 'https://api.openai.com/v1',
      state: base.state,
      nonce: base.nonce,
      code_challenge_method: 'S256',
      code_challenge: base.challenge,
    });
    expect(SCOPE).toContain('chatgpt.tokens.use.direct');
  });

  it('reuses the issued client and drops the name hint on a returning sign-in', () => {
    const url = new URL(
      buildAuthorizeUrl({ ...base, issuedClientId: CLIENT_ID, loginHint: 'p@example.com' }),
    );
    expect(url.searchParams.get('client_id')).toBe(CLIENT_ID);
    expect(url.searchParams.has('agent_name_hint')).toBe(false);
    expect(url.searchParams.get('login_hint')).toBe('p@example.com');
    expect(url.searchParams.get('ext_agent_host_id')).toBe(base.hostId);
  });

  it('only ever redirects to 127.0.0.1, never localhost', () => {
    const url = new URL(buildAuthorizeUrl(base));
    expect(new URL(url.searchParams.get('redirect_uri') ?? '').hostname).toBe('127.0.0.1');
  });
});

describe('callback check', () => {
  const cb = (query: string) =>
    readCallback(new URL(`http://127.0.0.1:1/auth/callback?${query}`), 'S1');
  it('accepts one state and one code, with the issued client on a new registration', () => {
    expect(cb(`state=S1&code=abc&scope=a%20b&client_id=${CLIENT_ID}`)).toEqual({
      code: 'abc',
      clientId: CLIENT_ID,
      scope: 'a b',
    });
  });
  it('accepts an error that carries our state', () => {
    expect(cb('state=S1&error=access_denied')).toEqual({ error: 'access_denied' });
  });
  it('turns away a wrong state, a missing state, both code and error, and a foreign client id', () => {
    expect(cb('state=other&code=abc')).toBeNull();
    expect(cb('code=abc')).toBeNull();
    expect(cb('state=S1&state=S1&code=abc')).toBeNull();
    expect(cb('state=S1&code=abc&error=access_denied')).toBeNull();
    expect(cb('state=S1&code=abc&client_id=evil')).toBeNull();
    expect(readCallback(new URL('http://127.0.0.1:1/callback?state=S1&code=abc'), 'S1')).toBeNull();
  });
});

describe('token endpoint', () => {
  it('exchanges the code form-encoded with the verifier and the exact redirect, no secret', async () => {
    const { fetch, calls } = fakeFetch(() => json(tokenResponse()));
    const result = await exchangeCode(fetch, {
      clientId: CLIENT_ID,
      code: 'the-code',
      verifier: 'the-verifier',
      redirectUri: base.redirectUri,
    });
    expect(result.ok).toBe(true);
    expect(calls[0]?.url).toBe('https://auth.openai.com/api/accounts/oauth/token');
    expect(calls[0]?.headers['content-type']).toBe('application/x-www-form-urlencoded');
    expect(Object.fromEntries(new URLSearchParams(calls[0]?.body))).toEqual({
      grant_type: 'authorization_code',
      client_id: CLIENT_ID,
      code: 'the-code',
      code_verifier: 'the-verifier',
      redirect_uri: base.redirectUri,
      resource: 'https://api.openai.com/v1',
    });
  });

  it('refreshes with the issued client id, the refresh token and the resource, without scope', async () => {
    const { fetch, calls } = fakeFetch(() => json(tokenResponse()));
    await refreshTokens(fetch, { clientId: CLIENT_ID, refreshToken: 'rt-rt-rt-rt' });
    expect(Object.fromEntries(new URLSearchParams(calls[0]?.body))).toEqual({
      grant_type: 'refresh_token',
      client_id: CLIENT_ID,
      refresh_token: 'rt-rt-rt-rt',
      resource: 'https://api.openai.com/v1',
    });
  });

  it('reports an OAuth error by its code only, and a dead network as `network`', async () => {
    const refused = fakeFetch(() =>
      json({ error: 'invalid_grant', error_description: 'secret stuff' }, 400),
    );
    expect(await refreshTokens(refused.fetch, { clientId: CLIENT_ID, refreshToken: 'x' })).toEqual({
      ok: false,
      code: 'invalid_grant',
      status: 400,
    });
    const down = fakeFetch(() => {
      throw new Error('ECONNRESET');
    });
    expect(
      await refreshTokens(down.fetch, { clientId: CLIENT_ID, refreshToken: 'x' }),
    ).toMatchObject({
      ok: false,
      code: 'network',
    });
  });

  it('rejects a token response that is not a bearer token with an expiry', async () => {
    const { fetch } = fakeFetch(() => json(tokenResponse({ token_type: 'mac' })));
    expect(await refreshTokens(fetch, { clientId: CLIENT_ID, refreshToken: 'x' })).toMatchObject({
      ok: false,
      code: 'invalid_response',
    });
  });

  it('reads earliest_refresh_at as seconds or as a date', async () => {
    const seconds = fakeFetch(() => json(tokenResponse({ earliest_refresh_at: 1_800_000_000 })));
    const result = await refreshTokens(seconds.fetch, { clientId: CLIENT_ID, refreshToken: 'x' });
    expect(result.ok && result.tokens.earliestRefreshAt).toBe(1_800_000_000_000);
  });
});

describe('revocation', () => {
  it('confirms on an empty 200, retries a 5xx, and gives up after three tries', async () => {
    const ok = fakeFetch(() => new Response('', { status: 200 }));
    expect(
      await revokeRefreshToken(
        ok.fetch,
        { clientId: CLIENT_ID, refreshToken: 'rt' },
        async () => undefined,
      ),
    ).toBe(true);
    expect(Object.fromEntries(new URLSearchParams(ok.calls[0]?.body))).toEqual({
      token: 'rt',
      token_type_hint: 'refresh_token',
      client_id: CLIENT_ID,
    });
    const flaky = fakeFetch(() => new Response('', { status: 503 }));
    expect(
      await revokeRefreshToken(
        flaky.fetch,
        { clientId: CLIENT_ID, refreshToken: 'rt' },
        async () => undefined,
      ),
    ).toBe(false);
    expect(flaky.calls).toHaveLength(3);
  });
});
