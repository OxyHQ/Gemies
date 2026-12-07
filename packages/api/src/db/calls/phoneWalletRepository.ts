/**
 * A gemie's phone credit (docs/calls-api.md, "Paying for a gemie's phone"): lots, holds, the
 * monthly period and the ledger, in one place so every rule about money has one reader.
 *
 * ## Every write is under the gemie's lock
 *
 * Each operation runs in one transaction that first takes `gemie_phone_accounts`' row for the gemie
 * `FOR UPDATE`. That row is the mutex of the gemie's whole phone ledger: two calls, a top-up, the
 * renewal job and a settlement all queue behind each other, so there is no read-then-write window to
 * race through. A hold moves credits out of `remaining` at once, so nothing else can spend them; a
 * settlement happens once, because the hold's status moves `held -> settled` under the same lock and
 * the ledger row it writes is keyed by the hold (`dedup_key`), so a replayed webhook, a sweep and the
 * voice session finishing at the same moment settle it exactly once.
 *
 * The balance cannot go below zero: a lot's `remaining` is CHECKed between 0 and its credits, and a
 * charge the lots cannot cover is recorded as uncollected, never taken from nowhere.
 */

import { and, asc, eq, sql } from 'drizzle-orm';
import {
  periodOf,
  splitSeconds,
  takeFifo,
  takeFifoSeconds,
  type LotSlice,
  type RatedLot,
} from '../../domain/phone-billing.js';
import type { Executor } from '../index.js';
import {
  gemiePhoneAccounts,
  gemiePhoneHoldLots,
  gemiePhoneHolds,
  gemiePhoneLedger,
  gemiePhoneLots,
  gemiePhonePeriods,
} from '../schema/calls.js';

export type LotRow = typeof gemiePhoneLots.$inferSelect;
export type HoldRow = typeof gemiePhoneHolds.$inferSelect;
export type LedgerRow = typeof gemiePhoneLedger.$inferSelect;

/** The ledger's words for what the owner sees: the gemie's phone, never a number bought. */
export const LEDGER_TEXT = {
  top_up: 'Gemie phone credit',
  usage: 'Gemie phone usage',
  line_fee: 'Gemie phone line (monthly)',
  allowance: 'Gemie phone usage (included)',
} as const;

/** Run `work` under the gemie's lock, creating its account row first. */
async function withAccount<T>(
  db: Executor & { transaction: <R>(fn: (tx: Executor) => Promise<R>) => Promise<R> },
  agentId: string,
  ownerOxyUserId: string,
  work: (tx: Executor) => Promise<T>,
): Promise<T> {
  return db.transaction(async (tx) => {
    // The plan's allowance is the owner's, shared by all their gemies: one lock per owner, taken
    // before the gemie's own row, always in that order.
    await tx.execute(
      sql`select pg_advisory_xact_lock(hashtextextended(${`gemies:phone:${ownerOxyUserId}`}, 0))`,
    );
    await tx.insert(gemiePhoneAccounts).values({ agentId, ownerOxyUserId }).onConflictDoNothing();
    await tx.execute(
      sql`select 1 from ${gemiePhoneAccounts} where ${gemiePhoneAccounts.agentId} = ${agentId} for update`,
    );
    return work(tx);
  });
}

type Db = Parameters<typeof withAccount>[0];

async function periodRow(tx: Executor, agentId: string, periodStart: Date) {
  await tx.insert(gemiePhonePeriods).values({ agentId, periodStart }).onConflictDoNothing();
  const [row] = await tx
    .select()
    .from(gemiePhonePeriods)
    .where(
      and(eq(gemiePhonePeriods.agentId, agentId), eq(gemiePhonePeriods.periodStart, periodStart)),
    );
  if (!row) throw new Error('A phone period was not written');
  return row;
}

/** What an owner's gemies together have used of the plan's allowance in a period. */
async function ownerAllowanceUsed(
  tx: Executor,
  agentId: string,
  periodStart: Date,
): Promise<number> {
  const [row] = await tx
    .select({
      used: sql<number>`coalesce(sum(${gemiePhonePeriods.allowanceSecondsUsed}), 0)`.mapWith(
        Number,
      ),
    })
    .from(gemiePhonePeriods)
    .innerJoin(gemiePhoneAccounts, eq(gemiePhoneAccounts.agentId, gemiePhonePeriods.agentId))
    .where(
      and(
        eq(gemiePhonePeriods.periodStart, periodStart),
        sql`${gemiePhoneAccounts.ownerOxyUserId} = (select owner_oxy_user_id from gemie_phone_accounts where agent_id = ${agentId})`,
      ),
    );
  return row?.used ?? 0;
}

