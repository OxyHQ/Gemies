import { randomUUID } from 'node:crypto';
import { and, eq } from 'drizzle-orm';
import { afterAll, afterEach, beforeAll, beforeEach, expect, it, vi } from 'vitest';
import { closePostgres, connectPostgres, type ApiDatabase } from '../../../db/index.js';
import { createAgent } from '../../../db/agents/agentRepository.js';
import {
  listInboxItems,
  upsertAgentSubscription,
} from '../../../db/agents/agentInboxRepository.js';
import {
  claimAutomationEvent,
  type NormalizedAutomationEventInput,
} from '../../../db/automation/automationDefinitionRepository.js';
import {
  claimEmailOutreach,
  findEmailOutreach,
  settleEmailOutreach,
} from '../../../db/proactive/emailOutreachRepository.js';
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
vi.mock('../../inference/kaana-text.js', () => ({ generateTextViaKaana: h.classify }));
vi.mock('../../notification-service.js', () => ({ sendNotification: h.notify }));
vi.mock('../../wake-queue.js', () => ({ enqueueAgentWake: h.queue }));
vi.mock('../../agent/alia-outreach.js', () => ({
  aliaCheckInRefusal: vi.fn(),
  postAliaCheckIn: h.postAlia,
}));
vi.mock('../../automation-dispatcher.js', () => ({ dispatchStructuredAutomation: vi.fn() }));

let db: ApiDatabase;
beforeAll(() => {
  const connected = connectPostgres(process.env.DATABASE_URL);
  if (!connected) throw new Error('Test database missing');
  db = connected;
});
afterAll(() => closePostgres());

beforeEach(() => {
  vi.useFakeTimers({ toFake: ['Date'] });
  h.classify.mockReset().mockResolvedValue('{"verdict":"important","category":"needs_reply"}');
  h.queue.mockReset().mockResolvedValue(undefined);
  h.postAlia.mockClear();
  h.notify.mockClear();
});
afterEach(() => vi.useRealTimers());

async function seed(mailbox: 'owner' | 'agent' = 'owner') {
  const owner = randomUUID();
  const bot = randomUUID();
  const agent = await createAgent(db, {
    identity: { source: 'oxy', oxyAccountId: bot },
    ownerOxyAccountId: owner,
    authorOxyUserId: owner,
    character: TEST_CHARACTER,
    tagline: 'test',
    description: 'test',
    category: 'research',
    scheduleInterval: 15,
    isPublished: true,
  });
  const accountId = mailbox === 'owner' ? owner : bot;
  await upsertAgentSubscription(db, {
    agentId: agent.id,
    ownerAccountId: owner,
    sourceAccountId: accountId,
    appId: 'inbox',
    eventType: 'new_email',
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
  expect(await statusOf(event)).toMatchObject({ status: 'processed' });
  expect(await findEmailOutreach(db, event.accountId, messageId)).toMatchObject({
    attempts: 2,
    verdict: 'important',
  });
  expect(h.queue).toHaveBeenCalledExactlyOnceWith(agent.id, expect.any(Number));
  expect(h.postAlia).not.toHaveBeenCalled();
});

it('recovers from a classifier outage without routing a duplicate or posting an Alia alert', async () => {
  const { agent, event, messageId } = await seed();
  h.classify.mockRejectedValueOnce(new Error('utility provider unavailable'));
  await dispatchEventReportingFailure(event);
  expect(await statusOf(event)).toMatchObject({ status: 'received', attempts: 1 });
  expect(await findEmailOutreach(db, event.accountId, messageId)).toMatchObject({
    verdict: 'pending',
    attempts: 1,
    availableAt: expect.any(Date),
  });
  expect(h.queue).not.toHaveBeenCalled();
  expect(h.notify).not.toHaveBeenCalled();
  advance(STALLED_AFTER_MS + 1_000);
  await reapStalledAutomationEvents();
  const duplicate = { ...event, eventId: randomUUID() };
  expect(await claimAutomationEvent(db, duplicate)).toBe(true);
  await dispatchEventReportingFailure(duplicate);

  expect(await statusOf(event)).toMatchObject({ status: 'processed' });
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
  const { agent, event, messageId } = await seed();
  h.queue.mockRejectedValueOnce(new Error('queue connection closed'));
  await dispatchEventReportingFailure(event);
  expect(await listInboxItems(db, agent.id)).toHaveLength(1);
  expect(await findEmailOutreach(db, event.accountId, messageId)).toMatchObject({
    verdict: 'pending',
  });

  advance(STALLED_AFTER_MS + 1_000);
  await reapStalledAutomationEvents();
  expect(h.queue).toHaveBeenCalledTimes(2);
  expect(await listInboxItems(db, agent.id)).toHaveLength(1);
  expect(await statusOf(event)).toMatchObject({ status: 'processed' });
});
