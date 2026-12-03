/**
 * Turns waiting out a usage limit, on Postgres (ADR 0051). The ROW is the job.
 *
 * A resume is AT MOST ONCE, unlike the effect outbox: it runs a turn whose tools may act, so a
 * claim whose worker died is failed rather than run again. Claims are `FOR UPDATE SKIP LOCKED`
 * under an owner-checked lease, so N instances take disjoint rows, and every instant is Postgres's
 * `now()`.
 */

import { and, eq, inArray, sql } from 'drizzle-orm';
import {
  USAGE_LIMIT_RESUME_LEASE_MS,
  USAGE_LIMIT_WAIT_RETENTION_MS,
  type UsageLimitSource,
  type UsageLimitWaitState,
} from '../../domain/usage-limit';
import type { ApiDatabase, Executor } from '../index';
import { usageLimitWaits } from '../schema/usage-limit-waits';

export type UsageLimitWait = typeof usageLimitWaits.$inferSelect;

export interface NewUsageLimitWait {
  oxyUserId: string;
  conversationId: string;
  agentId: string;
  userMessageId: string | null;
  assistantMessageId: string | null;
  source: UsageLimitSource;
  resetAt: Date;
  autoResume: boolean;
}

const retentionAfter = (resetAt: Date) =>
  new Date(resetAt.getTime() + USAGE_LIMIT_WAIT_RETENTION_MS);

/** Record the conversation's wait, replacing any earlier one. The new row takes a new id, so a
 *  worker still holding the earlier one can no longer write it. */
export async function saveUsageLimitWait(
  db: Executor,
  wait: NewUsageLimitWait,
): Promise<UsageLimitWait> {
  const values = {
    ...wait,
    state: 'waiting' as const,
    leaseOwner: null,
    leaseUntil: null,
    expiresAt: retentionAfter(wait.resetAt),
  };
  const [row] = await db
    .insert(usageLimitWaits)
    .values(values)
    .onConflictDoUpdate({
      target: [usageLimitWaits.oxyUserId, usageLimitWaits.conversationId],
      set: { ...values, id: sql`excluded.id`, createdAt: sql`now()`, updatedAt: sql`now()` },
    })
    .returning();
  return row;
}

/** A newer turn in the conversation: the wait is no longer the one to answer. */
export async function supersedeUsageLimitWaits(
  db: Executor,
  oxyUserId: string,
  conversationId: string,
): Promise<void> {
  await db
    .update(usageLimitWaits)
    .set({ state: 'superseded', leaseOwner: null, leaseUntil: null })
    .where(
      and(
        eq(usageLimitWaits.oxyUserId, oxyUserId),
        eq(usageLimitWaits.conversationId, conversationId),
        inArray(usageLimitWaits.state, ['waiting', 'resuming']),
      ),
    );
}

/**
 * Take the oldest wait whose reset has arrived. A reset older than the retention is left alone:
 * answering a day late is not resuming.
 *
 * The candidate is a MATERIALIZED CTE, as in the effect outbox: an `IN (… LIMIT 1 FOR UPDATE
 * SKIP LOCKED)` subquery may be re-run by the planner and claim more than one row.
 */
export async function claimDueUsageLimitWait(
  db: ApiDatabase,
  leaseOwner: string,
  leaseMs: number = USAGE_LIMIT_RESUME_LEASE_MS,
): Promise<UsageLimitWait | undefined> {
  const claimed = await db.execute<{ id: string }>(sql`
    with due as materialized (
      select id from ${usageLimitWaits}
      where state = 'waiting' and auto_resume and reset_at <= now() and expires_at > now()
      order by reset_at asc
      limit 1
      for update skip locked
    )
    update ${usageLimitWaits} as w
    set state = 'resuming',
        lease_owner = ${leaseOwner},
        lease_until = now() + ${leaseMs} * interval '1 millisecond',
        updated_at = now()
    from due
    where w.id = due.id
    returning w.id
  `);
  const id = claimed[0]?.id;
  if (id === undefined) return undefined;
  const [row] = await db.select().from(usageLimitWaits).where(eq(usageLimitWaits.id, id));
  return row;
}

/** Fail the claims whose worker died: the turn may have run, so it is not run again. */
export async function failAbandonedUsageLimitResumes(db: Executor): Promise<UsageLimitWait[]> {
  return db
    .update(usageLimitWaits)
    .set({ state: 'failed', leaseOwner: null, leaseUntil: null })
    .where(and(eq(usageLimitWaits.state, 'resuming'), sql`${usageLimitWaits.leaseUntil} <= now()`))
    .returning();
}

const ownedBy = (id: string, leaseOwner: string) =>
  and(
    eq(usageLimitWaits.id, id),
    eq(usageLimitWaits.leaseOwner, leaseOwner),
    eq(usageLimitWaits.state, 'resuming'),
  );

/** Whether this worker still holds the wait: false once a newer turn superseded it. */
export async function ownsUsageLimitWait(
  db: Executor,
  id: string,
  leaseOwner: string,
): Promise<boolean> {
  const rows = await db
    .select({ id: usageLimitWaits.id })
    .from(usageLimitWaits)
    .where(ownedBy(id, leaseOwner));
  return rows.length === 1;
}

export async function finishUsageLimitWait(
  db: Executor,
  id: string,
  leaseOwner: string,
  state: Extract<UsageLimitWaitState, 'resumed' | 'failed' | 'superseded'>,
): Promise<boolean> {
  const rows = await db
    .update(usageLimitWaits)
    .set({ state, leaseOwner: null, leaseUntil: null })
    .where(ownedBy(id, leaseOwner))
    .returning({ id: usageLimitWaits.id });
  return rows.length === 1;
}

/** Give a claim back to be looked at again at `resetAt`; nothing has run. */
export async function deferUsageLimitWait(
  db: Executor,
  id: string,
  leaseOwner: string,
  resetAt: Date,
): Promise<void> {
  await db
    .update(usageLimitWaits)
    .set({
      state: 'waiting',
      leaseOwner: null,
      leaseUntil: null,
      resetAt,
      expiresAt: retentionAfter(resetAt),
    })
    .where(ownedBy(id, leaseOwner));
}
