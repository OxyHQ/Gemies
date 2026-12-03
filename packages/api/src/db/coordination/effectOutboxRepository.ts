/**
 * The effect outbox, on Postgres (ADR 0049). The ROW is the job.
 *
 * ## Enqueue is part of the caller's transaction, and refuses to be anything else
 *
 * {@link enqueueEffect} takes an executor and throws unless it is a transaction handle, discriminated
 * on `rollback` exactly as `moderation/outboxRepository.ts` does. An effect written on the root
 * connection commits on its own: the state change can still roll back and leave an effect for
 * something that never happened, or the effect can commit and the state change fail. Both are the
 * problem this table exists to remove, and both type-check.
 *
 * ## Claiming
 *
 * One statement selects due rows `FOR UPDATE SKIP LOCKED` and marks them `processing` under a
 * lease, so N API instances take disjoint rows and never wait on each other. A lapsed lease makes a
 * `processing` row due again with no sweeper, which is how a task that died mid-effect is recovered.
 * Delivery is therefore AT LEAST ONCE: every handler must be idempotent against its own effect id.
 *
 * ## The clock is the SERVER's
 *
 * Every instant is Postgres's `now()`. Several tasks share the queue and their clocks disagree;
 * comparing a lease against a JavaScript `Date` would let two of them both believe it had lapsed.
 */

import { randomUUID } from 'node:crypto';
import { and, eq, gt, sql } from 'drizzle-orm';
import type { ApiDatabase, Executor } from '../index';
import { effectOutbox } from '../schema/effect-outbox';
import {
  EFFECT_DEAD_LETTER_RETENTION_MS,
  EFFECT_DONE_RETENTION_MS,
  EFFECT_LEASE_MS,
  EFFECT_MAX_ATTEMPTS,
  EFFECT_PENDING_RETENTION_MS,
  type EffectKind,
  type EffectPayloads,
} from '../../domain/effect-outbox';

/** A claimed effect, as the worker and its handlers read it. */
export interface ClaimedEffect {
  id: string;
  kind: EffectKind;
  dedupeKey: string;
  payload: unknown;
  attempts: number;
  maxAttempts: number;
  createdAt: Date;
}

export class EffectOutboxTransactionError extends Error {
  constructor(dedupeKey: string) {
    super(
      `Refusing to enqueue effect '${dedupeKey}' outside a transaction: the state change and the ` +
        'effect must commit together, or one of them happens without the other.',
    );
    this.name = 'EffectOutboxTransactionError';
  }
}

function requireTransaction(executor: Executor, dedupeKey: string): Executor {
  const rollback: unknown = (executor as { rollback?: unknown }).rollback;
  if (typeof rollback !== 'function') throw new EffectOutboxTransactionError(dedupeKey);
  return executor;
}

const millisecondsFromNow = (ms: number) => sql`now() + ${ms} * interval '1 millisecond'`;

/**
 * Write an effect with the caller's transaction.
 *
 * `ON CONFLICT DO NOTHING` on the dedupe key: the same state change committing twice (a retried
 * request, a replayed turn) queues the effect once, and a repeat writes no tuple version while a
 * worker may hold a lease on the row.
 *
 * @returns whether this call created the row.
 */
export async function enqueueEffect<K extends EffectKind>(
  executor: Executor,
  input: { kind: K; dedupeKey: string; payload: EffectPayloads[K]; maxAttempts?: number },
): Promise<boolean> {
  const tx = requireTransaction(executor, input.dedupeKey);
  const rows = await tx
    .insert(effectOutbox)
    .values({
      id: randomUUID(),
      kind: input.kind,
      dedupeKey: input.dedupeKey,
      payload: input.payload,
      maxAttempts: input.maxAttempts ?? EFFECT_MAX_ATTEMPTS,
      availableAt: sql`now()`,
      expiresAt: millisecondsFromNow(EFFECT_PENDING_RETENTION_MS),
    })
    .onConflictDoNothing({ target: effectOutbox.dedupeKey })
    .returning({ id: effectOutbox.id });
  return rows.length === 1;
}

interface ClaimRow extends Record<string, unknown> {
  id: string;
  kind: EffectKind;
  dedupe_key: string;
  payload: unknown;
  attempts: number;
  max_attempts: number;
  created_at: Date | string;
}

/**
 * Take up to `limit` due effects under a lease owned by `leaseOwner`.
 *
 * Before claiming, a `processing` row whose lease lapsed with every attempt spent is dead-lettered:
 * the worker that took the last attempt died, and giving it a ninth would make `max_attempts` a
 * suggestion.
 */
