import { randomUUID } from 'node:crypto';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { and, eq, sql } from 'drizzle-orm';
import { closePostgres, connectPostgres, type ApiDatabase } from '../../../db/index';
import { setUpTestDatabase, type TestDatabaseHandle } from '../../../db/testDatabase';
import {
  claimDueUsageLimitWait,
  saveUsageLimitWait,
} from '../../../db/chat/usageLimitWaitRepository';
import { markConversationActive } from '../../chat/activity';
import { apiKeyUsage } from '../../../db/schema/telemetry';
import { usageLimitWaits } from '../../../db/schema/usage-limit-waits';
import { appendConversationMessages } from '../../conversation-saver';
import { listRecentTurns } from '../../../db/chat/messageRepository';

/**
 * A usage-limited turn against a real Postgres: the reset time is stored, and the resume worker
 * answers it once when it arrives. The gemie's turn itself and its account are doubled.
 */

const state = vi.hoisted(() => ({
  autoResume: true,
  window: null as { exhausted: boolean; resetsAt: Date } | null,
  reachable: true,
  run: vi.fn(),
  notify: vi.fn(async () => undefined),
}));
vi.mock('../config.js', () => ({ usageLimitAutoResumeEnabled: () => state.autoResume }));
vi.mock('../../tools/agent-turn.js', () => ({ runAgentTurn: state.run }));
vi.mock('../../agent-account.js', () => ({
  loadUnattendedTurnAgent: async (_db: unknown, input: { agentId: string }) =>
    state.reachable
      ? { kind: 'agent', agent: { id: input.agentId, _id: input.agentId } }
      : { kind: 'unavailable', reason: 'out_of_reach' },
}));
vi.mock('../../external-agents/turn.js', () => ({ isExternalAgent: async () => false }));
vi.mock('../../chat/turn-admission.js', () => ({ usageWindowFor: async () => state.window }));
vi.mock('../../product-credit-access.js', () => ({
  productCreditSnapshotOrNone: async () => undefined,
  readConfiguredProductCreditSnapshotForService: async () => undefined,
}));
vi.mock('../../notification-service.js', () => ({ sendNotification: state.notify }));
vi.mock('../../realtime/conversations.js', () => ({ publishConversation: vi.fn() }));

import { noteUsageLimit, releaseUsageLimitWait, type LimitedTurn } from '../record';
import { drainUsageLimitWaits } from '../worker';

let db: ApiDatabase;
let database: TestDatabaseHandle;

beforeAll(async () => {
  database = await setUpTestDatabase();
  const connected = connectPostgres(database.databaseUrl);
  if (!connected) throw new Error("could not connect to this file's throwaway database");
  db = connected;
}, 120_000);

beforeEach(() => {
  state.autoResume = true;
  state.window = null;
  state.reachable = true;
  state.run.mockReset();
  state.run.mockResolvedValue({
    response: 'Here is your answer',
    tokensUsed: 30,
    creditsCharged: 2,
  });
  state.notify.mockClear();
});

afterEach(async () => {
  await db.execute(sql`truncate ${usageLimitWaits}`);
});

afterAll(async () => {
  await closePostgres();
  await database.drop();
});

function limitedTurn(overrides: Partial<LimitedTurn> = {}): LimitedTurn {
  const id = randomUUID();
  return {
    oxyUserId: `user-${id}`,
    conversationId: `conversation-${id}`,
    agentId: 'agent-1',
    assistantMessageId: `reply-${id}`,
    messages: [{ id: `message-${id}`, role: 'user', content: 'What is the plan?' }],
    source: 'plan_window',
    resetsAt: new Date(Date.now() + 3_600_000),
    shape: {
      stream: true,
      deepResearch: false,
      voice: false,
      personalization: true,
      boundToRequest: false,
    },
    ...overrides,
  };
}

