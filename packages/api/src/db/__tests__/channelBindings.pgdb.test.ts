import { eq } from 'drizzle-orm';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { closePostgres, connectPostgres, type ApiDatabase } from '../index.js';
import { agents } from '../schema/agents.js';
import { channelBindings } from '../schema/channel-bindings.js';
import { TEST_CHARACTER } from './support/agent-character';
import {
  channelMemoryKey,
  createChannelBindingCode,
  findChannelBinding,
  redeemChannelBindingCode,
  removeChannelBinding,
} from '../integrations/channelBindingRepository.js';
import {
  insertAgentMemory,
  listAgentMemories,
  withMemoryLock,
} from '../agents/agentMemoryRepository.js';

let db: ApiDatabase;
const ownerOxyUserId = 'channel-binding-owner';
const agentId = 'channel-binding-agent';

beforeAll(async () => {
  const connected = connectPostgres(process.env.DATABASE_URL);
  if (!connected) throw new Error('DATABASE_URL must point to the Vitest database');
  db = connected;
  await db.insert(agents).values({
    id: agentId,
    authorOxyUserId: ownerOxyUserId,
    ownerOxyAccountId: ownerOxyUserId,
    oxyAccountId: 'channel-binding-bot-account',
    character: TEST_CHARACTER,
    tagline: 'A linked gemie',
    description: 'A fixture for channel bindings',
    category: 'general',
  });
});

afterAll(async () => closePostgres());

async function code(codeHash: string, durationMs = 60_000) {
  await createChannelBindingCode(db, {
    codeHash,
    ownerOxyUserId,
    agentId,
    expiresAt: new Date(Date.now() + durationMs),
  });
  return { codeHash, ownerOxyUserId, platform: 'discord' as const };
}

describe('shared bot bindings', () => {
  it('rejects expired or wrong-owner codes and redeems each live code only once across workers', async () => {
    const expired = await code('expired', -1000);
    expect(
      await redeemChannelBindingCode(db, {
        ...expired,
        scope: 'channel',
        targetId: 'expired-channel',
      }),
    ).toBe('invalid');
    const live = await code('live');
    expect(
      await redeemChannelBindingCode(db, {
        ...live,
        ownerOxyUserId: 'someone-else',
        scope: 'channel',
        targetId: 'someone-else',
      }),
    ).toBe('invalid');
    const attempts = await Promise.all(
      ['target-a', 'target-b'].map((targetId) =>
        redeemChannelBindingCode(db, { ...live, scope: 'channel', targetId }),
      ),
    );
    expect(attempts.sort()).toEqual(['invalid', 'linked']);
  });

  it('enforces one binding per channel even with simultaneous distinct codes', async () => {
    const [first, second] = [await code('first'), await code('second')];
    const target = {
      platform: 'discord' as const,
      scope: 'channel' as const,
      targetId: 'one-binding',
    };
    const attempts = await Promise.all(
      [first, second].map((c) => redeemChannelBindingCode(db, { ...c, ...target })),
    );
    expect(attempts.sort()).toEqual(['linked', 'occupied']);
    expect(await findChannelBinding(db, target)).toMatchObject({ agentId });
    const rows = await db
      .select()
      .from(channelBindings)
      .where(eq(channelBindings.targetId, target.targetId));
    expect(rows).toHaveLength(1);
  });

  it('removes its shared memory and stops in-flight tools from recreating it', async () => {
    const target = {
      ...(await code('remove')),
      scope: 'channel' as const,
      targetId: 'channel-to-remove',
    };
    await redeemChannelBindingCode(db, target);
    const binding = await findChannelBinding(db, target);
    if (!binding) throw new Error('missing binding');
    const key = channelMemoryKey(binding.id, target.targetId);
    const scope = { oxyUserId: key, agentId, channelBindingId: binding.id };
    const remember = () =>
      withMemoryLock(db, scope, (tx) =>
        insertAgentMemory(tx, {
          oxyUserId: key,
          agentId,
          actorOxyAccountId: ownerOxyUserId,
          type: 'long_term',
          source: 'inferred',
          content: 'Shared memory',
        }),
      );
    await remember();
    expect(await removeChannelBinding(db, { id: binding.id, agentId, ownerOxyUserId })).toBe(true);
    expect(await listAgentMemories(db, scope)).toEqual([]);
    await expect(remember()).rejects.toThrow('binding has been removed');
  });
});
