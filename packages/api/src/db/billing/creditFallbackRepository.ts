/**
 * The platform-funded fallback budget (docs/adr/0048-credits-fallback.md).
 *
 * One row per (scope, subject, UTC day), so "resets daily" is the key changing
 * rather than a job running. Every change is ONE guarded statement, as the
 * balance path is (`userCreditsRepository.ts`): the cap is in the `WHERE` of the
 * conflict update, so two concurrent turns cannot both take the last credits.
 */
import { and, eq, sql } from 'drizzle-orm';
import type { Executor } from '../index';
import { creditFallbackUsage } from '../schema/credit-fallback';
import type { CreditFallbackScope } from '../../domain/credit-fallback';

export interface FallbackBudgetKey {
  readonly scope: CreditFallbackScope;
  readonly subject: string;
  readonly day: string;
}

/**
 * Take `amount` credits of today's budget, or nothing: `false` when it would pass `cap`.
 *
 * The empty RETURNING set is the refusal. An amount over the cap on a row that
 * does not exist yet is refused before the insert, because `ON CONFLICT` never
 * evaluates its `WHERE` for a fresh row.
 */
export async function takeFallbackBudget(
  db: Executor,
  key: FallbackBudgetKey,
  amount: number,
  cap: number,
): Promise<boolean> {
  if (amount > cap) return false;
  const rows = await db
    .insert(creditFallbackUsage)
    .values({ ...key, creditsUsed: amount })
    .onConflictDoUpdate({
      target: [creditFallbackUsage.scope, creditFallbackUsage.subject, creditFallbackUsage.day],
      set: { creditsUsed: sql`${creditFallbackUsage.creditsUsed} + ${amount}` },
      setWhere: sql`${creditFallbackUsage.creditsUsed} + ${amount} <= ${cap}`,
    })
    .returning({ creditsUsed: creditFallbackUsage.creditsUsed });
  return rows.length > 0;
}

/**
 * Move a budget by `delta` credits after a turn: negative gives unused credits back, positive
 * charges what the hold did not cover. Floored at zero, and a charge stops at `cap` — a turn that
 * cost more than it held never pushes the day past the limit it was admitted under.
 */
export async function adjustFallbackBudget(
  db: Executor,
  key: FallbackBudgetKey,
  delta: number,
  cap: number,
): Promise<void> {
  if (delta === 0) return;
  await db
    .update(creditFallbackUsage)
    .set({
      creditsUsed: sql`least(greatest(${creditFallbackUsage.creditsUsed} + ${delta}, 0), ${cap})`,
    })
    .where(
      and(
        eq(creditFallbackUsage.scope, key.scope),
        eq(creditFallbackUsage.subject, key.subject),
        eq(creditFallbackUsage.day, key.day),
      ),
    );
}
