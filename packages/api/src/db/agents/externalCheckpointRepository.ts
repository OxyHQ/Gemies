import { and, asc, desc, eq, inArray, isNull } from 'drizzle-orm';
import type { ApiDatabase } from '../index.js';
import { externalTurnCheckpoints } from '../schema/external-checkpoints.js';
import type { ExternalCheckpoint } from '../../domain/external-agent.js';

export type ExternalCheckpointRow = typeof externalTurnCheckpoints.$inferSelect;

interface CheckpointScope {
  agentId: string;
  ownerOxyUserId: string;
  conversationId: string;
}

const inScope = (scope: CheckpointScope) =>
  and(
    eq(externalTurnCheckpoints.conversationId, scope.conversationId),
    eq(externalTurnCheckpoints.agentId, scope.agentId),
    eq(externalTurnCheckpoints.ownerOxyUserId, scope.ownerOxyUserId),
  );

/** Keeps what a turn changed. A daemon that reports one checkpoint twice stores it once. */
export async function insertExternalCheckpoint(
  db: ApiDatabase,
  input: CheckpointScope & ExternalCheckpoint,
): Promise<void> {
  await db
    .insert(externalTurnCheckpoints)
    .values({ ...input, changes: [...input.changes] })
    .onConflictDoNothing();
}

/** A conversation's latest checkpoints, oldest first. */
export async function listExternalCheckpoints(
  db: ApiDatabase,
  input: CheckpointScope & { limit: number },
): Promise<ExternalCheckpointRow[]> {
  const rows = await db
    .select()
    .from(externalTurnCheckpoints)
    .where(inScope(input))
    .orderBy(desc(externalTurnCheckpoints.createdAt), desc(externalTurnCheckpoints.id))
    .limit(input.limit);
  return rows.reverse();
}

export async function findExternalCheckpoint(
  db: ApiDatabase,
  input: { agentId: string; ownerOxyUserId: string; id: string },
): Promise<ExternalCheckpointRow | undefined> {
  const [row] = await db
    .select()
    .from(externalTurnCheckpoints)
    .where(
      and(
        eq(externalTurnCheckpoints.agentId, input.agentId),
        eq(externalTurnCheckpoints.id, input.id),
        eq(externalTurnCheckpoints.ownerOxyUserId, input.ownerOxyUserId),
      ),
    )
    .limit(1);
  return row;
}

/** The turns of a conversation still in the folder, oldest first: what a revert goes back over. */
export async function listStandingExternalCheckpoints(
  db: ApiDatabase,
  scope: CheckpointScope,
): Promise<ExternalCheckpointRow[]> {
  return db
    .select()
    .from(externalTurnCheckpoints)
    .where(and(inScope(scope), isNull(externalTurnCheckpoints.revertedAt)))
    .orderBy(asc(externalTurnCheckpoints.createdAt), asc(externalTurnCheckpoints.id));
}

export async function markExternalCheckpointsReverted(
  db: ApiDatabase,
  input: CheckpointScope & { ids: readonly string[]; at: Date },
): Promise<void> {
  if (input.ids.length === 0) return;
  await db
    .update(externalTurnCheckpoints)
    .set({ revertedAt: input.at })
    .where(and(inScope(input), inArray(externalTurnCheckpoints.id, [...input.ids])));
}
