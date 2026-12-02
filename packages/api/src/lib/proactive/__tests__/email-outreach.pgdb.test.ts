import { randomUUID } from 'node:crypto';
import { and, eq } from 'drizzle-orm';
import { afterAll, afterEach, beforeAll, beforeEach, expect, it, vi } from 'vitest';
import { closePostgres, connectPostgres, type ApiDatabase } from '../../../db/index.js';
import { setUpTestDatabase, type TestDatabaseHandle } from '../../../db/testDatabase.js';
import { createConversation } from '../../../db/chat/conversationRepository.js';
import { createAgent, updateAgent } from '../../../db/agents/agentRepository.js';
import {
  addInboxItem,
  listInboxItems,
  upsertAgentSubscription,
} from '../../../db/agents/agentInboxRepository.js';
import {
  claimAutomationEvent,
  type NormalizedAutomationEventInput,
} from '../../../db/automation/automationDefinitionRepository.js';
import {
  claimEmailOutreach,
  EMAIL_OUTREACH_HORIZON_MS,
  EMAIL_RECOVERY_DELAY_MS,
  findEmailOutreach,
  settleEmailOutreach,
} from '../../../db/proactive/emailOutreachRepository.js';
import { acceptInboxWake, listAgentWork } from '../../../db/agents/agentWorkRepository.js';
import { createAgentSession } from '../../../db/agents/agentSessionRepository.js';
import { agentWorkItems } from '../../../db/schema/agent-work.js';
import { ALIA_GEMIE_ID } from '../../../domain/alia-gemie.js';
import { startAutonomousWork } from '../../agent/work.js';
import { automationEvents } from '../../../db/schema/agency.js';
import { TEST_CHARACTER } from '../../../db/__tests__/support/agent-character.js';
import {
  dispatchEventReportingFailure,
  reapStalledAutomationEvents,
  STALLED_AFTER_MS,
} from '../../automation-event-dispatch.js';

const h = vi.hoisted(() => ({
  classify: vi.fn(),
  notify: vi.fn(),
  queue: vi.fn(),
  postAlia: vi.fn(),
}));
vi.mock('../../agent-availability.js', () => ({ agentOpensOn: vi.fn(async () => 'reachable') }));
vi.mock('../../memory/user-memory-service.js', () => ({
  messageLanguageOf: vi.fn(async () => 'en'),
}));
vi.mock('../../inference/kaana-text.js', () => ({ generateTextViaKaana: h.classify }));
vi.mock('../../notification-service.js', () => ({ sendNotification: h.notify }));
vi.mock('../../wake-queue.js', () => ({ enqueueAgentWake: h.queue }));
vi.mock('../../agent/alia-outreach.js', () => ({
  aliaCheckInRefusal: vi.fn(),
  postAliaCheckIn: h.postAlia,
}));
vi.mock('../../automation-dispatcher.js', () => ({ dispatchStructuredAutomation: vi.fn() }));

let db: ApiDatabase;
let database: TestDatabaseHandle;
beforeAll(async () => {
  // Advancing the outage clock by a day must leave other suites' reaper fixtures alone.
  database = await setUpTestDatabase();
  const connected = connectPostgres(database.databaseUrl);
  if (!connected) throw new Error('Test database missing');
  db = connected;
});
afterAll(async () => {
  await closePostgres();
  await database?.drop();
});

beforeEach(() => {
  vi.useFakeTimers({ toFake: ['Date'] });
  h.classify.mockReset().mockResolvedValue('{"verdict":"important","category":"needs_reply"}');
  h.queue.mockReset().mockResolvedValue(undefined);
  h.postAlia.mockReset().mockResolvedValue({ posted: true, messageId: 'alert' });
  h.notify.mockClear();
});
afterEach(() => vi.useRealTimers());

async function subscribe(owner: string, bot = randomUUID(), accountId = owner) {
  const agent = await createAgent(db, {
    identity: { source: 'oxy', oxyAccountId: bot },
    ownerOxyAccountId: owner,
    authorOxyUserId: owner,
    character: TEST_CHARACTER,
    tagline: 'test',
    description: 'test',
    category: 'research',
    scheduleInterval: 60,
    isPublished: true,
  });
  await upsertAgentSubscription(db, {
    agentId: agent.id,
    ownerAccountId: owner,
    sourceAccountId: accountId,
    appId: 'inbox',
    eventType: 'new_email',
  });
  return agent;
}

