import { afterAll, beforeAll, expect, it } from 'vitest';
import { closePostgres, connectPostgres, type ApiDatabase } from '../../../../db/index.js';
import {
  deleteMessages,
  insertMessages,
  listMessages,
} from '../../../../db/chat/messageRepository.js';
import { appendRoomReply, roomRuntime } from '../runtime.js';
import { sharedMessagesOf } from '../../../shared-conversation.js';
import { memberMessages } from '../transcript.js';
import { processRoomStep, type RoomEngineDeps, type RoomJobData } from '../engine.js';
import { createLocalRoomLock } from '../lock.js';
import type { HydratedAgent } from '../../../agent-identity.js';

let db: ApiDatabase;
beforeAll(() => {
  const connected = connectPostgres(process.env.DATABASE_URL);
  if (!connected) throw new Error('Postgres test setup must supply DATABASE_URL');
  db = connected;
});
afterAll(() => closePostgres());

it('round-trips speaker IDs into the room context without trusting matching display names', async () => {
  const userId = 'room-attribution-user';
  const conversationId = 'room-attribution-conversation';
  await insertMessages(
    db,
    ['self', 'peer'].map((id, seq) => ({
      oxyUserId: userId,
      conversationId,
      clientMessageId: `room-attribution-${id}`,
      role: 'assistant',
      content: id === 'self' ? 'My answer' : 'Their answer',
      seq,
      agentInfo: { id, name: 'Alex', handle: id, color: null, character: null },
    })),
  );
  const rows = await roomRuntime().deps.loadTranscript(userId, conversationId);
  expect(rows.map((row) => row.agentId)).toEqual(['self', 'peer']);
  expect(await roomRuntime().deps.loadTranscript('another-user', conversationId)).toEqual([]);
  const history = memberMessages(
    rows.map((row) => ({
      role: row.role,
      content: row.content,
      agentInfo: { id: row.agentId ?? undefined, name: row.agentName ?? '' },
    })),
    'self',
  );
  expect(history[0]).toEqual({ role: 'assistant', content: 'My answer' });
  expect(history[1]?.role).toBe('user');
  expect(history[1]?.content).toContain('"agentId":"peer"');
  await deleteMessages(db, userId, conversationId);
});

it('keeps what a member drew on its reply, which a share shows under the lead’s rule', async () => {
  const userId = 'room-canvas-user';
  const conversationId = 'room-canvas-conversation';
  const drawn = {
    toolCallId: 'c1',
    toolName: 'canvas',
    state: 'result' as const,
    args: { type: 'markdown', title: 'Plan' },
    result: { type: 'markdown', title: 'Plan', data: { content: '# Plan' } },
  };
  const agentInfo = { id: 'a1', name: 'Scout', handle: 'scout', color: 'teal', character: null };
  await appendRoomReply(db, {
    userId,
    conversationId,
    clientMessageId: 'group-reply-p1-0',
    content: 'here is the plan',
    agentInfo,
    toolInvocations: [drawn],
  });

  const rows = await listMessages(db, userId, conversationId);
  expect(rows[0]?.toolInvocations).toEqual([drawn]);
  expect(sharedMessagesOf(rows)).toEqual([
    {
      role: 'assistant',
      content: 'here is the plan',
      agent: { id: 'a1', name: 'Scout', handle: 'scout', color: 'teal', character: null },
      artifacts: [{ id: 'c1', type: 'markdown', title: 'Plan', data: { content: '# Plan' } }],
    },
  ]);
  await deleteMessages(db, userId, conversationId);
});

it('reloads one cleared room reply after the same speaking job is delivered twice', async () => {
  const userId = 'room-clearance-retry-user';
  const conversationId = 'room-clearance-retry-conversation';
  const agentInfo = { id: 'scout', name: 'Scout', handle: 'scout', color: null, character: null };
  await insertMessages(db, [
    {
      oxyUserId: userId,
      conversationId,
      role: 'user',
      seq: 0,
      clientMessageId: 'question',
      content: 'When is the last shuttle?',
    },
  ]);
  const runtime = roomRuntime().deps;
  const triggerId = await runtime.latestPersonMessageId(userId, conversationId);
  if (!triggerId) throw new Error('Expected the stored room trigger');
  const contribution = 'The last shuttle departs at 17:55.';
  const queue: RoomJobData[] = [];
  let executions = 0;
  const ids: string[] = [];
  const deps: RoomEngineDeps = {
    ...runtime,
    lock: createLocalRoomLock(),
    select: async () => ({
      action: 'speak',
      agentId: agentInfo.id,
      reason: 'contribution',
      contribution,
      soleAddressee: false,
    }),
    enqueue: async (job) => {
      queue.push(job);
    },
    publish: (event) => {
      if (event.event === 'alia.agent_end' && typeof event.data.messageId === 'string') {
        ids.push(event.data.messageId);
      }
    },
    loadAgent: async () => ({ _id: agentInfo.id }) as HydratedAgent,
    runTurn: async ({ observer }) => {
      executions += 1;
      observer?.onTextDelta?.(contribution);
      return { response: contribution, tokensUsed: 0, creditsCharged: 0 };
    },
    storeReply: (reply) => appendRoomReply(db, reply),
  };
  await processRoomStep(
    {
      version: 3,
      phase: 'select',
      userId,
      conversationId,
      triggerId,
      roster: [{ info: agentInfo }],
      speakerId: '',
      handedByAgentId: null,
      pending: [],
      depth: 0,
      replies: 0,
      turns: 0,
      lastSpeakerId: null,
      surfaceApplicationId: null,
    },
    deps,
  );
  const speaking = queue.shift();
  if (!speaking) throw new Error('Expected the cleared speaking job');
  await processRoomStep(speaking, deps);
  await processRoomStep(speaking, deps);

  const replies = (await listMessages(db, userId, conversationId)).filter(
    ({ role }) => role === 'assistant',
  );
  expect(executions).toBe(1);
  expect(replies).toMatchObject([
    { clientMessageId: ids[0], content: contribution, agentInfoId: agentInfo.id },
  ]);
  expect(ids).toEqual([ids[0], ids[0]]);
  await deleteMessages(db, userId, conversationId);
});
