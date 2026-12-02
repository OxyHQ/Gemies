import { createHash } from 'node:crypto';
import { and, eq, sql } from 'drizzle-orm';
import { HOST_RESULT_RETENTION_MS } from '../../domain/chat-host-results.js';
import type { TurnToolRun, TurnToolRuns } from '../../domain/turn-tool-journal.js';
import type { ApiDatabase, Executor } from '../index.js';
import { chatHostResults } from '../schema/chat-host-results.js';
import type { TurnToolJournal } from '../../lib/tools/turn-tool-journal.js';

export interface TurnToolKey {
  namespace: 'room' | 'channel';
  /** Stable server identifiers identifying one turn independently of a claim or tool call. */
  turn: readonly string[];
  authority: readonly string[];
}

function identity(key: TurnToolKey) {
  return {
    turnId: `${key.namespace}-tool:${createHash('sha256').update(JSON.stringify(key.turn)).digest('hex')}`,
    authorityKey: JSON.stringify([key.namespace, ...key.authority]),
  };
}

function journalKey(key: TurnToolKey) {
  const { turnId, authorityKey } = identity(key);
  return and(eq(chatHostResults.turnId, turnId), eq(chatHostResults.authorityKey, authorityKey));
}

const expires = () =>
  sql`clock_timestamp() + ${HOST_RESULT_RETENTION_MS} * interval '1 millisecond'`;

export async function readTurnToolRuns(db: Executor, key: TurnToolKey): Promise<TurnToolRuns> {
  const rows = await db
    .select({ id: chatHostResults.toolCallId, call: chatHostResults.result })
    .from(chatHostResults)
    .where(journalKey(key))
    .orderBy(chatHostResults.createdAt);
  return Object.fromEntries(rows.map(({ id, call }) => [id, call as TurnToolRun]));
}

export async function reserveTurnTool(
  db: Executor,
  key: TurnToolKey,
  id: string,
  call: TurnToolRun,
) {
  const [inserted] = await db
    .insert(chatHostResults)
    .values({
      ...identity(key),
      toolCallId: id,
      state: 'pending',
      result: call,
      expiresAt: expires(),
    })
    .onConflictDoNothing()
    .returning({ id: chatHostResults.toolCallId });
  if (inserted) return call;
  const [existing] = await db
    .select({ call: chatHostResults.result })
    .from(chatHostResults)
    .where(and(journalKey(key), eq(chatHostResults.toolCallId, id)));
  if (!existing) throw new Error('Tool journal authority changed');
  return existing.call as TurnToolRun;
}

export async function beginTurnTool(db: Executor, key: TurnToolKey, id: string) {
  const [row] = await db
    .update(chatHostResults)
    .set({
      result: sql`jsonb_set(${chatHostResults.result}, '{state}', '"claimed"')`,
      expiresAt: expires(),
    })
    .where(
      and(
        journalKey(key),
        eq(chatHostResults.toolCallId, id),
        sql`${chatHostResults.result}->>'state' = 'reserved'`,
      ),
    )
    .returning({ id: chatHostResults.toolCallId });
  return Boolean(row);
}

export async function finishTurnTool(
  db: Executor,
  key: TurnToolKey,
  id: string,
  outcome: Pick<TurnToolRun, 'state' | 'result'>,
) {
  const [row] = await db
    .update(chatHostResults)
    .set({
      state: 'answered',
      outcome: outcome.state === 'returned' ? 'applied' : 'failed',
      result: sql`${chatHostResults.result} || ${JSON.stringify(outcome)}::jsonb`,
      answeredAt: sql`clock_timestamp()`,
      expiresAt: expires(),
    })
    .where(
      and(
        journalKey(key),
        eq(chatHostResults.toolCallId, id),
        sql`${chatHostResults.result}->>'state' = 'claimed'`,
      ),
    )
    .returning({ id: chatHostResults.toolCallId });
  if (!row) throw new Error('Tool has no active reservation');
}

/** Call under a new fenced claim after the previous worker can no longer record results. */
export async function sealInterruptedTurnTools(db: Executor, key: TurnToolKey) {
  await db
    .update(chatHostResults)
    .set({
      state: 'answered',
      outcome: 'failed',
      result: sql`jsonb_set(${chatHostResults.result}, '{state}', '"uncertain"')`,
      answeredAt: sql`clock_timestamp()`,
      expiresAt: expires(),
    })
    .where(and(journalKey(key), sql`${chatHostResults.result}->>'state' = 'claimed'`));
}

export async function clearTurnToolJournal(db: Executor, key: TurnToolKey) {
  await db.delete(chatHostResults).where(journalKey(key));
}

/** The caller may run writes under its own lease or room transaction. */
export function openTurnToolJournal(
  db: ApiDatabase,
  key: TurnToolKey,
  write: <T>(run: (tx: Executor) => Promise<T>) => Promise<T> = (run) => db.transaction(run),
): TurnToolJournal {
  return {
    read: () => readTurnToolRuns(db, key),
    reserve: (id, call) => write((tx) => reserveTurnTool(tx, key, id, call)),
    begin: (id) => write((tx) => beginTurnTool(tx, key, id)),
    finish: (id, outcome) => write((tx) => finishTurnTool(tx, key, id, outcome)),
  };
}