const waitOf = async (turn: LimitedTurn) =>
  (
    await db
      .select()
      .from(usageLimitWaits)
      .where(
        and(
          eq(usageLimitWaits.oxyUserId, turn.oxyUserId),
          eq(usageLimitWaits.conversationId, turn.conversationId as string),
        ),
      )
  )[0];

const thread = (turn: LimitedTurn) =>
  listRecentTurns(db, turn.oxyUserId, turn.conversationId as string, 10);

/** Move the stored reset into the past: the time it names has arrived. */
const arrive = () =>
  db.execute(sql`update ${usageLimitWaits} set reset_at = now() - interval '1 second'`);

describe('recording a usage limit', () => {
  it('stores the reset time and the awaiting message', async () => {
    const turn = limitedTurn();
    expect(await noteUsageLimit(turn)).toEqual({
      resetsAt: turn.resetsAt.toISOString(),
      autoResume: true,
    });
    expect(await waitOf(turn)).toMatchObject({
      state: 'waiting',
      source: 'plan_window',
      resetAt: turn.resetsAt,
      autoResume: true,
    });
    expect(await thread(turn)).toEqual([{ role: 'user', content: 'What is the plan?' }]);
  });

  it('with the switch off stores the reset time only', async () => {
    state.autoResume = false;
    const turn = limitedTurn();
    expect((await noteUsageLimit(turn)).autoResume).toBe(false);
    expect(await waitOf(turn)).toMatchObject({
      resetAt: turn.resetsAt,
      autoResume: false,
      userMessageId: null,
    });
    expect(await thread(turn)).toEqual([]);
  });

  it('never promises to resume a gemie that cannot answer with nobody present', async () => {
    state.reachable = false;
    expect((await noteUsageLimit(limitedTurn())).autoResume).toBe(false);
  });

  it.each([
    ['a turn that produced output', { shape: undefined }],
    ['a message with attachments', { messages: [{ id: 'm', role: 'user', content: [{}] }] }],
    ['a message the client did not name', { messages: [{ role: 'user', content: 'hi' }] }],
  ])('never promises to resume %s', async (_name, overrides) => {
    const turn = limitedTurn(overrides as Partial<LimitedTurn>);
    expect((await noteUsageLimit(turn)).autoResume).toBe(false);
    expect((await waitOf(turn))?.autoResume).toBe(false);
  });
});

