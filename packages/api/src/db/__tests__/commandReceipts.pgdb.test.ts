import { afterAll, afterEach, beforeAll, describe, expect, it } from 'vitest';
import { sql } from 'drizzle-orm';
import { closePostgres, connectPostgres, type ApiDatabase } from '../index';
import { setUpTestDatabase, type TestDatabaseHandle } from '../testDatabase';
import {
  CommandKeyReuseError,
  commitWithReceipt,
  readCommandReceipt,
  type CommandKey,
} from '../coordination/commandReceiptRepository';
import { commandReceipts } from '../schema/command-receipts';

/**
 * Command receipts against a REAL Postgres: the guarantees are the unique key's and the
 * transaction's, and a mocked insert accepts a duplicate without complaint.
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
  await db.execute(sql`truncate ${commandReceipts}`);
});

afterAll(async () => {
  await closePostgres();
  await database.drop();
});

const key = (overrides: Partial<CommandKey> = {}): CommandKey => ({
  scope: 'user:u1',
  commandId: 'cmd-00000001',
  kind: 'agent.create',
  fingerprint: 'fp-1',
  ...overrides,
});

const rows = () => db.select().from(commandReceipts);

describe('a duplicate command', () => {
  it('returns the original result and does not run the command again', async () => {
    let runs = 0;
    const work = async () => {
      runs += 1;
      return { status: 'accepted' as const, result: { agentId: 'a1' }, value: 'created' };
    };

    const first = await commitWithReceipt(db, key(), work);
    const second = await commitWithReceipt(db, key(), work);

    expect(runs).toBe(1);
    expect(first).toMatchObject({ replayed: false, value: 'created' });
    expect(second.replayed).toBe(true);
    expect(second.receipt).toMatchObject({
      status: 'accepted',
      result: { agentId: 'a1' },
      commandId: 'cmd-00000001',
    });
    expect(await rows()).toHaveLength(1);
  });

  it('replays a recorded rejection as a rejection', async () => {
    await commitWithReceipt(db, key(), async () => ({
      status: 'rejected' as const,
      result: { code: 'turn_cancelled' },
      value: undefined,
    }));

    const again = await commitWithReceipt(db, key(), async () => {
      throw new Error('must not run');
    });

    expect(again.replayed).toBe(true);
    expect(again.receipt).toMatchObject({ status: 'rejected', result: { code: 'turn_cancelled' } });
  });

  it('runs once when many concurrent duplicates race on the unique key', async () => {
    let runs = 0;
    const attempts = await Promise.all(
      Array.from({ length: 12 }, () =>
        commitWithReceipt(db, key(), async () => {
          runs += 1;
          // Hold the transaction open so the others really are waiting on the key.
          await new Promise((resolve) => setTimeout(resolve, 150));
          return { status: 'accepted' as const, result: { n: runs }, value: runs };
        }),
      ),
    );

    expect(runs).toBe(1);
    expect(attempts.filter((outcome) => !outcome.replayed)).toHaveLength(1);
    // Every duplicate was handed the SAME original result, never a result of its own.
    for (const outcome of attempts) expect(outcome.receipt.result).toEqual({ n: 1 });
    expect(await rows()).toHaveLength(1);
  });

  it('is refused when the same id is reused for a different request', async () => {
    await commitWithReceipt(db, key(), async () => ({
      status: 'accepted' as const,
      result: {},
      value: undefined,
    }));

    await expect(
      commitWithReceipt(db, key({ fingerprint: 'fp-2' }), async () => {
        throw new Error('must not run');
      }),
    ).rejects.toBeInstanceOf(CommandKeyReuseError);
    await expect(readCommandReceipt(db, key({ fingerprint: 'fp-2' }))).rejects.toBeInstanceOf(
      CommandKeyReuseError,
    );
  });
});

describe('the command and its receipt commit together', () => {
  it('leaves no receipt when the command throws, so a retry runs it again', async () => {
    await expect(
      commitWithReceipt(db, key(), async () => {
        throw new Error('the command failed');
      }),
    ).rejects.toThrow('the command failed');
    expect(await rows()).toHaveLength(0);

    const retry = await commitWithReceipt(db, key(), async () => ({
      status: 'accepted' as const,
      result: { ok: true },
      value: 'ran',
    }));
    expect(retry).toMatchObject({ replayed: false, value: 'ran' });
  });

  it("rolls back the command's own writes with the receipt", async () => {
    await expect(
      commitWithReceipt(db, key(), async (tx) => {
        await tx.insert(commandReceipts).values({
          scope: 'user:other',
          commandId: 'side-effect-1',
          kind: 'chat.turn',
          fingerprint: 'x',
          status: 'accepted',
          result: {},
          expiresAt: sql`now() + interval '1 hour'`,
        });
        throw new Error('fail after a write');
      }),
    ).rejects.toThrow();
    expect(await rows()).toHaveLength(0);
  });
});

describe('scope and expiry', () => {
  it('keeps two authorities with the same command id apart', async () => {
    let runs = 0;
    const work = async () => {
      runs += 1;
      return { status: 'accepted' as const, result: {}, value: undefined };
    };
    await commitWithReceipt(db, key({ scope: 'user:u1' }), work);
    await commitWithReceipt(db, key({ scope: 'user:u2' }), work);
    expect(runs).toBe(2);
  });

  it('does not answer a new action with a receipt past its deadline', async () => {
    await commitWithReceipt(db, key(), async () => ({
      status: 'accepted' as const,
      result: { old: true },
      value: undefined,
    }));
    await db.execute(sql`update ${commandReceipts} set expires_at = now() - interval '1 second'`);

    expect(await readCommandReceipt(db, key())).toBeNull();
    const fresh = await commitWithReceipt(db, key(), async () => ({
      status: 'accepted' as const,
      result: { old: false },
      value: undefined,
    }));
    expect(fresh.replayed).toBe(false);
    expect((await rows())[0]?.result).toEqual({ old: false });
  });

  it('sets a 24-hour deadline from the SERVER clock', async () => {
    await commitWithReceipt(db, key(), async () => ({
      status: 'accepted' as const,
      result: {},
      value: undefined,
    }));
    const [row] = await db.execute<{ hours: number }>(
      sql`select extract(epoch from (expires_at - created_at)) / 3600 as hours from ${commandReceipts}`,
    );
    expect(Number(row?.hours)).toBeCloseTo(24, 1);
  });
});