const lotsInOrder = (tx: Executor, agentId: string) =>
  tx
    .select()
    .from(gemiePhoneLots)
    .where(and(eq(gemiePhoneLots.agentId, agentId), sql`${gemiePhoneLots.remaining} > 0`))
    .orderBy(asc(gemiePhoneLots.purchasedAt), asc(gemiePhoneLots.id));

const sliceOf = (lot: LotRow): LotSlice => ({
  id: lot.id,
  remaining: lot.remaining,
  microsPerCredit: lot.microsPerCredit,
});

/**
 * The price of a minute of this call that THIS lot was bought at: what its snapshot of the rates
 * says for the call's rate key, or the current price when the snapshot has none (a route added
 * after the lot was bought).
 */
function ratePerMinuteOf(lot: LotRow, rateKey: string, current: number): number {
  const snapshot = lot.ratesSnapshot as Record<string, unknown> | null;
  const value = snapshot && Object.hasOwn(snapshot, rateKey) ? Number(snapshot[rateKey]) : NaN;
  return Number.isFinite(value) && value > 0 ? value : current;
}

const ratedOf = (
  lot: LotRow,
  rateKey: string,
  current: number,
  remaining = lot.remaining,
): RatedLot => ({
  id: lot.id,
  remaining,
  microsPerCredit: lot.microsPerCredit,
  ratePerMinuteEurMicros: ratePerMinuteOf(lot, rateKey, current),
});

/** Take `credits` out of a lot's free credits. Throws if it has fewer: that cannot happen under the lock. */
async function takeFromLot(tx: Executor, lotId: string, credits: number): Promise<void> {
  const rows = await tx
    .update(gemiePhoneLots)
    .set({ remaining: sql`${gemiePhoneLots.remaining} - ${credits}` })
    .where(and(eq(gemiePhoneLots.id, lotId), sql`${gemiePhoneLots.remaining} >= ${credits}`))
    .returning({ id: gemiePhoneLots.id });
  if (rows.length === 0) throw new Error(`Lot ${lotId} has no ${credits} credits to take`);
}

async function giveToLot(tx: Executor, lotId: string, credits: number): Promise<void> {
  if (credits <= 0) return;
  await tx
    .update(gemiePhoneLots)
    .set({ remaining: sql`${gemiePhoneLots.remaining} + ${credits}` })
    .where(eq(gemiePhoneLots.id, lotId));
}

/* ----------------------------------- top-up ----------------------------------- */

export interface NewLot {
  readonly agentId: string;
  readonly ownerOxyUserId: string;
  readonly orderId: string;
  readonly credits: number;
  readonly amountMinorUnits: number;
  readonly currency: string;
  readonly microsPerCredit: number;
  readonly ratesSnapshot: unknown;
  readonly purchasedAt: Date;
}

/** A paid order becomes a lot, once: a second call for the same order adds nothing. */
export async function addLot(db: Db, lot: NewLot): Promise<boolean> {
  return withAccount(db, lot.agentId, lot.ownerOxyUserId, async (tx) => {
    const inserted = await tx
      .insert(gemiePhoneLots)
      .values({
        agentId: lot.agentId,
        ownerOxyUserId: lot.ownerOxyUserId,
        orderId: lot.orderId,
        credits: lot.credits,
        remaining: lot.credits,
        microsPerCredit: lot.microsPerCredit,
        amountMinorUnits: lot.amountMinorUnits,
        currency: lot.currency,
        ratesSnapshot: lot.ratesSnapshot as Record<string, unknown>,
        purchasedAt: lot.purchasedAt,
      })
      .onConflictDoNothing()
      .returning();
    const [row] = inserted;
    if (!row) return false;
    await tx.insert(gemiePhoneLedger).values({
      agentId: lot.agentId,
      ownerOxyUserId: lot.ownerOxyUserId,
      kind: 'top_up',
      credits: lot.credits,
      lotId: row.id,
      eurMicros: lot.amountMinorUnits * 10_000,
      description: LEDGER_TEXT.top_up,
      dedupKey: `topup:${lot.orderId}`,
    });
    return true;
  });
}

/* ------------------------------------ holds ------------------------------------ */