describe('resuming at the reset', () => {
  it('answers once when the time arrives, and not before or after', async () => {
    const turn = limitedTurn();
    await noteUsageLimit(turn);
    expect((await drainUsageLimitWaits(db)).resumed).toBe(0);
    expect(state.run).not.toHaveBeenCalled();

    await arrive();
    expect((await drainUsageLimitWaits(db)).resumed).toBe(1);
    expect(await drainUsageLimitWaits(db)).toEqual({
      resumed: 0,
      failed: 0,
      superseded: 0,
      deferred: 0,
    });
    expect(state.run).toHaveBeenCalledTimes(1);
    expect(state.run.mock.calls[0][0]).toMatchObject({
      task: 'What is the plan?',
      payerOxyUserId: turn.oxyUserId,
      person: { oxyUserId: turn.oxyUserId, isDirectSession: false },
    });
    expect(await thread(turn)).toEqual([
      { role: 'user', content: 'What is the plan?' },
      { role: 'assistant', content: 'Here is your answer' },
    ]);
    expect((await waitOf(turn))?.state).toBe('resumed');
    expect(
      await db.select().from(apiKeyUsage).where(eq(apiKeyUsage.oxyUserId, turn.oxyUserId)),
    ).toMatchObject([{ creditsUsed: 2, tokensUsed: 30 }]);
    expect(state.notify).toHaveBeenCalledTimes(1);
  });

  it('runs a wait once however many instances race for it', async () => {
    const turn = limitedTurn();
    await noteUsageLimit(turn);
    await arrive();
    const results = await Promise.all(
      Array.from({ length: 4 }, (_, i) => drainUsageLimitWaits(db, { leaseOwner: `task-${i}` })),
    );
    expect(results.reduce((total, result) => total + result.resumed, 0)).toBe(1);
    expect(state.run).toHaveBeenCalledTimes(1);
    expect(await thread(turn)).toHaveLength(2);
  });

  it('claims one wait at a time, leaving the other due ones to other instances', async () => {
    await noteUsageLimit(limitedTurn());
    await noteUsageLimit(limitedTurn());
    await arrive();
    expect(await claimDueUsageLimitWait(db, 'task-a')).toBeDefined();
    const states = (await db.select().from(usageLimitWaits)).map((wait) => wait.state);
    expect(states.sort()).toEqual(['resuming', 'waiting']);
  });

  it('claims nothing while the switch is off', async () => {
    await noteUsageLimit(limitedTurn());
    await arrive();
    state.autoResume = false;
    expect((await drainUsageLimitWaits(db)).resumed).toBe(0);
    expect(state.run).not.toHaveBeenCalled();
    expect((await db.select().from(usageLimitWaits))[0]?.state).toBe('waiting');
  });

  it('leaves a conversation the person has since sent to', async () => {
    const released = limitedTurn();
    const moved = limitedTurn();
    await noteUsageLimit(released);
    await noteUsageLimit(moved);
    await releaseUsageLimitWait(released.oxyUserId, released.conversationId as string);
    // A later message stored by another path, with no release.
    await appendConversationMessages({
      userId: moved.oxyUserId,
      conversationId: moved.conversationId as string,
      agentId: moved.agentId,
      titleOnInsert: 'Later',
      messages: [{ id: randomUUID(), role: 'user', content: 'Never mind' }],
    });
    await arrive();
    expect((await drainUsageLimitWaits(db)).superseded).toBe(1);
    expect(state.run).not.toHaveBeenCalled();
    expect((await waitOf(released))?.state).toBe('superseded');
    expect((await waitOf(moved))?.state).toBe('superseded');
  });

  it('waits again while the window is still spent, and while the conversation is busy', async () => {
    const spent = limitedTurn();
    await noteUsageLimit(spent);
    await arrive();
    const next = new Date(Date.now() + 600_000);
    state.window = { exhausted: true, resetsAt: next };
    expect((await drainUsageLimitWaits(db)).deferred).toBe(1);
    expect(await waitOf(spent)).toMatchObject({ state: 'waiting', resetAt: next });

    state.window = null;
    await arrive();
    await markConversationActive(spent.oxyUserId, spent.conversationId as string, 'live-turn');
    expect((await drainUsageLimitWaits(db)).deferred).toBe(1);
    expect(state.run).not.toHaveBeenCalled();
  });

  it('does not run a failed or abandoned resume again, and says so', async () => {
    state.run.mockResolvedValue({
      response: '',
      tokensUsed: 0,
      creditsCharged: 0,
      error: 'Not enough credits for this turn',
    });
    const failed = limitedTurn();
    await noteUsageLimit(failed);
    await arrive();
    expect((await drainUsageLimitWaits(db)).failed).toBe(1);
    expect((await drainUsageLimitWaits(db)).failed).toBe(0);

    // A worker that died holding its claim.
    await saveUsageLimitWait(db, {
      oxyUserId: 'abandoned-user',
      conversationId: 'abandoned-conversation',
      agentId: 'agent-1',
      userMessageId: 'message',
      assistantMessageId: null,
      source: 'provider',
      resetAt: new Date(Date.now() - 1000),
      autoResume: true,
    });
    expect(await claimDueUsageLimitWait(db, 'dead-task', 1)).toBeDefined();
    await new Promise((resolve) => setTimeout(resolve, 20));
    state.notify.mockClear();
    expect((await drainUsageLimitWaits(db)).failed).toBe(1);
    expect(state.run).toHaveBeenCalledTimes(1);
    expect(state.notify).toHaveBeenCalledTimes(1);
  });
});
