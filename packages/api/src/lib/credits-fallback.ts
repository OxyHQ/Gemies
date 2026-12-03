/**
 * The platform-funded fallback turn (docs/adr/0048-credits-fallback.md).
 *
 * A person with no credits left keeps chatting on the cheapest power level, with
 * tools paused, inside a small daily budget Gemies pays for. The decision is made
 * ONCE, at admission: this module never retries a failed turn on another model.
 *
 * The budget is kept in credits (USD / 0.001, the unit every turn is priced in)
 * and held per account AND per caller-address hash, so opening accounts does not
 * multiply it. A turn holds a fixed number of credits up front, and settles to
 * what it measurably cost — the system prompt included, which the person is never
 * billed for but the platform pays. It touches no balance of the person's.
 */
import { createHmac } from 'node:crypto';
import { TransactionRollbackError } from 'drizzle-orm';
import type { Request } from 'express';
import { getDb } from '../db';
import { adjustFallbackBudget, takeFallbackBudget } from '../db/billing/creditFallbackRepository';
import { PLATFORM_FALLBACK_FUNDING } from '../domain/credit-funding';
import type { CreditReservation } from './credits-manager';
import { log } from './logger';

/** Everything a fallback turn needs to settle against the budget it was admitted under. */
export interface FallbackHold {
  readonly day: string;
  /** Keyed hash of the caller's address, or null when none could be read. */
  readonly deviceHash: string | null;
  readonly accountCap: number;
  readonly deviceCap: number;
}

export interface CreditsFallbackConfig {
  readonly enabled: boolean;
  /** Credits per account per UTC day: 50 is $0.05. */
  readonly accountDailyCredits: number;
  /** Credits per caller-address hash per UTC day, shared by every account behind it. */
  readonly deviceDailyCredits: number;
  /** What one turn holds before it is measured. */
  readonly turnHoldCredits: number;
  readonly maxOutputTokens: number;
  /** Most recent messages a fallback turn reads. */
  readonly historyMessages: number;
}

function positiveInt(raw: string | undefined, fallback: number): number {
  const parsed = Number(raw);
  return Number.isInteger(parsed) && parsed > 0 ? parsed : fallback;
}

/** Read per call so the kill switch and the budget move without a redeploy of code. */
export function creditsFallbackConfig(env: NodeJS.ProcessEnv = process.env): CreditsFallbackConfig {
  const accountDailyCredits = positiveInt(env.CREDITS_FALLBACK_DAILY_CREDITS, 50);
  return {
    enabled: env.CREDITS_FALLBACK_ENABLED !== 'false',
    accountDailyCredits,
    deviceDailyCredits: positiveInt(
      env.CREDITS_FALLBACK_DEVICE_DAILY_CREDITS,
      accountDailyCredits * 3,
    ),
    turnHoldCredits: positiveInt(env.CREDITS_FALLBACK_TURN_HOLD_CREDITS, 5),
    maxOutputTokens: positiveInt(env.CREDITS_FALLBACK_MAX_OUTPUT_TOKENS, 2048),
    historyMessages: positiveInt(env.CREDITS_FALLBACK_HISTORY_MESSAGES, 12),
  };
}

/**
 * What a client is told about a fallback turn, as `alia_usage.fallback` and the `alia.credits_fallback`
 * event: why it is on a lighter model, and that its tools are paused.
 */
export const CREDITS_FALLBACK_SIGNAL = Object.freeze({
  reason: 'credits',
  tools: 'paused',
} as const);

/** The `alia_usage` field for a turn, present only when the turn ran on the fallback. */
export function fallbackUsageField(
  reservation: CreditReservation | null,
): { fallback: typeof CREDITS_FALLBACK_SIGNAL } | Record<string, never> {
  return reservation?.fallback === undefined ? {} : { fallback: CREDITS_FALLBACK_SIGNAL };
}

const DEVICE_HASH_LABEL = 'gemies-credits-fallback-device:v1';

/**
 * The caller's address as a keyed hash: enough to share a cap across accounts,
 * not enough to recover the address, and unlinkable across days by the day in it.
 */
