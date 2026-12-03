import { afterAll, afterEach, beforeAll, describe, expect, it } from 'vitest';
import { eq, sql } from 'drizzle-orm';
import { closePostgres, connectPostgres, type ApiDatabase } from '../index';
import { setUpTestDatabase, type TestDatabaseHandle } from '../testDatabase';
import {
  claimEffects,
  completeEffect,
  EffectOutboxTransactionError,
  enqueueEffect,
  failEffect,
} from '../coordination/effectOutboxRepository';
import { effectOutbox } from '../schema/effect-outbox';
import type { CreditSettleEffect } from '../../domain/effect-outbox';

/**
 * The effect outbox against a REAL Postgres. Atomicity needs a real ROLLBACK and claim exclusivity
 * needs a real `FOR UPDATE SKIP LOCKED`; a mock accepts a lock clause that does nothing.
 */

let db: ApiDatabase;
let database: TestDatabaseHandle;

beforeAll(async () => {
  database = await setUpTestDatabase();
  const connected = connectPostgres(database.databaseUrl);
  if (!connected) throw new Error("could not connect to this file's throwaway database");
  db = connected;
}, 120_000);

afterEach(async () => {
  await db.execute(sql`truncate ${effectOutbox}`);
});

afterAll(async () => {
  await closePostgres();
  await database.drop();
});

const payload = (operationId = 'op-1'): CreditSettleEffect => ({
  userId: 'u1',
  operationId,
  usage: { promptTokens: 10, completionTokens: 5, totalTokens: 15 },
  modelId: 'publisher/model',
});

const enqueue = (operationId: string, maxAttempts?: number) =>
  db.transaction((tx) =>
    enqueueEffect(tx, {
      kind: 'credit.settle',
      dedupeKey: `credit.settle:${operationId}`,
      payload: payload(operationId),
      maxAttempts,
    }),
  );

const rows = () => db.select().from(effectOutbox);
const row = async (dedupeKey: string) =>
  (await db.select().from(effectOutbox).where(eq(effectOutbox.dedupeKey, dedupeKey)))[0];

describe('the effect is written in the caller transaction', () => {
  it('leaves no row when a later statement in the same transaction throws', async () => {
    await expect(
      db.transaction(async (tx) => {
        await enqueueEffect(tx, {
          kind: 'credit.settle',
          dedupeKey: 'credit.settle:op-1',
          payload: payload(),
        });
        throw new Error('the state change failed after the enqueue');
      }),
    ).rejects.toThrow('the state change failed');

    expect(await rows()).toHaveLength(0);
  });

  it('leaves exactly one pending row when the transaction commits', async () => {
    expect(await enqueue('op-1')).toBe(true);
    const stored = await rows();
    expect(stored).toHaveLength(1);
    expect(stored[0]).toMatchObject({ status: 'pending', attempts: 0, kind: 'credit.settle' });
  });

  it('refuses the root connection and writes nothing', async () => {
    await expect(
      enqueueEffect(db, {
        kind: 'credit.settle',
        dedupeKey: 'credit.settle:op-1',
        payload: payload(),
      }),
    ).rejects.toBeInstanceOf(EffectOutboxTransactionError);
    expect(await rows()).toHaveLength(0);
  });

  it('queues the same effect once however often the state change repeats', async () => {
    expect(await enqueue('op-1')).toBe(true);
    expect(await enqueue('op-1')).toBe(false);
    expect(await rows()).toHaveLength(1);
  });
});

