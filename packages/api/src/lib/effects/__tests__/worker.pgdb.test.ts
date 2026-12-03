import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { eq, sql } from 'drizzle-orm';
import { closePostgres, connectPostgres, type ApiDatabase } from '../../../db/index';
import { setUpTestDatabase, type TestDatabaseHandle } from '../../../db/testDatabase';
import { enqueueEffect } from '../../../db/coordination/effectOutboxRepository';
import { effectOutbox } from '../../../db/schema/effect-outbox';
import { PermanentEffectError, type EffectKind } from '../../../domain/effect-outbox';

/**
 * The worker against a real Postgres, with the handlers doubled: what is under test is the retry,
 * backoff, dead-letter and multi-instance behaviour around a handler, not the handler's own work.
 */

const handlers = vi.hoisted(() => ({
  'credit.settle': vi.fn(),
  'notification.send': vi.fn(),
}));
vi.mock('../handlers.js', () => ({ EFFECT_HANDLERS: handlers }));
const logged = vi.hoisted(() => ({ info: vi.fn(), warn: vi.fn(), error: vi.fn() }));
vi.mock('../../logger.js', () => ({ log: { general: logged } }));

import { drainEffects } from '../worker';

let db: ApiDatabase;
let database: TestDatabaseHandle;

beforeAll(async () => {
  database = await setUpTestDatabase();
  const connected = connectPostgres(database.databaseUrl);
  if (!connected) throw new Error("could not connect to this file's throwaway database");
  db = connected;
}, 120_000);

beforeEach(() => {
  handlers['credit.settle'].mockReset();
  handlers['notification.send'].mockReset();
});

afterEach(async () => {
  await db.execute(sql`truncate ${effectOutbox}`);
});

afterAll(async () => {
  await closePostgres();
  await database.drop();
});

const enqueue = (name: string, kind: EffectKind = 'credit.settle', maxAttempts?: number) =>
  db.transaction((tx) =>
    enqueueEffect(tx, {
      kind,
      dedupeKey: `${kind}:${name}`,
      payload: { userId: 'u1', operationId: name } as never,
      maxAttempts,
    }),
  );

const row = async (name: string, kind: EffectKind = 'credit.settle') =>
  (
    await db
      .select()
      .from(effectOutbox)
      .where(eq(effectOutbox.dedupeKey, `${kind}:${name}`))
  )[0];

/** Make a backed-off row due again, as the clock passing would. */
const makeDue = () => db.execute(sql`update ${effectOutbox} set available_at = now()`);

describe('running an effect', () => {
  it('runs the handler for its kind with the payload and marks the row done', async () => {
    handlers['credit.settle'].mockResolvedValue(undefined);
    await enqueue('op-1');

    const result = await drainEffects(db);

    expect(result).toEqual({ processed: 1, failed: 0, deadLettered: 0 });
    expect(handlers['credit.settle']).toHaveBeenCalledWith(
      { userId: 'u1', operationId: 'op-1' },
      expect.objectContaining({ dedupeKey: 'credit.settle:op-1' }),
    );
    expect(await row('op-1')).toMatchObject({ status: 'done', attempts: 1, lastError: null });
  });

  it('does nothing when there is nothing due', async () => {
    expect(await drainEffects(db)).toEqual({ processed: 0, failed: 0, deadLettered: 0 });
  });

  it('does not run an effect again once it is done', async () => {
    handlers['credit.settle'].mockResolvedValue(undefined);
    await enqueue('op-1');
    await drainEffects(db);
    await drainEffects(db);
    expect(handlers['credit.settle']).toHaveBeenCalledTimes(1);
  });
});

