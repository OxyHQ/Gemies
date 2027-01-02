/**
 * A visitor's support session: what a logged-out person gets for passing Cloudflare Turnstile, and
 * the only thing that lets somebody with no Oxy account talk to a support gemie (ADR 0054).
 *
 * - **Verified before the first message.** `POST /support/session` checks the Turnstile token
 *   server-side (`siteverify`) and only then mints a session. There is no bypass and no "off"
 *   switch: without the tenant's site key (`SupportTenant.turnstileSiteKey`) or the server's secret
 *   (`TURNSTILE_SECRET_KEY`, an SSM secret like every other), verification is unavailable and the
 *   visitor is sent to the human inbox instead. Signed-in people never need one.
 * - **Opaque, short-lived, stored server-side.** The token is a fixed prefix and 32 random bytes; only
 *   its hash is kept (Redis with an expiry, or this process's memory when there is no Redis). The
 *   prefix is what keeps it apart from an Oxy token: it is not a JWT, nothing that verifies Oxy
 *   tokens is ever handed it, and the gate that reads it (`middleware/support-principal.ts`) removes
 *   it from the request.
 * - **Names a principal, never a person.** The record carries `principalId`
 *   (`support-visitor:<random>`), which owns this visitor's conversations. It is no Oxy account id
 *   and is never put on `req.user`.
 * - **Bound.** The record names the tenant, the browser origin that verified and the page's session id.
 *   A request from another tenant or origin is refused as if it had no token.
 */
import { createHash, randomBytes, timingSafeEqual } from 'node:crypto';
import { getRedisClient, withRedisTimeout } from '../redis.js';
import { log } from '../logger.js';
import { SUPPORT_PRINCIPAL_PREFIX } from '../../domain/support.js';
import type { SupportTenant } from './tenants.js';

export const SESSION_TTL_SECONDS = 30 * 60;
const SITEVERIFY_URL = 'https://challenges.cloudflare.com/turnstile/v0/siteverify';
const SITEVERIFY_TIMEOUT_MS = 5_000;
const LOCAL_MAX_SESSIONS = 20_000;

/** What a token can only be minted with, and the one shape the gate takes for a visitor's. */
export const SUPPORT_TOKEN_PREFIX = 'support_visitor_';

export interface SupportSessionRequest {
  tenantId: string;
  origin: string;
  sessionId: string;
}

export interface SupportSessionRecord extends SupportSessionRequest {
  /** Owns this visitor's conversations, and nothing else. */
  principalId: string;
}

const local = new Map<string, { record: SupportSessionRecord; expiresAt: number }>();

/** Test seam. */
export function resetSupportSessions(): void {
  local.clear();
}

const hashOf = (token: string): string => createHash('sha256').update(token).digest('hex');
const keyOf = (token: string): string => `support:session:${hashOf(token)}`;

/** Whether this deployment can verify a visitor at all: the tenant's public key and the secret. */
export function verificationConfigured(tenant: SupportTenant): boolean {
  return tenant.turnstileSiteKey !== null && Boolean(process.env.TURNSTILE_SECRET_KEY?.trim());
}

export type TurnstileOutcome = 'passed' | 'failed' | 'unavailable';

export type TurnstileFetch = (url: string, init: RequestInit) => Promise<Response>;

/** Cloudflare's verdict on a widget token, asked for this visitor's address. */
export async function verifyTurnstile(
  token: string,
  remoteIp: string | undefined,
  fetcher: TurnstileFetch = fetch,
): Promise<TurnstileOutcome> {
  const secret = process.env.TURNSTILE_SECRET_KEY?.trim();
  if (!secret) return 'unavailable';
  const body = new URLSearchParams({ secret, response: token });
  if (remoteIp) body.set('remoteip', remoteIp);
  try {
    const response = await fetcher(SITEVERIFY_URL, {
      method: 'POST',
      body,
      signal: AbortSignal.timeout(SITEVERIFY_TIMEOUT_MS),
    });
    if (!response.ok) return 'unavailable';
    const result = (await response.json()) as { success?: unknown };
    return result.success === true ? 'passed' : 'failed';
  } catch (err) {
    log.general.warn({ err }, 'Support could not reach Turnstile');
    return 'unavailable';
  }
}

export async function createSupportSession(request: SupportSessionRequest): Promise<string> {
  const token = `${SUPPORT_TOKEN_PREFIX}${randomBytes(32).toString('base64url')}`;
  const record: SupportSessionRecord = {
    tenantId: request.tenantId,
    origin: request.origin,
    sessionId: request.sessionId,
    principalId: `${SUPPORT_PRINCIPAL_PREFIX}${randomBytes(16).toString('base64url')}`,
  };
  const redis = getRedisClient();
  if (redis) {
    try {
      await withRedisTimeout(
        redis.set(keyOf(token), JSON.stringify(record), 'EX', SESSION_TTL_SECONDS),
      );
      return token;
    } catch (err) {
      log.general.error({ err }, 'Redis support session failed; keeping it in this process');
    }
  }
  const now = Date.now();
  if (local.size >= LOCAL_MAX_SESSIONS) {
    for (const [key, value] of local) if (value.expiresAt <= now) local.delete(key);
    if (local.size >= LOCAL_MAX_SESSIONS) {
      const oldest = local.keys().next();
      if (!oldest.done) local.delete(oldest.value);
    }
  }
  local.set(hashOf(token), { record, expiresAt: now + SESSION_TTL_SECONDS * 1000 });
  return token;
}

const same = (a: string, b: string): boolean => {
  const left = Buffer.from(a);
  const right = Buffer.from(b);
  return left.length === right.length && timingSafeEqual(left, right);
};

/** The live session `token` names for this tenant and browser origin, or `null`. */
export async function readSupportSession(
  token: string,
  expected: { tenantId: string; origin: string },
): Promise<SupportSessionRecord | null> {
  if (!token.startsWith(SUPPORT_TOKEN_PREFIX) || token.length > 200) return null;
  let record: SupportSessionRecord | null = null;
  const redis = getRedisClient();
  if (redis) {
    try {
      const raw = await withRedisTimeout(redis.get(keyOf(token)));
      if (raw) record = JSON.parse(raw) as SupportSessionRecord;
    } catch (err) {
      log.general.error({ err }, 'Redis support session read failed; asking this process');
    }
  }
  if (record === null) {
    const entry = local.get(hashOf(token));
    if (entry && entry.expiresAt > Date.now()) record = entry.record;
  }
  return record !== null &&
    // A record written before sessions named a principal owns nothing.
    record.principalId?.startsWith(SUPPORT_PRINCIPAL_PREFIX) &&
    same(record.tenantId, expected.tenantId) &&
    same(record.origin, expected.origin)
    ? record
    : null;
}
