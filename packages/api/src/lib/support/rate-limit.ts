/**
 * What keeps unauthenticated support inference from running unmetered.
 *
 * A signed-out visitor pays nothing and is nobody: `/support/chat` is the one route where that is
 * allowed (ADR 0004 keeps `/alia/chat` and `/v1/chat/completions` authenticated), so it is paced
 * here, twice, by every key the request has: the address and the widget's session id for a
 * visitor, the account for a signed-in person. Each key has a burst window (a minute) and a daily
 * cap. A request is admitted only if every key admits it.
 *
 * Redis when there is one, the process's own memory when there is not or it fails: a public route
 * that fails open is free inference during an outage (`sliding-window-limiter.ts`, `'local'`).
 */
import { createHash } from 'node:crypto';
import { getRedisClient, withRedisTimeout } from '../redis.js';
import { log } from '../logger.js';
import { checkWindowLimit } from '../sliding-window-limiter.js';

export interface SupportRateSubject {
  kind: 'ip' | 'session' | 'user' | 'email' | 'ticket';
  id: string;
}

export interface SupportRateBudget {
  perMinute: number;
  perDay: number;
}

export type SupportAdmission = { allowed: true } | { allowed: false; retryAfterSeconds: number };

const DAY_MS = 24 * 60 * 60 * 1000;
const LOCAL_MAX_KEYS = 10_000;

const localDaily = new Map<string, { count: number; resetAt: number }>();

/** Test seam: forget the process's own counters. */
export function resetSupportRateLimits(): void {
  localDaily.clear();
}

function keyOf(scope: string, subject: SupportRateSubject): string {
  const digest = createHash('sha256').update(subject.id).digest('hex').slice(0, 32);
  return `rl:support:${scope}:${subject.kind}:${digest}`;
}

function nextUtcMidnight(now: number): number {
  return (Math.floor(now / DAY_MS) + 1) * DAY_MS;
}

function countLocally(key: string, now: number): { count: number; resetAt: number } {
  const current = localDaily.get(key);
  if (current && current.resetAt > now) {
    current.count += 1;
    return current;
  }
  if (!current && localDaily.size >= LOCAL_MAX_KEYS) {
    for (const [k, value] of localDaily) if (value.resetAt <= now) localDaily.delete(k);
    if (localDaily.size >= LOCAL_MAX_KEYS) {
      const oldest = localDaily.keys().next();
      if (!oldest.done) localDaily.delete(oldest.value);
    }
  }
  const fresh = { count: 1, resetAt: nextUtcMidnight(now) };
  localDaily.set(key, fresh);
  return fresh;
}

/** Counts one request against the day's cap. Returns the count and when the day ends. */
async function countToday(key: string, now: number): Promise<{ count: number; resetAt: number }> {
  const redis = getRedisClient();
  if (redis) {
    const resetAt = nextUtcMidnight(now);
    const dayKey = `${key}:${new Date(now).toISOString().slice(0, 10)}`;
    try {
      const count = await withRedisTimeout(redis.incr(dayKey));
      if (count === 1) await withRedisTimeout(redis.pexpire(dayKey, resetAt - now + 60_000));
      return { count, resetAt };
    } catch (err) {
      log.rateLimit.error({ err }, 'Redis daily support limit failed; counting in this process');
    }
  }
  return countLocally(key, now);
}

/**
 * Admit one support request for all of its subjects, or say how long until it may try again.
 * `scope` separates budgets that must not share a counter (`chat`, `handoff`).
 */
export async function admitSupportRequest(
  scope: string,
  subjects: readonly SupportRateSubject[],
  budget: SupportRateBudget,
  now = Date.now(),
): Promise<SupportAdmission> {
  for (const subject of subjects) {
    const burst = await checkWindowLimit(keyOf(`${scope}:min`, subject), budget.perMinute, {
      onUnavailable: 'local',
    });
    if (!burst.allowed) return { allowed: false, retryAfterSeconds: burst.resetInSeconds ?? 60 };
  }
  for (const subject of subjects) {
    const today = await countToday(keyOf(`${scope}:day`, subject), now);
    if (today.count > budget.perDay) {
      return {
        allowed: false,
        retryAfterSeconds: Math.max(Math.ceil((today.resetAt - now) / 1000), 1),
      };
    }
  }
  return { allowed: true };
}