export type HoldOutcome =
  | { readonly ok: true; readonly holdId: string; readonly creditsHeld: number }
  | { readonly ok: false; readonly reason: 'insufficient' | 'cap' };

interface HoldRequest {
  readonly seconds: number;
  /** What the call's price is called in a lot's snapshot of the rates (`rateKeyOf`). */
  readonly rateKey: string;
  /** The price now: used for a lot whose snapshot has none for this route. */
  readonly retailEurMicrosPerMinute: number;
  /** What the plan includes per month, in seconds. 0 when it includes none. */
  readonly allowanceSecondsPerPeriod: number;
}

/** Work out what `seconds` more of a hold takes, and take it. Shared by the first hold and its extensions. */
async function reserve(
  tx: Executor,
  agentId: string,
  periodStart: Date,
  request: HoldRequest,
): Promise<
  | {
      ok: true;
      allowanceSeconds: number;
      credits: number;
      takes: Array<{ lotId: string; credits: number }>;
    }
  | { ok: false; reason: 'insufficient' | 'cap' }
> {
  const period = await periodRow(tx, agentId, periodStart);
  const allowanceLeft = Math.max(
    0,
    request.allowanceSecondsPerPeriod - (await ownerAllowanceUsed(tx, agentId, periodStart)),
  );
  const { fromAllowance, fromBalance } = splitSeconds({
    seconds: request.seconds,
    allowanceSecondsLeft: allowanceLeft,
  });
  const lots = await lotsInOrder(tx, agentId);
  const { takes, shortfallSeconds } = takeFifoSeconds(
    lots.map((lot) => ratedOf(lot, request.rateKey, request.retailEurMicrosPerMinute)),
    fromBalance,
  );
  if (shortfallSeconds > 0) return { ok: false, reason: 'insufficient' };
  const credits = takes.reduce((sum, take) => sum + take.credits, 0);
  const [account] = await tx
    .select({ cap: gemiePhoneAccounts.spendCapCredits })
    .from(gemiePhoneAccounts)
    .where(eq(gemiePhoneAccounts.agentId, agentId));
  if (account?.cap != null && period.creditsSpent + credits > account.cap)
    return { ok: false, reason: 'cap' };
  for (const take of takes) await takeFromLot(tx, take.lotId, take.credits);
  await tx
    .update(gemiePhonePeriods)
    .set({
      allowanceSecondsUsed: sql`${gemiePhonePeriods.allowanceSecondsUsed} + ${fromAllowance}`,
      creditsSpent: sql`${gemiePhonePeriods.creditsSpent} + ${credits}`,
    })
    .where(
      and(eq(gemiePhonePeriods.agentId, agentId), eq(gemiePhonePeriods.periodStart, periodStart)),
    );
  return { ok: true, allowanceSeconds: fromAllowance, credits, takes };
}

async function addToHold(
  tx: Executor,
  holdId: string,
  taken: {
    allowanceSeconds: number;
    credits: number;
    takes: Array<{ lotId: string; credits: number }>;
  },
): Promise<void> {
  for (const take of taken.takes)
    await tx
      .insert(gemiePhoneHoldLots)
      .values({ holdId, lotId: take.lotId, credits: take.credits })
      .onConflictDoUpdate({
        target: [gemiePhoneHoldLots.holdId, gemiePhoneHoldLots.lotId],
        set: { credits: sql`${gemiePhoneHoldLots.credits} + ${take.credits}` },
      });
  await tx
    .update(gemiePhoneHolds)
    .set({
      allowanceSeconds: sql`${gemiePhoneHolds.allowanceSeconds} + ${taken.allowanceSeconds}`,
      creditsHeld: sql`${gemiePhoneHolds.creditsHeld} + ${taken.credits}`,
    })
    .where(eq(gemiePhoneHolds.id, holdId));
}