async function seed(mailbox: 'owner' | 'agent' = 'owner') {
  const owner = randomUUID();
  const bot = randomUUID();
  const accountId = mailbox === 'owner' ? owner : bot;
  const agent = await subscribe(owner, bot, accountId);
  await createConversation(db, {
    oxyUserId: owner,
    conversationId: randomUUID(),
    source: 'app',
    title: 'Inbox',
    agentId: ALIA_GEMIE_ID,
  });
  const messageId = randomUUID();
  const event: NormalizedAutomationEventInput = {
    appId: 'inbox',
    eventType: 'new_email',
    eventId: randomUUID(),
    accountId,
    occurredAt: new Date(),
    resource: {
      appId: 'inbox',
      resourceType: 'mailbox',
      effectiveAccountId: accountId,
      resourceId: 'mailbox',
    },
    data: { messageId, subject: 'Confirm the appointment' },
  };
  expect(await claimAutomationEvent(db, event)).toBe(true);
  return { agent, event, owner, messageId };
}

function statusOf(event: NormalizedAutomationEventInput) {
  return db
    .select()
    .from(automationEvents)
    .where(
      and(eq(automationEvents.appId, event.appId), eq(automationEvents.eventId, event.eventId)),
    )
    .then(([row]) => row);
}

function advance(ms: number) {
  vi.setSystemTime(new Date(Date.now() + ms));
}

async function queueSession(agentId: string, owner: string) {
  expect(await acceptInboxWake(db, agentId, new Date(), () => 'Email workload')).toEqual({
    kind: 'accepted',
  });
  const [work] = await listAgentWork(db, agentId);
  const session = await createAgentSession(db, {
    agentId,
    oxyUserId: owner,
    workItemId: work.id,
    task: 'Email workload',
    status: 'queued',
  });
  await db
    .update(agentWorkItems)
    .set({ status: 'running', sessionId: session.id })
    .where(eq(agentWorkItems.id, work.id));
  return session;
}

it('recovers a worker that died after claiming an email and fences its old attempt', async () => {
  const { agent, event, owner, messageId } = await seed('agent');
  const acquired = await claimEmailOutreach(db, {
    mailboxAccountId: event.accountId,
    messageId,
    oxyUserId: owner,
    agentId: agent.id,
    wakeSubscriber: true,
  });
  if (acquired.kind !== 'claimed') throw new Error('Expected to acquire the email lease');

  advance(STALLED_AFTER_MS + 1_000);
  await reapStalledAutomationEvents();
  await settleEmailOutreach(db, acquired.claim, { verdict: 'failed' });
  expect(await findEmailOutreach(db, event.accountId, messageId)).toMatchObject({
    verdict: 'pending',
    reason: 'queued:needs_reply',
  });
  expect(h.queue).toHaveBeenCalledExactlyOnceWith(agent.id, expect.any(Number));
  const session = await queueSession(agent.id, owner);
  expect(await startAutonomousWork(session.id, agent.id)).toBe(true);
  await updateAgent(db, agent.id, { status: 'idle' });
  advance(STALLED_AFTER_MS + 1_000);
  await reapStalledAutomationEvents();
  expect(await statusOf(event)).toMatchObject({ status: 'processed' });
  expect(await findEmailOutreach(db, event.accountId, messageId)).toMatchObject({
    verdict: 'important',
    reason: 'needs_reply',
  });
  expect(h.postAlia).not.toHaveBeenCalled();
});