export function deviceHashOf(req: Pick<Request, 'ip'>, day: string): string | null {
  if (!req.ip) return null;
  return createHmac('sha256', `${process.env.TOKEN_ENCRYPTION_KEY ?? ''}${DEVICE_HASH_LABEL}`)
    .update(`${day}\n${req.ip}`)
    .digest('base64url');
}

export function fallbackDay(now: Date = new Date()): string {
  return now.toISOString().slice(0, 10);
}

const accountKey = (hold: FallbackHold, userId: string) =>
  ({ scope: 'account', subject: userId, day: hold.day }) as const;
const deviceKey = (hold: FallbackHold, deviceHash: string) =>
  ({ scope: 'device', subject: deviceHash, day: hold.day }) as const;

/**
 * Hold a turn's credits from both budgets, or from neither. `null` when either is spent — the
 * caller then answers the ordinary out-of-credits refusal.
 */
export async function reserveFallbackCredits(
  userId: string,
  deviceHash: string | null,
  config: CreditsFallbackConfig,
  now: Date = new Date(),
): Promise<CreditReservation | null> {
  const hold: FallbackHold = {
    day: fallbackDay(now),
    deviceHash,
    accountCap: config.accountDailyCredits,
    deviceCap: config.deviceDailyCredits,
  };
  const amount = config.turnHoldCredits;
  const taken = await getDb()
    .transaction(async (tx) => {
      if (!(await takeFallbackBudget(tx, accountKey(hold, userId), amount, hold.accountCap)))
        return false;
      if (
        deviceHash !== null &&
        !(await takeFallbackBudget(tx, deviceKey(hold, deviceHash), amount, hold.deviceCap))
      ) {
        tx.rollback();
      }
      return true;
    })
    .catch((error: unknown) => {
      if (error instanceof TransactionRollbackError) return false;
      throw error;
    });
  if (!taken) {
    log.credits.info({ userId }, 'Fallback budget spent');
    return null;
  }
  return {
    userId,
    creditsReserved: amount,
    initialFreeCredits: 0,
    initialPaidCredits: 0,
    grantKind: PLATFORM_FALLBACK_FUNDING,
    fallback: hold,
  };
}

async function adjust(reservation: CreditReservation, delta: number): Promise<void> {
  const hold = reservation.fallback;
  if (hold === undefined) throw new Error('Not a fallback reservation');
  await getDb().transaction(async (tx) => {
    await adjustFallbackBudget(tx, accountKey(hold, reservation.userId), delta, hold.accountCap);
    if (hold.deviceHash !== null)
      await adjustFallbackBudget(tx, deviceKey(hold, hold.deviceHash), delta, hold.deviceCap);
  });
}

/**
 * Settle a fallback turn to its measured cost: unused credits go back to the budget, a turn that
 * cost more than it held takes the difference up to the cap. The person is charged nothing.
 */
export async function settleFallbackCredits(
  reservation: CreditReservation,
  actualCredits: number,
): Promise<void> {
  await adjust(reservation, actualCredits - reservation.creditsReserved);
  log.credits.info(
    { userId: reservation.userId, credits: actualCredits, grantKind: PLATFORM_FALLBACK_FUNDING },
    'Platform-funded fallback turn settled',
  );
}

/** Give a whole hold back: the turn never produced an answer. */
export async function refundFallbackCredits(reservation: CreditReservation): Promise<void> {
  await adjust(reservation, -reservation.creditsReserved);
}

/**
 * The history a fallback turn reads: its system message and the last few messages, starting on a
 * person's message so no tool result is left without the call that made it.
 */
export function boundFallbackHistory<M extends { role: string }>(
  messages: readonly M[],
  limit: number,
): M[] {
  const [first, ...rest] = messages;
  const system = first?.role === 'system' ? [first] : [];
  const turns = first?.role === 'system' ? rest : [...messages];
  const recent = turns.slice(-limit);
  const start = recent.findIndex((message) => message.role === 'user');
  return [...system, ...(start === -1 ? recent : recent.slice(start))];
}