/** Set money aside for a call. One hold per call: asking again answers the one there is. */
export async function createHold(
  db: Db,
  input: HoldRequest & {
    readonly agentId: string;
    readonly ownerOxyUserId: string;
    readonly callId: string;
    readonly now: Date;
  },
): Promise<HoldOutcome> {
  return withAccount(db, input.agentId, input.ownerOxyUserId, async (tx) => {
    const [existing] = await tx
      .select()
      .from(gemiePhoneHolds)
      .where(eq(gemiePhoneHolds.callId, input.callId));
    if (existing?.status === 'held')
      return { ok: true as const, holdId: existing.id, creditsHeld: existing.creditsHeld };
    // A released hold belongs to an approval that did not go through; the proposal may be approved
    // again, so a new hold takes its place. A settled one is a call that happened: never again.
    if (existing?.status === 'settled')
      return { ok: false as const, reason: 'insufficient' as const };
    if (existing) await tx.delete(gemiePhoneHolds).where(eq(gemiePhoneHolds.id, existing.id));
    const periodStart = periodOf(input.now).start;
    const taken = await reserve(tx, input.agentId, periodStart, input);
    if (!taken.ok) return taken;
    const holdId = `hold_${input.callId}`;
    await tx.insert(gemiePhoneHolds).values({
      id: holdId,
      agentId: input.agentId,
      callId: input.callId,
      status: 'held',
      periodStart,
    });
    await addToHold(tx, holdId, taken);
    return { ok: true as const, holdId, creditsHeld: taken.credits };
  });
}

/** Make a hold cover `seconds` more, for a call that runs long. */
export async function extendHold(
  db: Db,
  input: HoldRequest & {
    readonly holdId: string;
    readonly agentId: string;
    readonly ownerOxyUserId: string;
  },
): Promise<HoldOutcome> {
  return withAccount(db, input.agentId, input.ownerOxyUserId, async (tx) => {
    const [hold] = await tx
      .select()
      .from(gemiePhoneHolds)
      .where(eq(gemiePhoneHolds.id, input.holdId));
    if (!hold || hold.status !== 'held')
      return { ok: false as const, reason: 'insufficient' as const };
    const taken = await reserve(tx, input.agentId, hold.periodStart, input);
    if (!taken.ok) return taken;
    await addToHold(tx, input.holdId, taken);
    return {
      ok: true as const,
      holdId: input.holdId,
      creditsHeld: hold.creditsHeld + taken.credits,
    };
  });
}

export interface Settlement {
  readonly settled: boolean;
  readonly creditsCharged: number;
  readonly allowanceSecondsUsed: number;
  readonly balanceSeconds: number;
  readonly chargedEurMicros: number;
  /** What no lot could cover: only a call that outran its hold can leave any. */
  readonly uncollectedEurMicros: number;
}

const NOTHING: Settlement = {
  settled: false,
  creditsCharged: 0,
  allowanceSecondsUsed: 0,
  balanceSeconds: 0,
  chargedEurMicros: 0,
  uncollectedEurMicros: 0,
};

/**
 * End a hold: charge `seconds` (0 releases it), at the rate, from the allowance first and then
 * from the held lots oldest first; give back what was not used. A hold that is not `held` any more
 * answers `settled: false` and changes nothing.
 */
