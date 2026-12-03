/**
 * The records a gemie keeps about a person (`agent_memories`, docs/memory-system.md). The rules
 * about what may be written live in `lib/agent/memory-service.ts`; this is the SQL.
 *
 * `agent_memory_documents` and `agent_memory_journal` are the file memory the records were migrated
 * from (0197). Nothing reads them; they are only ever deleted, together with what was forgotten.
 */
import {
  and,
  asc,
  desc,
  eq,
  gt,
  inArray,
  isNotNull,
  isNull,
  lte,
  notLike,
  or,
  sql,
} from 'drizzle-orm';
import type { ApiDatabase, Executor } from '../index.js';
import { agentMemories, type AgentMemoryRow } from '../schema/agent-memories.js';
import { agentMemoryDocuments, agentMemoryJournal } from '../schema/agent-runtime.js';
import { channelBindings } from '../schema/channel-bindings.js';
import { CHANNEL_MEMORY_KEY_PREFIX } from '../../domain/agent-memory.js';

export type { AgentMemoryRow };
export type NewAgentMemory = typeof agentMemories.$inferInsert;
export type AgentMemoryPatch = Partial<
  Omit<NewAgentMemory, 'id' | 'agentId' | 'oxyUserId' | 'createdAt' | 'purgeAt'>
>;

/** One gemie's memory of one person (or of one shared channel). */
export interface MemoryScope {
  readonly agentId: string;
  readonly oxyUserId: string;
}

const inScope = (scope: MemoryScope) =>
  and(eq(agentMemories.agentId, scope.agentId), eq(agentMemories.oxyUserId, scope.oxyUserId));

const stillValid = (now: Date) =>
  or(isNull(agentMemories.validUntil), gt(agentMemories.validUntil, now));

/**
 * Serialize writes to one memory for the rest of the transaction, so two saves cannot both find
 * nothing alike and store the same thing twice, and a forget cannot land between a turn's check
 * and its write.
 */
export async function withMemoryLock<T>(
  db: ApiDatabase,
  scope: MemoryScope & { readonly channelBindingId?: string },
  work: (tx: Executor) => Promise<T>,
): Promise<T> {
  return db.transaction(async (tx) => {
    if (scope.channelBindingId) {
      // Removal deletes the channel's memory. Lock the binding so a running tool cannot
      // recreate it after that transaction has removed the binding.
      const [binding] = await tx
        .select({ id: channelBindings.id })
        .from(channelBindings)
        .where(
          and(
            eq(channelBindings.id, scope.channelBindingId),
            eq(channelBindings.agentId, scope.agentId),
          ),
        )
        .for('share');
      if (!binding) throw new Error('The channel binding has been removed');
    }
    await tx.execute(
      sql`select pg_advisory_xact_lock(hashtext(${`agent-memory:${scope.agentId}:${scope.oxyUserId}`}))`,
    );
    return work(tx);
  });
}

/** Every record not replaced by a newer one, expired ones included. */
export async function listAgentMemories(
  db: Executor,
  scope: MemoryScope,
): Promise<AgentMemoryRow[]> {
  return db
    .select()
    .from(agentMemories)
    .where(and(inScope(scope), isNull(agentMemories.supersededAt)))
    .orderBy(desc(agentMemories.createdAt), desc(agentMemories.id));
}

/** The records that are true now: not replaced and not past their end. */
export async function listValidAgentMemories(
  db: Executor,
  scope: MemoryScope,
  now: Date,
): Promise<AgentMemoryRow[]> {
  return db
    .select()
    .from(agentMemories)
    .where(and(inScope(scope), isNull(agentMemories.supersededAt), stillValid(now)))
    .orderBy(desc(agentMemories.createdAt), desc(agentMemories.id));
}

/** The ids of every record kept, replaced ones included, with their end. */
export async function listAgentMemoryIds(db: Executor, scope: MemoryScope) {
  return db
    .select({ id: agentMemories.id, validUntil: agentMemories.validUntil })
    .from(agentMemories)
    .where(inScope(scope));
}

export async function hasAgentMemory(db: Executor, scope: MemoryScope): Promise<boolean> {
  const [row] = await db
    .select({ id: agentMemories.id })
    .from(agentMemories)
    .where(inScope(scope))
    .limit(1);
  return row !== undefined;
}

export async function insertAgentMemory(
  db: Executor,
  values: NewAgentMemory,
): Promise<AgentMemoryRow> {
  const [row] = await db.insert(agentMemories).values(values).returning();
  if (!row) throw new Error('The memory was not stored');
  return row;
}

export async function updateAgentMemory(
  db: Executor,
  scope: MemoryScope,
  id: string,
  patch: AgentMemoryPatch,
): Promise<AgentMemoryRow | undefined> {
  const [row] = await db
    .update(agentMemories)
    .set(patch)
    .where(and(inScope(scope), eq(agentMemories.id, id), isNull(agentMemories.supersededAt)))
    .returning();
  return row;
}

export async function markAgentMemorySuperseded(db: Executor, id: string, at: Date): Promise<void> {
  await db.update(agentMemories).set({ supersededAt: at }).where(eq(agentMemories.id, id));
}

/** A recall used them. Not an edit, so `updated_at` stays. */
export async function touchAgentMemories(db: Executor, ids: readonly string[], now: Date) {
  if (ids.length === 0) return;
  await db
    .update(agentMemories)
    .set({ lastUsedAt: now, updatedAt: sql`${agentMemories.updatedAt}` })
    .where(inArray(agentMemories.id, [...ids]));
}