it('recovers from a short classifier outage and deduplicates replayed emails', async () => {
  const { agent, event, messageId, owner } = await seed();
  h.classify.mockRejectedValueOnce(new Error('utility provider unavailable'));
  await dispatchEventReportingFailure(event);
  expect(await statusOf(event)).toMatchObject({ status: 'received', attempts: 0 });
  expect(await findEmailOutreach(db, event.accountId, messageId)).toMatchObject({
    verdict: 'pending',
    reason: 'deferred:subscriber:1',
  });
  expect(h.queue).not.toHaveBeenCalled();
  expect(h.notify).not.toHaveBeenCalled();
  advance(STALLED_AFTER_MS + 1_000);
  await reapStalledAutomationEvents();
  const session = await queueSession(agent.id, owner);
  expect(await startAutonomousWork(session.id, agent.id)).toBe(true);
  const duplicate = { ...event, eventId: randomUUID() };
  expect(await claimAutomationEvent(db, duplicate)).toBe(true);
  await dispatchEventReportingFailure(duplicate);

  expect(await statusOf(duplicate)).toMatchObject({ status: 'processed' });
  expect(await findEmailOutreach(db, event.accountId, messageId)).toMatchObject({
    verdict: 'important',
  });
  expect(h.classify).toHaveBeenCalledTimes(2);
  expect(h.postAlia).not.toHaveBeenCalled();
  expect(h.queue).toHaveBeenCalledTimes(1);
  expect(await listInboxItems(db, agent.id)).toEqual([
    expect.objectContaining({ summary: expect.objectContaining({ messageId, mailbox: 'owner' }) }),
  ]);
});

it('replays a partial inbox handoff with the same inbox item when Redis recovers', async () => {
  const { agent, event, messageId, owner } = await seed();
  h.queue.mockRejectedValueOnce(new Error('queue connection closed'));
  await dispatchEventReportingFailure(event);
  expect(await listInboxItems(db, agent.id)).toHaveLength(1);
  expect(await findEmailOutreach(db, event.accountId, messageId)).toMatchObject({
    verdict: 'pending',
    reason: 'queued:needs_reply',
  });

  advance(STALLED_AFTER_MS + 1_000);
  await reapStalledAutomationEvents();
  expect(h.queue).toHaveBeenCalledTimes(2);
  expect(await listInboxItems(db, agent.id)).toHaveLength(1);
  const session = await queueSession(agent.id, owner);
  expect(await startAutonomousWork(session.id, agent.id)).toBe(true);
  advance(STALLED_AFTER_MS + 1_000);
  await reapStalledAutomationEvents();
  expect(await statusOf(event)).toMatchObject({ status: 'processed' });
});

it('retries through a day-long outage, surfaces one recoverable failure, then wakes on recovery', async () => {
  const { agent, event, owner, messageId } = await seed('agent');
  h.classify.mockRejectedValue(new Error('utility provider unavailable'));
  await dispatchEventReportingFailure(event);

  // The old implementation stopped on the fifth call. Cross that point using the durable schedule.
  for (let i = 0; i < 13; i++) {
    const current = await statusOf(event);
    expect(current).toMatchObject({
      status: 'received',
      attempts: 0,
      retryAfter: expect.any(Date),
    });
    const retry = current.retryAfter;
    if (!retry) throw new Error('Expected a retry timestamp');
    expect(retry.getTime() - Date.now()).toBeLessThanOrEqual(EMAIL_RECOVERY_DELAY_MS);
    vi.setSystemTime(new Date(retry.getTime() + 1_000));
    await reapStalledAutomationEvents();
  }
  expect(h.classify).toHaveBeenCalledTimes(14);
  expect(h.postAlia).not.toHaveBeenCalled();
  expect(await findEmailOutreach(db, event.accountId, messageId)).toMatchObject({
    verdict: 'pending',
  });

  vi.setSystemTime(new Date(event.occurredAt.getTime() + EMAIL_OUTREACH_HORIZON_MS + 60_000));
  await reapStalledAutomationEvents();
  expect(await findEmailOutreach(db, event.accountId, messageId)).toMatchObject({
    verdict: 'failed',
    reason: 'classification_unavailable',
    postedMessageId: 'alert',
  });
  expect(h.postAlia).toHaveBeenCalledExactlyOnceWith(
    expect.objectContaining({
      oxyUserId: owner,
      deliveryFailure: true,
      data: { kind: 'email_review_delayed', emailId: messageId },
    }),
  );
  advance(EMAIL_RECOVERY_DELAY_MS + 1_000);
  await reapStalledAutomationEvents();
  expect(h.postAlia).toHaveBeenCalledTimes(1);
  h.classify.mockResolvedValue('{"verdict":"important","category":"needs_reply"}');
  advance(EMAIL_RECOVERY_DELAY_MS + 1_000);
  await reapStalledAutomationEvents();
  expect(h.postAlia).toHaveBeenCalledTimes(1);
  expect(h.queue).toHaveBeenCalledExactlyOnceWith(agent.id, expect.any(Number));
  const session = await queueSession(agent.id, owner);
  expect(await startAutonomousWork(session.id, agent.id)).toBe(true);
  advance(STALLED_AFTER_MS + 1_000);
  await reapStalledAutomationEvents();
  expect(await statusOf(event)).toMatchObject({ status: 'processed' });
  expect(await findEmailOutreach(db, event.accountId, messageId)).toMatchObject({
    verdict: 'important',
    postedMessageId: 'alert',
  });
});