export async function settleHold(
  db: Db,
  input: {
    readonly holdId: string;
    readonly seconds: number;
    readonly rateKey: string;
    readonly retailEurMicrosPerMinute: number;
    readonly allowanceSecondsPerPeriod: number;
    readonly final: 'settled' | 'released';
    readonly description?: string;
  },
): Promise<Settlement> {
  const [peek] = await db
    .select()
    .from(gemiePhoneHolds)
    .where(eq(gemiePhoneHolds.id, input.holdId));
  if (!peek) return NOTHING;
  const [account] = await db
    .select({ owner: gemiePhoneAccounts.ownerOxyUserId })
    .from(gemiePhoneAccounts)
    .where(eq(gemiePhoneAccounts.agentId, peek.agentId));
  if (!account) return NOTHING;
  return withAccount(db, peek.agentId, account.owner, async (tx) => {
    const [hold] = await tx
      .select()
      .from(gemiePhoneHolds)
      .where(eq(gemiePhoneHolds.id, input.holdId));
    if (!hold || hold.status !== 'held') return NOTHING;
    const period = await periodRow(tx, hold.agentId, hold.periodStart);
    const seconds = input.final === 'released' ? 0 : Math.max(0, Math.round(input.seconds));

    // The allowance first: what was set aside, then whatever of the period is left.
    let allowanceUsed = Math.min(seconds, hold.allowanceSeconds);
    let rest = seconds - allowanceUsed;
    void period;
    const periodLeft = Math.max(
      0,
      input.allowanceSecondsPerPeriod -
        (await ownerAllowanceUsed(tx, hold.agentId, hold.periodStart)),
    );
    const extra = Math.min(rest, periodLeft);
    allowanceUsed += extra;
    rest -= extra;
    const held = await tx
      .select({
        lot: gemiePhoneLots,
        credits: gemiePhoneHoldLots.credits,
      })
      .from(gemiePhoneHoldLots)
      .innerJoin(gemiePhoneLots, eq(gemiePhoneLots.id, gemiePhoneHoldLots.lotId))
      .where(eq(gemiePhoneHoldLots.holdId, hold.id))
      .orderBy(asc(gemiePhoneLots.purchasedAt), asc(gemiePhoneLots.id));
    // Oldest lot first, each at the rate it was bought at; what was held and not used goes back.
    const fromHold = takeFifoSeconds(
      held.map(({ lot, credits }) =>
        ratedOf(lot, input.rateKey, input.retailEurMicrosPerMinute, credits),
      ),
      rest,
    );
    const consumed = new Map(fromHold.takes.map((take) => [take.lotId, take.credits]));
    let creditsCharged = fromHold.takes.reduce((sum, take) => sum + take.credits, 0);
    let eur = fromHold.takes.reduce((sum, take) => sum + take.eurMicros, 0);
    for (const { lot, credits } of held)
      await giveToLot(tx, lot.id, credits - (consumed.get(lot.id) ?? 0));

    // A call that outran its hold: take the rest from the lots, if they have it.
    let uncollectedSeconds = fromHold.shortfallSeconds;
    if (uncollectedSeconds > 0) {
      const lots = await lotsInOrder(tx, hold.agentId);
      const more = takeFifoSeconds(
        lots.map((lot) => ratedOf(lot, input.rateKey, input.retailEurMicrosPerMinute)),
        uncollectedSeconds,
      );
      for (const take of more.takes) await takeFromLot(tx, take.lotId, take.credits);
      creditsCharged += more.takes.reduce((sum, take) => sum + take.credits, 0);
      eur += more.takes.reduce((sum, take) => sum + take.eurMicros, 0);
      uncollectedSeconds = more.shortfallSeconds;
    }
    const uncollected = Math.ceil((input.retailEurMicrosPerMinute * uncollectedSeconds) / 60);

    await tx
      .update(gemiePhonePeriods)
      .set({
        allowanceSecondsUsed: sql`${gemiePhonePeriods.allowanceSecondsUsed} + ${allowanceUsed - hold.allowanceSeconds}`,
        creditsSpent: sql`${gemiePhonePeriods.creditsSpent} + ${creditsCharged - hold.creditsHeld}`,
      })
      .where(
        and(
          eq(gemiePhonePeriods.agentId, hold.agentId),
          eq(gemiePhonePeriods.periodStart, hold.periodStart),
        ),
      );
    await tx
      .update(gemiePhoneHolds)
      .set({ status: input.final, settledAt: sql`now()` })
      .where(eq(gemiePhoneHolds.id, hold.id));
    if (input.final === 'settled') {
      if (creditsCharged > 0 || rest > 0)
        await tx.insert(gemiePhoneLedger).values({
          agentId: hold.agentId,
          ownerOxyUserId: account.owner,
          kind: 'usage',
          credits: -creditsCharged,
          callId: hold.callId,
          seconds: rest,
          eurMicros: eur,
          description: input.description ?? LEDGER_TEXT.usage,
          dedupKey: `settle:${hold.id}`,
        });
      if (allowanceUsed > 0)
        await tx.insert(gemiePhoneLedger).values({
          agentId: hold.agentId,
          ownerOxyUserId: account.owner,
          kind: 'allowance',
          credits: 0,
          callId: hold.callId,
          seconds: allowanceUsed,
          description: LEDGER_TEXT.allowance,
          dedupKey: `allowance:${hold.id}`,
        });
    }
    return {
      settled: true,
      creditsCharged,
      allowanceSecondsUsed: allowanceUsed,
      balanceSeconds: rest,
      chargedEurMicros: eur,
      uncollectedEurMicros: uncollected,
    };
  });
}

/* ---------------------------------- line fee ---------------------------------- */

/**
 * Take a month of a gemie's line from its credit, oldest lot first. `false`, and nothing taken,
 * when the lots cannot cover it. Once per `dedupKey`: a retried charge adds nothing.
 */