describe('retry with backoff', () => {
  it('records the failure and holds the row back until its backoff has passed', async () => {
    handlers['credit.settle'].mockRejectedValueOnce(new Error('Oxy is unavailable'));
    handlers['credit.settle'].mockResolvedValue(undefined);
    await enqueue('op-1');

    const first = await drainEffects(db, { random: () => 0 });
    expect(first).toEqual({ processed: 0, failed: 1, deadLettered: 0 });
    const failed = await row('op-1');
    expect(failed).toMatchObject({
      status: 'pending',
      attempts: 1,
      lastError: 'Oxy is unavailable',
    });
    // Equal jitter with the lowest draw: half of the 5 s first step.
    const delay = failed!.availableAt.getTime() - Date.now();
    expect(delay).toBeGreaterThan(1_000);
    expect(delay).toBeLessThanOrEqual(2_600);

    // Not due: the worker leaves it alone and the handler is not called again.
    expect(await drainEffects(db)).toEqual({ processed: 0, failed: 0, deadLettered: 0 });
    expect(handlers['credit.settle']).toHaveBeenCalledTimes(1);

    await makeDue();
    expect(await drainEffects(db)).toEqual({ processed: 1, failed: 0, deadLettered: 0 });
    expect(await row('op-1')).toMatchObject({ status: 'done', attempts: 2, lastError: null });
  });

  it('backs off further after each failure', async () => {
    handlers['credit.settle'].mockRejectedValue(new Error('still down'));
    await enqueue('op-1');
    const delays: number[] = [];
    for (let i = 0; i < 3; i += 1) {
      await drainEffects(db, { random: () => 1 });
      const stored = await row('op-1');
      delays.push(Math.round((stored!.availableAt.getTime() - Date.now()) / 1_000));
      await makeDue();
    }
    // 5 s, 10 s, 20 s (full jitter draw), give or take the seconds the test itself took.
    expect(delays[0]).toBeGreaterThanOrEqual(4);
    expect(delays[1]!).toBeGreaterThan(delays[0]!);
    expect(delays[2]!).toBeGreaterThan(delays[1]!);
  });

  it('stops after the maximum attempts and keeps the row as a dead letter with its error', async () => {
    handlers['credit.settle'].mockRejectedValue(new Error('never works'));
    await enqueue('op-1', 'credit.settle', 3);

    const results = [];
    for (let i = 0; i < 3; i += 1) {
      results.push(await drainEffects(db));
      await makeDue();
    }

    expect(results.map((r) => r.deadLettered)).toEqual([0, 0, 1]);
    expect(await row('op-1')).toMatchObject({
      status: 'dead_letter',
      attempts: 3,
      lastError: 'never works',
    });
    // A dead letter is not picked up again.
    await drainEffects(db);
    expect(handlers['credit.settle']).toHaveBeenCalledTimes(3);
  });

  it('keeps an error message out of the log, where it could carry the reply text', async () => {
    handlers['notification.send'].mockRejectedValue(
      new Error('Failed query: params: u1,the private reply text'),
    );
    await enqueue('turn-1', 'notification.send');
    await drainEffects(db);

    expect(logged.warn).toHaveBeenCalledWith(
      expect.objectContaining({ errorType: 'Error', kind: 'notification.send' }),
      'Effect failed, will retry',
    );
    expect(JSON.stringify(logged.warn.mock.calls)).not.toContain('private reply text');
    // The operator still has all of it, in the row.
    expect((await row('turn-1', 'notification.send'))?.lastError).toContain('private reply text');
  });

  it('dead-letters at once on a failure retrying cannot fix', async () => {
    handlers['credit.settle'].mockRejectedValue(new PermanentEffectError('no such operation'));
    await enqueue('op-1');
    expect(await drainEffects(db)).toEqual({ processed: 0, failed: 1, deadLettered: 1 });
    expect(await row('op-1')).toMatchObject({ status: 'dead_letter', attempts: 1 });
  });
});

describe('several instances', () => {
  it('run each effect exactly once between them', async () => {
    const ran = new Map<string, number>();
    handlers['credit.settle'].mockImplementation(async (payload: { operationId: string }) => {
      ran.set(payload.operationId, (ran.get(payload.operationId) ?? 0) + 1);
      await new Promise((resolve) => setTimeout(resolve, 20));
    });
    for (let i = 0; i < 24; i += 1) await enqueue(`op-${i}`);

    const results = await Promise.all(
      ['a', 'b', 'c'].map((leaseOwner) => drainEffects(db, { leaseOwner, limit: 8 })),
    );

    expect(results.reduce((total, r) => total + r.processed, 0)).toBe(24);
    expect(ran.size).toBe(24);
    for (const count of ran.values()) expect(count).toBe(1);
  });

  it('reclaims what an instance that died mid-effect left behind', async () => {
    handlers['credit.settle'].mockResolvedValue(undefined);
    await enqueue('op-1');
    // The first instance claimed it and then died: the row is `processing` under a lapsed lease.
    await db.execute(
      sql`update ${effectOutbox} set status = 'processing', attempts = 1, lease_owner = 'dead', lease_until = now() - interval '1 second'`,
    );

    expect(await drainEffects(db)).toEqual({ processed: 1, failed: 0, deadLettered: 0 });
    expect(await row('op-1')).toMatchObject({ status: 'done', attempts: 2 });
  });
});

describe('shutdown', () => {
  it('starts nothing once it has been asked to stop', async () => {
    await enqueue('op-1');
    const stopped = new AbortController();
    stopped.abort();
    expect(await drainEffects(db, { signal: stopped.signal })).toEqual({
      processed: 0,
      failed: 0,
      deadLettered: 0,
    });
    expect(handlers['credit.settle']).not.toHaveBeenCalled();
    expect(await row('op-1')).toMatchObject({ status: 'pending' });
  });
});