describe('claiming', () => {
  it('hands each due row to exactly one of several concurrent instances', async () => {
    for (let i = 0; i < 30; i += 1) await enqueue(`op-${i}`);

    const claims = await Promise.all(
      ['a', 'b', 'c', 'd'].map((owner) => claimEffects(db, { leaseOwner: owner, limit: 10 })),
    );

    const ids = claims.flat().map((effect) => effect.id);
    // No row twice, and the 30 rows all went to somebody.
    expect(new Set(ids).size).toBe(ids.length);
    expect(ids.length).toBe(30);
    for (const claimed of claims.flat()) expect(claimed.attempts).toBe(1);
    expect((await rows()).every((r) => r.status === 'processing')).toBe(true);
  });

  it('does not take a row that is not due yet', async () => {
    await enqueue('op-1');
    await db.execute(sql`update ${effectOutbox} set available_at = now() + interval '1 hour'`);
    expect(await claimEffects(db, { leaseOwner: 'a', limit: 5 })).toHaveLength(0);
  });

  it('does not take a row another instance holds under a live lease', async () => {
    await enqueue('op-1');
    expect(await claimEffects(db, { leaseOwner: 'a', limit: 5 })).toHaveLength(1);
    expect(await claimEffects(db, { leaseOwner: 'b', limit: 5 })).toHaveLength(0);
  });

  it("takes over a dead instance's row once its lease lapses, and counts the attempt", async () => {
    await enqueue('op-1');
    await claimEffects(db, { leaseOwner: 'dead', limit: 5 });
    await db.execute(sql`update ${effectOutbox} set lease_until = now() - interval '1 second'`);

    const [taken] = await claimEffects(db, { leaseOwner: 'alive', limit: 5 });
    expect(taken?.attempts).toBe(2);
    expect((await row('credit.settle:op-1'))?.leaseOwner).toBe('alive');
  });

  it('dead-letters a lapsed row whose attempts are spent instead of running it again', async () => {
    await enqueue('op-1', 1);
    await claimEffects(db, { leaseOwner: 'dead', limit: 5 });
    await db.execute(sql`update ${effectOutbox} set lease_until = now() - interval '1 second'`);

    expect(await claimEffects(db, { leaseOwner: 'alive', limit: 5 })).toHaveLength(0);
    expect(await row('credit.settle:op-1')).toMatchObject({ status: 'dead_letter' });
  });
});

describe('finishing', () => {
  it('completes only under the lease this worker holds', async () => {
    await enqueue('op-1');
    const [claimed] = await claimEffects(db, { leaseOwner: 'a', limit: 1 });
    expect(await completeEffect(db, claimed.id, 'someone-else')).toBe(false);
    expect(await completeEffect(db, claimed.id, 'a')).toBe(true);
    expect(await row('credit.settle:op-1')).toMatchObject({ status: 'done', leaseOwner: null });
  });

  it('cannot complete after the lease lapsed, because another instance may own it now', async () => {
    await enqueue('op-1');
    const [claimed] = await claimEffects(db, { leaseOwner: 'a', limit: 1 });
    await db.execute(sql`update ${effectOutbox} set lease_until = now() - interval '1 second'`);
    expect(await completeEffect(db, claimed.id, 'a')).toBe(false);
  });

  it('releases a failure for a later attempt, with the error and the delay', async () => {
    await enqueue('op-1');
    const [claimed] = await claimEffects(db, { leaseOwner: 'a', limit: 1 });
    const outcome = await failEffect(db, claimed, 'a', 'Oxy unavailable', {
      permanent: false,
      delayMs: 60_000,
    });

    expect(outcome).toEqual({ released: true, deadLettered: false });
    const stored = await row('credit.settle:op-1');
    expect(stored).toMatchObject({ status: 'pending', lastError: 'Oxy unavailable' });
    expect(stored?.availableAt.getTime()).toBeGreaterThan(Date.now() + 30_000);
    expect(await claimEffects(db, { leaseOwner: 'b', limit: 1 })).toHaveLength(0);
  });

  it('dead-letters when the failure is permanent', async () => {
    await enqueue('op-1');
    const [claimed] = await claimEffects(db, { leaseOwner: 'a', limit: 1 });
    expect(
      await failEffect(db, claimed, 'a', 'no such operation', { permanent: true, delayMs: 0 }),
    ).toEqual({ released: true, deadLettered: true });
    expect(await row('credit.settle:op-1')).toMatchObject({ status: 'dead_letter' });
  });

  it('dead-letters when the last attempt fails', async () => {
    await enqueue('op-1', 2);
    for (const owner of ['a', 'b']) {
      const [claimed] = await claimEffects(db, { leaseOwner: owner, limit: 1 });
      await failEffect(db, claimed, owner, 'boom', { permanent: false, delayMs: 0 });
    }
    expect(await row('credit.settle:op-1')).toMatchObject({
      status: 'dead_letter',
      attempts: 2,
      lastError: 'boom',
    });
  });

  it('keeps a finished row a day and a dead letter ninety, so the sweep cannot lose evidence', async () => {
    await enqueue('op-1');
    await enqueue('op-2');
    const claimed = await claimEffects(db, { leaseOwner: 'a', limit: 2 });
    await completeEffect(db, claimed[0].id, 'a');
    await failEffect(db, claimed[1], 'a', 'x', { permanent: true, delayMs: 0 });

    const days = await db.execute<{ status: string; days: number }>(
      sql`select status, round(extract(epoch from (expires_at - now())) / 86400)::int as days from ${effectOutbox} order by status`,
    );
    expect(days.map((d) => [d.status, d.days])).toEqual([
      ['dead_letter', 90],
      ['done', 1],
    ]);
  });
});
