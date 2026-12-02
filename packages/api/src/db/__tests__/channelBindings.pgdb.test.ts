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
import { resolveChannelBinding } from '../../lib/channels/bindings.js';
import { readAgentMemory, writeAgentMemory } from '../agents/agentMemoryRepository.js';
import { hashAgentMemory } from '../../lib/agent/memory-contract.js';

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
  it('resolves channel, server mentions and private DMs in the right scope', async () => {
    await redeemChannelBindingCode(db, {
      ...(await code('server')),
      scope: 'server',
      targetId: 'guild',
    });
    await redeemChannelBindingCode(db, {
      ...(await code('bound-channel')),
      scope: 'channel',
      targetId: 'bound-chat',
    });
    await redeemChannelBindingCode(db, {
      ...(await code('bound-dm')),
      scope: 'dm',
      targetId: 'sender',
    });
    const group = {
      chatId: 'unbound-chat',
      platformUserId: 'sender',
      text: 'hello',
      serverId: 'guild',
    };
    await expect(resolveChannelBinding(db, 'discord', group)).resolves.toBeNull();
    await expect(
      resolveChannelBinding(db, 'discord', { ...group, mentionsBot: true }),
    ).resolves.toMatchObject({ scope: 'server', agentId });
    await expect(
      resolveChannelBinding(db, 'discord', { ...group, chatId: 'bound-chat' }),
    ).resolves.toMatchObject({ scope: 'channel', agentId });
    await expect(
      resolveChannelBinding(db, 'discord', { ...group, chatId: 'bound-chat', mentionsBot: true }),
    ).resolves.toMatchObject({ scope: 'channel' });
    await expect(
      resolveChannelBinding(db, 'discord', { ...group, isDirect: true }),
    ).resolves.toMatchObject({ scope: 'dm', agentId });
    await expect(
      resolveChannelBinding(db, 'slack', { ...group, isDirect: true }),
    ).resolves.toBeNull();
  });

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
    const write = {
      oxyUserId: key,
      agentId,
      actorOxyAccountId: ownerOxyUserId,
      path: 'MEMORY.md',
      content: 'Shared memory',
      expectedHash: hashAgentMemory(''),
      origin: 'agent' as const,
      channelBindingId: binding.id,
    };
    await writeAgentMemory(db, write);
    expect(await removeChannelBinding(db, { id: binding.id, agentId, ownerOxyUserId })).toBe(true);
    expect(await readAgentMemory(db, key, agentId, 'MEMORY.md')).toBeUndefined();
    await expect(writeAgentMemory(db, write)).rejects.toThrow('binding has been removed');
  });
});
