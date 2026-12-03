/**
 * The OAuth side of Sign in with ChatGPT (OpenAI's token sharing for open-source software): the
 * authorize URL, PKCE, the code exchange, the rotating refresh and the revocation. Tokens go only to
 * auth.openai.com; no client secret exists in this flow. Every network call takes an injectable
 * `fetch`, so tests never reach OpenAI.
 */
import { createHash, randomBytes } from 'node:crypto';

export const AUTHORIZE_URL = 'https://auth.openai.com/api/accounts/authorize';
export const TOKEN_URL = 'https://auth.openai.com/api/accounts/oauth/token';
export const REVOKE_URL = 'https://auth.openai.com/api/accounts/oauth/revoke';
export const RESOURCE = 'https://api.openai.com/v1';
export const DYNAMIC_CLIENT_ID = 'dynamic_agent_client';
export const AGENT_NAME_HINT = 'Gemies';
export const REQUIRED_SCOPE = 'chatgpt.tokens.use.direct';
export const SCOPE = `openid profile email offline_access resource.invoke ${REQUIRED_SCOPE}`;
/** The client ids OpenAI issues look like `oaiapp_…`. */
export const ISSUED_CLIENT_ID = /^oaiapp_[\w-]+$/;
export const REFRESH_TIMEOUT_MS = 20_000;

/** Refresh errors after which the refresh token will never work again (OpenAI, errors and recovery). */
export const TERMINAL_REFRESH_ERRORS: ReadonlySet<string> = new Set([
  'invalid_grant',
  'invalid_refresh_token',
  'token_expired',
  'refresh_token_expired',
  'refresh_token_invalidated',
  'refresh_token_reused',
]);

export const base64url = (bytes: Buffer): string => bytes.toString('base64url');

export function randomToken(bytes = 32, random: (size: number) => Buffer = randomBytes): string {
  return base64url(random(bytes));
}

/** PKCE S256: base64url(SHA-256(verifier)), no padding. */
export function pkceChallenge(verifier: string): string {
  return base64url(createHash('sha256').update(verifier).digest());
}

export interface AuthorizeInput {
  /** The client OpenAI issued, or undefined for the first sign-in (dynamic registration). */
  readonly issuedClientId?: string;
  readonly hostId: string;
  readonly redirectUri: string;
  readonly state: string;
  readonly nonce: string;
  readonly challenge: string;
  readonly loginHint?: string;
  /** Ask for the consent screen again (plan usage was declined last time). */
  readonly promptConsent?: boolean;
}

export function buildAuthorizeUrl(input: AuthorizeInput): string {
  const params = new URLSearchParams({
    client_id: input.issuedClientId ?? DYNAMIC_CLIENT_ID,
    // The name is for the first registration only; a returning sign-in omits it.
    ...(input.issuedClientId
      ? {
          ...(input.loginHint ? { login_hint: input.loginHint } : {}),
          ...(input.promptConsent ? { prompt: 'consent' } : {}),
        }
      : { agent_name_hint: AGENT_NAME_HINT }),
    ext_agent_host_id: input.hostId,
    response_type: 'code',
    redirect_uri: input.redirectUri,
    scope: SCOPE,
    resource: RESOURCE,
    state: input.state,
    nonce: input.nonce,
    code_challenge_method: 'S256',
    code_challenge: input.challenge,
  });
  return `${AUTHORIZE_URL}?${params.toString()}`;
}

export interface TokenSet {
  readonly accessToken: string;
  readonly refreshToken?: string;
  readonly idToken?: string;
  readonly expiresInSeconds: number;
  readonly scopes: readonly string[];
  /** Epoch ms, when OpenAI said when renewing becomes possible. */
  readonly earliestRefreshAt: number | null;
}

export type OAuthResult =
  | { readonly ok: true; readonly tokens: TokenSet }
  | {
      readonly ok: false;
      /** OAuth `error` code, or `network` / `invalid_response`. */
      readonly code: string;
      readonly status: number;
    };

function earliest(value: unknown, now: number): number | null {
  void now;
  if (typeof value === 'number') return Number.isFinite(value) ? value * 1000 : null;
  if (typeof value === 'string') {
    const time = Date.parse(value);
    return Number.isFinite(time) ? time : null;
  }
  return null;
}

function parseTokens(raw: unknown, now: number): TokenSet | null {
  if (typeof raw !== 'object' || raw === null) return null;
  const body = raw as Record<string, unknown>;
  if (typeof body.access_token !== 'string' || body.access_token === '') return null;
  if (typeof body.token_type !== 'string' || body.token_type.toLowerCase() !== 'bearer')
    return null;
  if (typeof body.expires_in !== 'number' || !(body.expires_in > 0)) return null;
  if (typeof body.scope !== 'string') return null;
  return {
    accessToken: body.access_token,
    ...(typeof body.refresh_token === 'string' && body.refresh_token !== ''
      ? { refreshToken: body.refresh_token }
      : {}),
    ...(typeof body.id_token === 'string' && body.id_token !== ''
      ? { idToken: body.id_token }
      : {}),
    expiresInSeconds: body.expires_in,
    scopes: body.scope.split(/\s+/).filter(Boolean),
    earliestRefreshAt: earliest(body.earliest_refresh_at, now),
  };
}