/** Postgres full-text rank of the scope's current records against a `to_tsquery` expression. */
export async function searchAgentMemoryText(
  db: Executor,
  scope: MemoryScope,
  tsquery: string,
): Promise<ReadonlyArray<{ id: string; rank: number }>> {
  const document = sql`to_tsvector('simple', ${agentMemories.content})`;
  const query = sql`to_tsquery('simple', ${tsquery})`;
  return db
    .select({ id: agentMemories.id, rank: sql<number>`ts_rank(${document}, ${query})` })
    .from(agentMemories)
    .where(and(inScope(scope), isNull(agentMemories.supersededAt), sql`${document} @@ ${query}`));
}

/** The files these records were migrated from, and their history. */
async function deleteSourceDocuments(db: Executor, documentIds: readonly string[]): Promise<void> {
  if (documentIds.length === 0) return;
  await db
    .delete(agentMemoryJournal)
    .where(inArray(agentMemoryJournal.documentId, [...documentIds]));
  await db.delete(agentMemoryDocuments).where(inArray(agentMemoryDocuments.id, [...documentIds]));
}

/**
 * Forget one record, with every version it replaced or was replaced by, and the file any of them
 * came from: a forgotten thing is not kept as history. Returns how many records went.
 */
export async function forgetAgentMemory(
  db: ApiDatabase,
  scope: MemoryScope,
  id: string,
): Promise<number> {
  return withMemoryLock(db, scope, async (tx) => {
    const rows = await tx
      .select({
        id: agentMemories.id,
        supersedesId: agentMemories.supersedesId,
        sourceDocumentId: agentMemories.sourceDocumentId,
      })
      .from(agentMemories)
      .where(inScope(scope));
    const chain = new Set(rows.some((row) => row.id === id) ? [id] : []);
    for (let size = -1; size !== chain.size; ) {
      size = chain.size;
      for (const row of rows) {
        if (row.supersedesId === null) continue;
        if (chain.has(row.id)) chain.add(row.supersedesId);
        else if (chain.has(row.supersedesId)) chain.add(row.id);
      }
    }
    const gone = rows.filter((row) => chain.has(row.id));
    if (gone.length === 0) return 0;
    await tx.delete(agentMemories).where(
      inArray(
        agentMemories.id,
        gone.map((row) => row.id),
      ),
    );
    await deleteSourceDocuments(tx, [
      ...new Set(gone.flatMap((row) => row.sourceDocumentId ?? [])),
    ]);
    return gone.length;
  });
}

/** Forget everything this gemie remembers about the person. Returns how many records went. */
export async function forgetAllAgentMemories(db: ApiDatabase, scope: MemoryScope): Promise<number> {
  return withMemoryLock(db, scope, async (tx) => {
    const removed = await tx
      .delete(agentMemories)
      .where(inScope(scope))
      .returning({ id: agentMemories.id });
    await tx
      .delete(agentMemoryJournal)
      .where(
        and(
          eq(agentMemoryJournal.agentId, scope.agentId),
          eq(agentMemoryJournal.oxyUserId, scope.oxyUserId),
        ),
      );
    await tx
      .delete(agentMemoryDocuments)
      .where(
        and(
          eq(agentMemoryDocuments.agentId, scope.agentId),
          eq(agentMemoryDocuments.oxyUserId, scope.oxyUserId),
        ),
      );
    return removed.length;
  });
}

/**
 * What may be followed up on: current, due, said by the person themselves and in no special
 * category, and about a person rather than a shared channel.
 */
const followUpDue = (now: Date) =>
  and(
    isNotNull(agentMemories.followUpAt),
    lte(agentMemories.followUpAt, now),
    isNull(agentMemories.followedUpAt),
    isNull(agentMemories.supersededAt),
    stillValid(now),
    eq(agentMemories.source, 'user_stated'),
    isNull(agentMemories.sensitivity),
    notLike(agentMemories.oxyUserId, `${CHANNEL_MEMORY_KEY_PREFIX}%`),
  );

/** Never-attempted first, so ones waiting on a person's budget do not starve the rest. */
export async function listDueMemoryFollowUps(
  db: Executor,
  now: Date,
  limit: number,
): Promise<AgentMemoryRow[]> {
  return db
    .select()
    .from(agentMemories)
    .where(followUpDue(now))
    .orderBy(
      sql`${agentMemories.followUpAttemptedAt} asc nulls first`,
      asc(agentMemories.followUpAt),
    )
    .limit(limit);
}

/** The record again, only while it may still be followed up on. */
export async function findDueMemoryFollowUp(
  db: Executor,
  id: string,
  now: Date,
): Promise<AgentMemoryRow | undefined> {
  const [row] = await db
    .select()
    .from(agentMemories)
    .where(and(eq(agentMemories.id, id), followUpDue(now)))
    .limit(1);
  return row;
}

export async function recordMemoryFollowUp(
  db: Executor,
  id: string,
  outcome: 'attempted' | 'settled',
  now: Date,
): Promise<void> {
  await db
    .update(agentMemories)
    .set({
      ...(outcome === 'settled' ? { followedUpAt: now } : { followUpAttemptedAt: now }),
      updatedAt: sql`${agentMemories.updatedAt}`,
    })
    .where(eq(agentMemories.id, id));
}