export async function claimEffects(
  db: ApiDatabase,
  options: { leaseOwner: string; limit: number; leaseMs?: number },
): Promise<ClaimedEffect[]> {
  const leaseMs = Math.max(1_000, options.leaseMs ?? EFFECT_LEASE_MS);
  await db.execute(sql`
    update ${effectOutbox}
    set status = 'dead_letter',
        last_error = coalesce(last_error, 'The worker died on the last attempt'),
        lease_owner = null,
        lease_until = null,
        expires_at = ${millisecondsFromNow(EFFECT_DEAD_LETTER_RETENTION_MS)},
        updated_at = now()
    where status = 'processing' and lease_until <= now() and attempts >= max_attempts
  `);
  const rows = await db.execute<ClaimRow>(sql`
    with due as materialized (
      select id from ${effectOutbox}
      where (status = 'pending' and available_at <= now())
         or (status = 'processing' and lease_until <= now())
      order by available_at asc, created_at asc
      limit ${options.limit}
      for update skip locked
    )
    update ${effectOutbox} as e
    set status = 'processing',
        lease_owner = ${options.leaseOwner},
        lease_until = ${millisecondsFromNow(leaseMs)},
        attempts = e.attempts + 1,
        updated_at = now()
    from due
    where e.id = due.id
    returning e.id, e.kind, e.dedupe_key, e.payload, e.attempts, e.max_attempts, e.created_at
  `);
  return rows.map((row) => ({
    id: row.id,
    kind: row.kind,
    dedupeKey: row.dedupe_key,
    payload: row.payload,
    attempts: row.attempts,
    maxAttempts: row.max_attempts,
    createdAt: new Date(row.created_at),
  }));
}

/** Only the lease this worker still holds: a lapsed one may already belong to another instance. */
function ownedLiveLease(effectId: string, leaseOwner: string) {
  return and(
    eq(effectOutbox.id, effectId),
    eq(effectOutbox.status, 'processing'),
    eq(effectOutbox.leaseOwner, leaseOwner),
    gt(effectOutbox.leaseUntil, sql`now()`),
  );
}

/** The effect ran. @returns false when the lease had already been lost. */
export async function completeEffect(
  db: ApiDatabase,
  effectId: string,
  leaseOwner: string,
): Promise<boolean> {
  const rows = await db
    .update(effectOutbox)
    .set({
      status: 'done',
      processedAt: sql`now()`,
      leaseOwner: null,
      leaseUntil: null,
      lastError: null,
      expiresAt: millisecondsFromNow(EFFECT_DONE_RETENTION_MS),
      updatedAt: sql`now()`,
    })
    .where(ownedLiveLease(effectId, leaseOwner))
    .returning({ id: effectOutbox.id });
  return rows.length === 1;
}

export interface EffectFailure {
  released: boolean;
  deadLettered: boolean;
}

/**
 * The effect failed: release it for a later attempt, or stop.
 *
 * It stops when the failure is permanent or every attempt is spent; the row stays, with its error,
 * as a dead letter somebody can read. `delayMs` is the caller's backoff for the next attempt.
 */
export async function failEffect(
  db: ApiDatabase,
  effect: Pick<ClaimedEffect, 'id' | 'attempts' | 'maxAttempts'>,
  leaseOwner: string,
  message: string,
  options: { permanent: boolean; delayMs: number },
): Promise<EffectFailure> {
  const deadLettered = options.permanent || effect.attempts >= effect.maxAttempts;
  const rows = await db
    .update(effectOutbox)
    .set({
      status: deadLettered ? 'dead_letter' : 'pending',
      availableAt: deadLettered ? sql`now()` : millisecondsFromNow(options.delayMs),
      lastError: message.slice(0, 2_000),
      leaseOwner: null,
      leaseUntil: null,
      ...(deadLettered ? { expiresAt: millisecondsFromNow(EFFECT_DEAD_LETTER_RETENTION_MS) } : {}),
      updatedAt: sql`now()`,
    })
    .where(ownedLiveLease(effect.id, leaseOwner))
    .returning({ id: effectOutbox.id });
  return { released: rows.length === 1, deadLettered };
}

/** Effects that exhausted their attempts, for an operator or a metric. */
export async function countDeadLetters(db: ApiDatabase): Promise<number> {
  const [row] = await db
    .select({ n: sql<number>`count(*)::int` })
    .from(effectOutbox)
    .where(eq(effectOutbox.status, 'dead_letter'));
  return row?.n ?? 0;
}
