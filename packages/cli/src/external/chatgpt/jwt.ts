/**
 * ID-token validation for Sign in with ChatGPT: signature against OpenAI's published JWKS (RS256),
 * issuer, audience (the client id OpenAI issued), expiry and the nonce of this very attempt. Only
 * `node:crypto`: no JWT library.
 */
import { createPublicKey, verify, type webcrypto } from 'node:crypto';

export const ISSUER = 'https://auth.openai.com';
export const JWKS_URL = 'https://auth.openai.com/.well-known/jwks.json';
const JWKS_CACHE_MS = 10 * 60 * 1000;
const FETCH_TIMEOUT_MS = 5000;
const CLOCK_TOLERANCE_S = 5;

export interface Jwk extends webcrypto.JsonWebKey {
  kid?: string;
}
/** `refresh: true` bypasses the cache (an unknown `kid` means the keys rotated). */
export type JwksProvider = (options?: { refresh?: boolean }) => Promise<readonly Jwk[]>;

export type IdTokenFailure =
  | 'malformed'
  | 'algorithm'
  | 'key'
  | 'signature'
  | 'issuer'
  | 'audience'
  | 'expired'
  | 'nonce'
  | 'subject';

export class IdTokenError extends Error {
  constructor(readonly reason: IdTokenFailure) {
    super(`ID token rejected: ${reason}`);
    this.name = 'IdTokenError';
  }
}

export interface IdTokenClaims {
  readonly sub: string;
  readonly email?: string;
}

export interface IdTokenExpectations {
  readonly clientId: string;
  readonly nonce: string;
  /** Epoch ms. */
  readonly now: number;
  readonly jwks: JwksProvider;
  readonly issuer?: string;
}

/** Fetches OpenAI's key set, kept for ten minutes. */
export function createJwksProvider(
  fetchFn: typeof fetch = fetch,
  now: () => number = Date.now,
  url: string = JWKS_URL,
): JwksProvider {
  let cached: { keys: readonly Jwk[]; expiresAt: number } | undefined;
  return async (options) => {
    if (!options?.refresh && cached && cached.expiresAt > now()) return cached.keys;
    const response = await fetchFn(url, { signal: AbortSignal.timeout(FETCH_TIMEOUT_MS) });
    if (!response.ok)
      throw new Error(`OpenAI's signing keys were unavailable (HTTP ${response.status}).`);
    const body = (await response.json()) as { keys?: unknown };
    if (!Array.isArray(body.keys)) throw new Error("OpenAI's signing keys were not readable.");
    cached = { keys: body.keys as Jwk[], expiresAt: now() + JWKS_CACHE_MS };
    return cached.keys;
  };
}

function decodePart(part: string): Record<string, unknown> {
  try {
    const value = JSON.parse(Buffer.from(part, 'base64url').toString('utf8')) as unknown;
    if (typeof value === 'object' && value !== null && !Array.isArray(value)) {
      return value as Record<string, unknown>;
    }
  } catch {
    // Fall through.
  }
  throw new IdTokenError('malformed');
}

async function findKey(kid: string, jwks: JwksProvider): Promise<Jwk> {
  const pick = (keys: readonly Jwk[]) => keys.filter((key) => key.kid === kid && key.kty === 'RSA');
  let matches = pick(await jwks());
  if (matches.length === 0) matches = pick(await jwks({ refresh: true }));
  if (matches.length !== 1) throw new IdTokenError('key');
  return matches[0] as Jwk;
}

/** Returns the claims of a token that is genuine, for this client, this attempt and unexpired. */
export async function validateIdToken(
  token: string,
  expected: IdTokenExpectations,
): Promise<IdTokenClaims> {
  const parts = token.split('.');
  if (parts.length !== 3 || parts.some((part) => part === '')) throw new IdTokenError('malformed');
  const [head, body, signature] = parts as [string, string, string];
  const header = decodePart(head);
  if (header.alg !== 'RS256') throw new IdTokenError('algorithm');
  if (typeof header.kid !== 'string' || header.kid === '') throw new IdTokenError('key');
  const claims = decodePart(body);

  let jwk: Jwk;
  try {
    jwk = await findKey(header.kid, expected.jwks);
  } catch (err) {
    if (err instanceof IdTokenError) throw err;
    throw new IdTokenError('key');
  }
  let valid = false;
  try {
    valid = verify(
      'sha256',
      Buffer.from(`${head}.${body}`),
      createPublicKey({ key: jwk, format: 'jwk' }),
      Buffer.from(signature, 'base64url'),
    );
  } catch {
    valid = false;
  }
  if (!valid) throw new IdTokenError('signature');

  if (claims.iss !== (expected.issuer ?? ISSUER)) throw new IdTokenError('issuer');
  const audience = claims.aud;
  if (
    !(
      audience === expected.clientId ||
      (Array.isArray(audience) && audience.includes(expected.clientId))
    )
  ) {
    throw new IdTokenError('audience');
  }
  if (typeof claims.exp !== 'number' || claims.exp + CLOCK_TOLERANCE_S <= expected.now / 1000) {
    throw new IdTokenError('expired');
  }
  if (claims.nonce !== expected.nonce) throw new IdTokenError('nonce');
  if (typeof claims.sub !== 'string' || claims.sub === '') throw new IdTokenError('subject');
  return {
    sub: claims.sub,
    ...(typeof claims.email === 'string' && claims.email !== '' ? { email: claims.email } : {}),
  };
}
