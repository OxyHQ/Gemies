import { randomUUID } from 'node:crypto';
import { eq } from 'drizzle-orm';
import { afterAll, beforeAll, expect, it } from 'vitest';
import { closePostgres, connectPostgres, type ApiDatabase } from '../index';
import { createAgent } from '../agents/agentRepository';
import {
  findHeartbeatState,
  addInboxItem,
  countPendingInboxItems,
  listPendingInboxWakes,
  listInboxItems,
} from '../agents/agentInboxRepository';
import {
  acceptInboxWake,
  addAgentFollowUp,
  listAgentWork,
  readAgentWorkState,
} from '../agents/agentWorkRepository';
import { agentWorkItems } from '../schema/agent-work';
import { agents } from '../schema/agents';
import { createAgentSession } from '../agents/agentSessionRepository';
import { TEST_CHARACTER } from './support/agent-character';

let db: ApiDatabase;
const now = new Date();
beforeAll(() => {
  const connected = connectPostgres(process.env.DATABASE_URL);
  if (!connected) throw new Error('Test database missing');
  db = connected;
});
afterAll(() => closePostgres());

/** `attention: false` is the gemie's attention turned off: the owner's off switch for its work. */
async function setup(attention = true, interval = 5) {
  const owner = randomUUID();
  const agent = await createAgent(db, {
    identity: { source: 'oxy', oxyAccountId: randomUUID() },
    ownerOxyAccountId: owner,
    authorOxyUserId: owner,
    character: TEST_CHARACTER,
    tagline: 'test',
    description: 'test',
    category: 'research',
    scheduleInterval: interval,
  });
  if (!attention)
    await db.update(agents).set({ scheduleInterval: null }).where(eq(agents.id, agent.id));
  await addInboxItem(db, {
    agentId: agent.id,
    ownerAccountId: owner,
    appId: 'inbox',
    eventType: 'new_email',
    dedupeKey: randomUUID(),
    summary: { subject: 'a message' },
    now,
  });
  expect((await listPendingInboxWakes(db, now)).includes(agent.id)).toBe(attention);
  return { agent, owner };
}

it('rolls back acknowledgement and heartbeat time when work creation fails', async () => {
  const { agent } = await setup();
  await expect(
    acceptInboxWake(db, agent.id, now, () => {
      throw new Error('render failed');
    }),
  ).rejects.toThrow('render failed');
  expect(await countPendingInboxItems(db, agent.id)).toBe(1);
  expect((await findHeartbeatState(db, agent.id))?.lastHeartbeatAt).toBeNull();
  expect(await listAgentWork(db, agent.id)).toHaveLength(0);
});

it('two replicas create exactly one durable batch and acknowledge its events', async () => {
  const { agent } = await setup();
  expect(
    (
      await Promise.all([
        acceptInboxWake(db, agent.id, now, () => 'work'),
        acceptInboxWake(db, agent.id, now, () => 'work'),
      ])
    ).filter((result) => result.kind === 'accepted'),
  ).toHaveLength(1);
  expect(await countPendingInboxItems(db, agent.id)).toBe(0);
  expect(await listAgentWork(db, agent.id)).toHaveLength(1);
});

it('leaves events pending while the gemie’s attention is off', async () => {
  const { agent } = await setup(false);
  expect(await acceptInboxWake(db, agent.id, now, () => 'work')).toEqual({ kind: 'idle' });
  expect(await countPendingInboxItems(db, agent.id)).toBe(1);
});

it('does not stack another heartbeat while the first execution is running', async () => {
  const { agent, owner } = await setup();
  await acceptInboxWake(db, agent.id, now, () => 'work');
  await db
    .update(agentWorkItems)
    .set({ status: 'running' })
    .where(eq(agentWorkItems.agentId, agent.id));
  await addInboxItem(db, {
    agentId: agent.id,
    ownerAccountId: owner,
    appId: 'inbox',
    eventType: 'new_email',
    dedupeKey: randomUUID(),
    summary: {},
    now,
  });
  const later = new Date(now.getTime() + 10_000);
  expect(await acceptInboxWake(db, agent.id, later, () => 'work')).toEqual({ kind: 'busy' });
  expect(await countPendingInboxItems(db, agent.id)).toBe(1);

  await db
    .update(agentWorkItems)
    .set({ status: 'completed' })
    .where(eq(agentWorkItems.agentId, agent.id));
  expect(await acceptInboxWake(db, agent.id, later, () => 'work')).toEqual({ kind: 'accepted' });
  expect(await countPendingInboxItems(db, agent.id)).toBe(0);
});

it('gives existing interval-60 gemies four wakes and exposes the next slot for capped work', async () => {
  const { agent, owner } = await setup(true, 60);
  const addedAt = new Date(now.getTime() + 30_000);
  for (const offset of [0, 10_000, 20_000, 30_000]) {
    const at = new Date(now.getTime() + offset);
    expect(await acceptInboxWake(db, agent.id, at, () => 'work')).toEqual({ kind: 'accepted' });
    await db
      .update(agentWorkItems)
      .set({ status: 'completed' })
      .where(eq(agentWorkItems.agentId, agent.id));
    await addInboxItem(db, {
      agentId: agent.id,
      ownerAccountId: owner,
      appId: 'inbox',
      eventType: 'new_email',
      dedupeKey: randomUUID(),
      summary: {},
      now: at,
    });
  }
  const retryAt = new Date(now.getTime() + 3_600_000);
  expect(await acceptInboxWake(db, agent.id, addedAt, () => 'work')).toEqual({
    kind: 'capped',
    retryAt,
  });
  expect(await countPendingInboxItems(db, agent.id)).toBe(1);
  expect(await readAgentWorkState(db, agent.id, addedAt)).toEqual({
    state: 'scheduled',
    reason: 'wake_budget',
    nextWakeAt: retryAt.toISOString(),
  });
  expect(
    await acceptInboxWake(db, agent.id, new Date(retryAt.getTime() - 1), () => 'work'),
  ).toEqual({
    kind: 'capped',
    retryAt,
  });
  expect(await acceptInboxWake(db, agent.id, retryAt, () => 'work')).toEqual({ kind: 'accepted' });
});

it('stores a bounded UTF-8 projection, not a character-count approximation', async () => {
  const { agent, owner } = await setup();
  await addInboxItem(db, {
    agentId: agent.id,
    ownerAccountId: owner,
    appId: 'inbox',
    eventType: 'new_email',
    dedupeKey: randomUUID(),
    summary: { subject: '🌍'.repeat(900), from: 'sender' },
    now,
  });
  for (const row of await listInboxItems(db, agent.id))
    expect(Buffer.byteLength(JSON.stringify(row.summary))).toBeLessThanOrEqual(2048);
});

it('a continuation keeps its original requester and deduplicates a tool replay', async () => {
  const { agent, owner } = await setup();
  const source = await createAgentSession(db, {
    agentId: agent.id,
    oxyUserId: owner,
    task: 'original',
  });
  const input = {
    agentId: agent.id,
    ownerAccountId: owner,
    sourceSessionId: source.id,
    at: new Date(now.getTime() + 60000),
    note: 'Continue tomorrow',
  };
  const [a, b] = await Promise.all([addAgentFollowUp(db, input), addAgentFollowUp(db, input)]);
  expect(a?.id).toBe(b?.id);
  expect(a?.ownerAccountId).toBe(owner);
  expect(a?.rootId).toBe(source.id);
  expect(await addAgentFollowUp(db, { ...input, ownerAccountId: 'someone-else' })).toBeNull();
});
