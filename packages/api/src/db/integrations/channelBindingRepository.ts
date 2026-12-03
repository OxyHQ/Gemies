import { and, eq, gt, like, lte, sql } from 'drizzle-orm';
import type { ApiDatabase } from '../index.js';
import { agentMemories } from '../schema/agent-memories.js';
import { agentMemoryDocuments, agentMemoryJournal } from '../schema/agent-runtime.js';
import { CHANNEL_MEMORY_KEY_PREFIX } from '../../domain/agent-memory.js';
import { findActiveOwnedSharedBotGemie, seedSharedBotDefault } from './botRepository.js';
import { channelBindingCodes, channelBindings } from '../schema/channel-bindings.js';

export type ChannelBinding = typeof channelBindings.$inferSelect;
type Target = Pick<ChannelBinding, 'platform' | 'scope' | 'targetId'>;

function targetIs(target: Target) {
  return and(
    eq(channelBindings.platform, target.platform),
    eq(channelBindings.scope, target.scope),
    eq(channelBindings.targetId, target.targetId),
  );
}

export async function findChannelBinding(db: ApiDatabase, target: Target) {
  const [binding] = await db.select().from(channelBindings).where(targetIs(target)).limit(1);
  return binding ?? null;
}

export function listChannelBindings(db: ApiDatabase, agentId: string, ownerOxyUserId: string) {
  return db
    .select()
    .from(channelBindings)
    .where(
      and(eq(channelBindings.agentId, agentId), eq(channelBindings.ownerOxyUserId, ownerOxyUserId)),
    )
    .orderBy(channelBindings.platform, channelBindings.scope, channelBindings.targetId);
}

export async function createChannelBindingCode(
  db: ApiDatabase,
  input: typeof channelBindingCodes.$inferInsert,
) {
  await db
    .delete(channelBindingCodes)
    .where(lte(channelBindingCodes.expiresAt, sql`statement_timestamp()`));
  await db.insert(channelBindingCodes).values(input);
}

/** A successful claim spends the code even if the target is already occupied. */
export async function redeemChannelBindingCode(
  db: ApiDatabase,
  input: Target & { codeHash: string; ownerOxyUserId: string; defaultBotUserId?: string },
  now?: Date,
): Promise<'linked' | 'occupied' | 'invalid'> {
  const { codeHash, ownerOxyUserId, defaultBotUserId, ...target } = input;
  return db.transaction(async (tx) => {
    const [claimed] = await tx
      .delete(channelBindingCodes)
      .where(
        and(
          eq(channelBindingCodes.codeHash, codeHash),
          eq(channelBindingCodes.ownerOxyUserId, ownerOxyUserId),
          gt(channelBindingCodes.expiresAt, now ?? sql`clock_timestamp()`),
        ),
      )
      .returning({ agentId: channelBindingCodes.agentId });
    if (!claimed) return 'invalid';
    const agent = await findActiveOwnedSharedBotGemie(tx, claimed.agentId, ownerOxyUserId);
    if (!agent) return 'invalid';
    const [binding] = await tx
      .insert(channelBindings)
      .values({ ...target, ownerOxyUserId, agentId: agent.id })
      .onConflictDoNothing({
        target: [channelBindings.platform, channelBindings.scope, channelBindings.targetId],
      })
      .returning({ id: channelBindings.id });
    if (!binding) return 'occupied';
    if (defaultBotUserId)
      await seedSharedBotDefault(tx, defaultBotUserId, ownerOxyUserId, agent.id);
    return 'linked';
  });
}

function memoryKeyPrefix(bindingId: string) {
  return `${CHANNEL_MEMORY_KEY_PREFIX}${bindingId}:`;
}

export function channelMemoryKey(bindingId: string, chatId: string) {
  return `${memoryKeyPrefix(bindingId)}${chatId}`;
}

export async function removeChannelBinding(
  db: ApiDatabase,
  input: { id: string; agentId: string; ownerOxyUserId: string },
) {
  return db.transaction(async (tx) => {
    const [removed] = await tx
      .delete(channelBindings)
      .where(
        and(
          eq(channelBindings.id, input.id),
          eq(channelBindings.agentId, input.agentId),
          eq(channelBindings.ownerOxyUserId, input.ownerOxyUserId),
        ),
      )
      .returning({ id: channelBindings.id });
    if (!removed) return false;
    const prefix = `${memoryKeyPrefix(removed.id)}%`;
    await tx
      .delete(agentMemories)
      .where(and(eq(agentMemories.agentId, input.agentId), like(agentMemories.oxyUserId, prefix)));
    await tx
      .delete(agentMemoryDocuments)
      .where(
        and(
          eq(agentMemoryDocuments.agentId, input.agentId),
          like(agentMemoryDocuments.oxyUserId, prefix),
        ),
      );
    await tx
      .delete(agentMemoryJournal)
      .where(
        and(
          eq(agentMemoryJournal.agentId, input.agentId),
          like(agentMemoryJournal.oxyUserId, prefix),
        ),
      );
    return true;
  });
}