async function postForm(
  fetchFn: typeof fetch,
  url: string,
  form: Record<string, string>,
  timeoutMs: number,
  now: number,
): Promise<OAuthResult> {
  let response: Response;
  try {
    response = await fetchFn(url, {
      method: 'POST',
      headers: { 'content-type': 'application/x-www-form-urlencoded', accept: 'application/json' },
      body: new URLSearchParams(form).toString(),
      signal: AbortSignal.timeout(timeoutMs),
    });
  } catch {
    return { ok: false, code: 'network', status: 0 };
  }
  let raw: unknown;
  try {
    raw = await response.json();
  } catch {
    raw = null;
  }
  if (!response.ok) {
    const error =
      typeof raw === 'object' &&
      raw !== null &&
      typeof (raw as { error?: unknown }).error === 'string'
        ? (raw as { error: string }).error
        : 'invalid_response';
    // Only a short OAuth code ever leaves here, never the body.
    return { ok: false, code: error.slice(0, 64), status: response.status };
  }
  const tokens = parseTokens(raw, now);
  return tokens
    ? { ok: true, tokens }
    : { ok: false, code: 'invalid_response', status: response.status };
}

export interface ExchangeInput {
  readonly clientId: string;
  readonly code: string;
  readonly verifier: string;
  readonly redirectUri: string;
}

export function exchangeCode(
  fetchFn: typeof fetch,
  input: ExchangeInput,
  now: number = Date.now(),
): Promise<OAuthResult> {
  return postForm(
    fetchFn,
    TOKEN_URL,
    {
      grant_type: 'authorization_code',
      client_id: input.clientId,
      code: input.code,
      code_verifier: input.verifier,
      redirect_uri: input.redirectUri,
      resource: RESOURCE,
    },
    30_000,
    now,
  );
}

/** The rotating refresh: presents the issued client id (never `dynamic_agent_client`), no `scope`. */
export function refreshTokens(
  fetchFn: typeof fetch,
  input: { clientId: string; refreshToken: string },
  now: number = Date.now(),
): Promise<OAuthResult> {
  return postForm(
    fetchFn,
    TOKEN_URL,
    {
      grant_type: 'refresh_token',
      client_id: input.clientId,
      refresh_token: input.refreshToken,
      resource: RESOURCE,
    },
    REFRESH_TIMEOUT_MS,
    now,
  );
}

/**
 * Revokes the refresh token at OpenAI. True when OpenAI confirmed (an empty 200, also for a token
 * that was already invalid); retried on a network failure or a 5xx.
 */
export async function revokeRefreshToken(
  fetchFn: typeof fetch,
  input: { clientId: string; refreshToken: string },
  sleep: (ms: number) => Promise<void> = (ms) => new Promise((r) => setTimeout(r, ms)),
): Promise<boolean> {
  const delays = [250, 1000];
  for (let attempt = 0; attempt < 3; attempt++) {
    try {
      const response = await fetchFn(REVOKE_URL, {
        method: 'POST',
        headers: { 'content-type': 'application/x-www-form-urlencoded' },
        body: new URLSearchParams({
          token: input.refreshToken,
          token_type_hint: 'refresh_token',
          client_id: input.clientId,
        }).toString(),
        signal: AbortSignal.timeout(10_000),
      });
      if (response.status === 200) return true;
      if (response.status < 500) return false;
    } catch {
      // Network failure: retried below.
    }
    const delay = delays[attempt];
    if (delay === undefined) break;
    await sleep(delay);
  }
  return false;
}

/**
 * Checks the address the browser came back to: this loopback server's own path, one `state` equal
 * to ours, and exactly one `code` or one `error`. Returns the parameters or null for a request that
 * does not belong to this sign-in (the caller ignores it and keeps waiting).
 */
export function readCallback(
  url: URL,
  state: string,
): {
  readonly code?: string;
  readonly error?: string;
  readonly clientId?: string;
  readonly scope?: string;
} | null {
  const states = url.searchParams.getAll('state');
  const codes = url.searchParams.getAll('code');
  const errors = url.searchParams.getAll('error');
  const clients = url.searchParams.getAll('client_id');
  if (url.pathname !== '/auth/callback' || states.length !== 1 || states[0] !== state) return null;
  if (
    !(
      (codes.length === 1 && codes[0] && errors.length === 0) ||
      (errors.length === 1 && errors[0] && codes.length === 0)
    )
  ) {
    return null;
  }
  if (clients.length > 1 || (clients.length === 1 && !ISSUED_CLIENT_ID.test(clients[0] ?? ''))) {
    return null;
  }
  return {
    ...(codes[0] ? { code: codes[0] } : {}),
    ...(errors[0] ? { error: errors[0] } : {}),
    ...(clients[0] ? { clientId: clients[0] } : {}),
    ...(url.searchParams.get('scope') ? { scope: url.searchParams.get('scope') as string } : {}),
  };
}