export async function chargeLineFee(
  db: Db,
  input: {
    readonly agentId: string;
    readonly ownerOxyUserId: string;
    readonly eurMicros: number;
    readonly dedupKey: string;
  },
): Promise<'charged' | 'already' | 'insufficient'> {
  return withAccount(db, input.agentId, input.ownerOxyUserId, async (tx) => {
    const [done] = await tx
      .select({ id: gemiePhoneLedger.id })
      .from(gemiePhoneLedger)
      .where(eq(gemiePhoneLedger.dedupKey, input.dedupKey));
    if (done) return 'already' as const;
    const lots = await lotsInOrder(tx, input.agentId);
    const { takes, shortfallEurMicros } = takeFifo(lots.map(sliceOf), input.eurMicros);
    if (shortfallEurMicros > 0) return 'insufficient' as const;
    for (const take of takes) await takeFromLot(tx, take.lotId, take.credits);
    await tx.insert(gemiePhoneLedger).values({
      agentId: input.agentId,
      ownerOxyUserId: input.ownerOxyUserId,
      kind: 'line_fee',
      credits: -takes.reduce((sum, take) => sum + take.credits, 0),
      eurMicros: input.eurMicros,
      description: LEDGER_TEXT.line_fee,
      dedupKey: input.dedupKey,
    });
    return 'charged' as const;
  });
}

/* ------------------------------------ reads ------------------------------------ */

export interface PhoneBalance {
  /** Credits free to spend. */
  readonly credits: number;
  /** Credits set aside by calls in progress. */
  readonly held: number;
  readonly spendCapCredits: number | null;
  readonly period: { readonly start: Date; readonly end: Date };
  readonly allowanceSecondsUsed: number;
  readonly creditsSpent: number;
}

export async function readBalance(db: Executor, agentId: string, now: Date): Promise<PhoneBalance> {
  const period = periodOf(now);
  const [lots] = await db
    .select({ credits: sql<number>`coalesce(sum(${gemiePhoneLots.remaining}), 0)`.mapWith(Number) })
    .from(gemiePhoneLots)
    .where(eq(gemiePhoneLots.agentId, agentId));
  const [held] = await db
    .select({
      credits: sql<number>`coalesce(sum(${gemiePhoneHolds.creditsHeld}), 0)`.mapWith(Number),
    })
    .from(gemiePhoneHolds)
    .where(and(eq(gemiePhoneHolds.agentId, agentId), eq(gemiePhoneHolds.status, 'held')));
  const [account] = await db
    .select({ cap: gemiePhoneAccounts.spendCapCredits })
    .from(gemiePhoneAccounts)
    .where(eq(gemiePhoneAccounts.agentId, agentId));
  const [used] = await db
    .select()
    .from(gemiePhonePeriods)
    .where(
      and(eq(gemiePhonePeriods.agentId, agentId), eq(gemiePhonePeriods.periodStart, period.start)),
    );
  return {
    credits: lots?.credits ?? 0,
    held: held?.credits ?? 0,
    spendCapCredits: account?.cap ?? null,
    period,
    allowanceSecondsUsed: used?.allowanceSecondsUsed ?? 0,
    creditsSpent: used?.creditsSpent ?? 0,
  };
}

export async function setSpendCap(
  db: Db,
  input: { agentId: string; ownerOxyUserId: string; capCredits: number | null },
): Promise<void> {
  await withAccount(db, input.agentId, input.ownerOxyUserId, async (tx) => {
    await tx
      .update(gemiePhoneAccounts)
      .set({ spendCapCredits: input.capCredits, updatedAt: sql`now()` })
      .where(eq(gemiePhoneAccounts.agentId, input.agentId));
  });
}

export async function listLedger(db: Executor, agentId: string, limit = 50): Promise<LedgerRow[]> {
  return db
    .select()
    .from(gemiePhoneLedger)
    .where(eq(gemiePhoneLedger.agentId, agentId))
    .orderBy(sql`${gemiePhoneLedger.createdAt} desc`)
    .limit(limit);
}

export async function findHold(db: Executor, holdId: string): Promise<HoldRow | null> {
  const [row] = await db.select().from(gemiePhoneHolds).where(eq(gemiePhoneHolds.id, holdId));
  return row ?? null;
}

/** Holds still `held` this long after they began: a call that ended without anything settling them. */
export async function listStaleHolds(db: Executor, olderThanMs: number): Promise<HoldRow[]> {
  return db
    .select()
    .from(gemiePhoneHolds)
    .where(
      and(
        eq(gemiePhoneHolds.status, 'held'),
        sql`${gemiePhoneHolds.createdAt} < now() - (${olderThanMs} * interval '1 millisecond')`,
      ),
    )
    .limit(50);
}