it.each([
  { label: 'attention off', patch: { scheduleInterval: null } },
  { label: 'paused', patch: { status: 'idle' as const } },
  { label: 'unpublished', patch: { isPublished: false } },
])('falls back to Alia when the subscriber is $label', async ({ patch }) => {
  const { agent, event, owner, messageId } = await seed();
  await updateAgent(db, agent.id, patch);
  await Promise.all([dispatchEventReportingFailure(event), dispatchEventReportingFailure(event)]);
  expect(h.queue).not.toHaveBeenCalled();
  expect(h.postAlia).toHaveBeenCalledExactlyOnceWith(expect.objectContaining({ oxyUserId: owner }));
  expect(await findEmailOutreach(db, event.accountId, messageId)).toMatchObject({
    agentId: ALIA_GEMIE_ID,
    verdict: 'important',
  });
  expect(await listInboxItems(db, agent.id)).toEqual([]);
});

it.each([false, true])(
  'reroutes once if the original subscriber pauses before run start (other subscriber: %s)',
  async (hasReplacement) => {
    const { agent, event, owner, messageId } = await seed();
    await dispatchEventReportingFailure(event);
    await addInboxItem(db, {
      agentId: agent.id,
      ownerAccountId: owner,
      appId: 'calendar',
      eventType: 'reminder',
      dedupeKey: 'calendar:event',
      summary: { title: 'Meeting' },
    });
    const session = await queueSession(agent.id, owner);
    const replacement = hasReplacement ? await subscribe(owner) : null;
    await updateAgent(db, agent.id, { status: 'idle' });
    expect(await startAutonomousWork(session.id, agent.id)).toBe(false);

    advance(STALLED_AFTER_MS + 1_000);
    await Promise.all([reapStalledAutomationEvents(), reapStalledAutomationEvents()]);
    expect(await listInboxItems(db, agent.id)).toEqual([
      expect.objectContaining({
        appId: 'calendar',
        status: 'pending',
        summary: { title: 'Meeting' },
      }),
    ]);
    expect((await listAgentWork(db, agent.id))[0]).toMatchObject({ status: 'cancelled' });
    expect(h.classify).toHaveBeenCalledTimes(1);
    if (replacement) {
      expect(h.postAlia).not.toHaveBeenCalled();
      expect(await listInboxItems(db, replacement.id)).toHaveLength(1);
      expect(h.queue.mock.calls.filter(([id]) => id === replacement.id)).toHaveLength(1);
      const nextSession = await queueSession(replacement.id, owner);
      expect(await startAutonomousWork(nextSession.id, replacement.id)).toBe(true);
    } else {
      expect(h.postAlia).toHaveBeenCalledExactlyOnceWith(
        expect.objectContaining({ oxyUserId: owner }),
      );
    }
    advance(STALLED_AFTER_MS + 1_000);
    await reapStalledAutomationEvents();
    expect(await statusOf(event)).toMatchObject({ status: 'processed' });
    expect(await findEmailOutreach(db, event.accountId, messageId)).toMatchObject({
      verdict: 'important',
      agentId: replacement?.id ?? ALIA_GEMIE_ID,
    });
  },
);
