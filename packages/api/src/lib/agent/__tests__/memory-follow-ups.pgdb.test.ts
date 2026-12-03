import { randomUUID } from 'node:crypto';
import { eq, lte } from 'drizzle-orm';
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { TEST_CHARACTER } from '../../../db/__tests__/support/agent-character';

vi.mock('../../agent-identity', () => ({
  attachAgentIdentity: async (agent: object) => ({ ...agent, name: 'Scout', handle: 'scout' }),
  agentPromptName: () => 'Scout',
}));
vi.mock('../../agent-availability', () => ({ agentOpensOn: async () => 'reachable' }));
vi.mock('../../notification-service', () => ({ sendNotification: vi.fn(async () => {}) }));
vi.mock('../../../socket', () => ({ getIO: () => null }));

import { closePostgres, connectPostgres, type ApiDatabase } from '../../../db/index';
import { createAgent } from '../../../db/agents/agentRepository';
import { insertAgentMemory, type NewAgentMemory } from '../../../db/agents/agentMemoryRepository';
import { agentMemories } from '../../../db/schema/agent-memories';
import { messages } from '../../../db/schema/chat';
import { runMemoryFollowUps } from '../memory-follow-ups';

/** The daily budgeted check-in a due memory turns into, against a REAL server. */

let db: ApiDatabase;
const NOW = new Date();
const HOUR = 60 * 60 * 1000;
const ago = (ms: number) => new Date(NOW.getTime() - ms);

beforeAll(() => {
  const connected = connectPostgres(process.env.DATABASE_URL);
  if (!connected) throw new Error('No test DB');
  db = connected;
});
afterAll(() => closePostgres());
// Every pass takes whatever is due, so each test starts with nothing due. Only due ones: other
// suites share this database.
beforeEach(() => db.delete(agentMemories).where(lte(agentMemories.followUpAt, new Date())));

async function gemie(grants: string[] = ['memory']) {
  const owner = randomUUID();
  const agent = await createAgent(db, {
    character: TEST_CHARACTER,
    identity: { source: 'oxy', oxyAccountId: randomUUID() },
    ownerOxyAccountId: owner,
    authorOxyUserId: owner,
    tagline: 'test',
    description: 'a study buddy',
    category: 'research',
    capabilityGrants: grants,
  });
  return { owner, agentId: agent._id };
}

const remember = (who: { owner: string; agentId: string }, over: Partial<NewAgentMemory> = {}) =>
  insertAgentMemory(db, {
    agentId: who.agentId,
    oxyUserId: who.owner,
    actorOxyAccountId: who.agentId,
    type: 'situation',
    content: 'Is studying this week',
    source: 'user_stated',
    followUpAt: ago(HOUR),
    ...over,
  });

const sentTo = (owner: string) => db.select().from(messages).where(eq(messages.oxyUserId, owner));
const reload = async (id: string) => {
  const [row] = await db.select().from(agentMemories).where(eq(agentMemories.id, id));
  if (!row) throw new Error('No such memory');
  return row;
};

describe('a due follow-up', () => {
  it('is offered once, as the gemie’s check-in, with the memory as data', async () => {
    const who = await gemie();
    const row = await remember(who);
    const write = vi.fn(async () => 'Need anything for your studies?');

    await runMemoryFollowUps(NOW, write);
    await runMemoryFollowUps(NOW, write);

    expect(write).toHaveBeenCalledTimes(1);
    expect(write.mock.calls[0]).toEqual([
      {
        oxyUserId: who.owner,
        prompt: expect.stringContaining('<memory>\nIs studying this week\n</memory>'),
      },
    ]);
    const sent = await sentTo(who.owner);
    expect(sent).toHaveLength(1);
    expect(sent[0]?.clientMessageId).toMatch(/^agent-push-/);
    expect((await reload(row.id)).followedUpAt).toEqual(NOW);
  });

  it('is never about anything sensitive, inferred, ended, replaced, future or in a channel', async () => {
    const who = await gemie();
    await remember(who, { sensitivity: 'health' });
    await remember(who, { source: 'inferred' });
    await remember(who, { validUntil: ago(HOUR) });
    await remember(who, { supersededAt: ago(HOUR) });
    await remember(who, { followUpAt: new Date(NOW.getTime() + HOUR) });
    await remember(who, { oxyUserId: `channel-binding:${randomUUID()}:1` });
    const write = vi.fn(async () => 'Hello');

    await runMemoryFollowUps(NOW, write);

    expect(write).not.toHaveBeenCalled();
  });

  it('waits while the person has left the gemie unanswered, spending nothing', async () => {
    const who = await gemie();
    await remember(who, { content: 'first' });
    await runMemoryFollowUps(NOW, async () => 'One');
    await remember(who, { content: 'second' });
    await runMemoryFollowUps(NOW, async () => 'Two');
    const third = await remember(who, { content: 'third' });
    const write = vi.fn(async () => 'Three');

    await runMemoryFollowUps(NOW, write);

    expect(write).not.toHaveBeenCalled();
    expect(await sentTo(who.owner)).toHaveLength(2);
    expect(await reload(third.id)).toMatchObject({
      followedUpAt: null,
      followUpAttemptedAt: NOW,
    });
  });

  it('sends one per person and gemie in a pass', async () => {
    const who = await gemie();
    await remember(who, { content: 'first' });
    await remember(who, { content: 'second' });

    await runMemoryFollowUps(NOW, async () => 'Hello');

    expect(await sentTo(who.owner)).toHaveLength(1);
  });

  it('is retried after a failure and dropped once it is days late', async () => {
    const who = await gemie();
    const row = await remember(who);
    await runMemoryFollowUps(NOW, async () => {
      throw new Error('inference down');
    });
    expect((await reload(row.id)).followedUpAt).toBeNull();
    expect(await sentTo(who.owner)).toHaveLength(0);

    const later = new Date(NOW.getTime() + 4 * 24 * HOUR);
    const write = vi.fn(async () => 'Too late');
    await runMemoryFollowUps(later, write);
    expect(write).not.toHaveBeenCalled();
    expect((await reload(row.id)).followedUpAt).toEqual(later);
  });

  it('sends nothing about a memory forgotten while the message was written', async () => {
    const who = await gemie();
    const row = await remember(who);

    await runMemoryFollowUps(NOW, async () => {
      await db.delete(agentMemories).where(eq(agentMemories.id, row.id));
      return 'Hello';
    });

    expect(await sentTo(who.owner)).toHaveLength(0);
  });

  it('is dropped for a gemie that no longer has memory', async () => {
    const who = await gemie([]);
    const row = await remember(who);
    const write = vi.fn(async () => 'Hello');

    await runMemoryFollowUps(NOW, write);

    expect(write).not.toHaveBeenCalled();
    expect((await reload(row.id)).followedUpAt).toEqual(NOW);
  });
});
