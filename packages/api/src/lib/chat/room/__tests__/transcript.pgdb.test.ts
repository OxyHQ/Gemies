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
import { upsertConversation } from '../../../../db/chat/conversationRepository.js';
import { ROOM_GEMIE_ID } from '../../../../domain/alia-gemie.js';
import { replyIdOf } from '../engine.js';
import {
  createTurnToolExecution,
  journalTurnTools,
  toolArgumentFingerprint,
} from '../../../tools/turn-tool-journal.js';
import { openRoomToolJournal } from '../../../../db/chat/roomRepository.js';
import { declareReadOnly } from '../../../agent/tool-effects.js';
import { wrapToolsWithTruncation } from '../../../tools/result-truncation.js';
import { z } from 'zod';
import { tool } from 'ai';
import { vi } from 'vitest';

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

it('cannot begin a reserved first effect once a newer person message has landed', async () => {
  const userId = 'room-tool-superseded-user';
  const conversationId = 'room-tool-superseded-conversation';
  await upsertConversation(db, {
    oxyUserId: userId,
    conversationId,
    agentId: ROOM_GEMIE_ID,
    titleOnInsert: 'Superseded room turn',
  });
  await insertMessages(db, [
    {
      oxyUserId: userId,
      conversationId,
      role: 'user',
      seq: 0,
      clientMessageId: 'original',
      content: 'original',
    },
  ]);
  const [original] = await listMessages(db, userId, conversationId);
  if (!original) throw new Error('Expected the original room message');
  const key = {
    userId,
    conversationId,
    triggerId: original.id,
    clientMessageId: replyIdOf(original.id, 1),
    agentInfo: { id: 'planner', name: 'Planner', handle: 'planner', color: null, character: null },
  };
  const journal = openRoomToolJournal(db, key);
  const fingerprint = toolArgumentFingerprint('planner:sendMessage', {});
  const call = { name: 'sendMessage', effect: true, state: 'reserved' } as const;
  expect(await journal.reserve(fingerprint, call)).toEqual(call);
  expect(await listMessages(db, userId, conversationId)).toHaveLength(1);

  await insertMessages(db, [
    {
      oxyUserId: userId,
      conversationId,
      role: 'user',
      seq: 1,
      clientMessageId: 'newer',
      content: 'newer',
    },
  ]);
  await expect(journal.begin(fingerprint)).rejects.toThrow('superseded before its first action');
  expect(await listMessages(db, userId, conversationId)).toHaveLength(2);
  await journal.clearUnattempted();
  expect(await journal.read()).toEqual({});
  await deleteMessages(db, userId, conversationId);
});

it('keeps an interrupted dispatch visible and never repeats it on recovery', async () => {
  const userId = 'room-tool-interrupted-user';
  const conversationId = 'room-tool-interrupted-conversation';
  await upsertConversation(db, {
    oxyUserId: userId,
    conversationId,
    agentId: ROOM_GEMIE_ID,
    titleOnInsert: 'Interrupted room action',
  });
  await insertMessages(db, [
    {
      oxyUserId: userId,
      conversationId,
      role: 'user',
      seq: 0,
      clientMessageId: 'original',
      content: 'Send the shuttle update to the team.',
    },
  ]);
  const [original] = await listMessages(db, userId, conversationId);
  if (!original) throw new Error('Expected the original room message');
  const replyId = replyIdOf(original.id, 1);
  const journal = openRoomToolJournal(db, {
    userId,
    conversationId,
    triggerId: original.id,
    clientMessageId: replyId,
    agentInfo: { id: 'planner', name: 'Planner', handle: 'planner', color: null, character: null },
  });
  const call = {
    name: 'sendMessage',
    identity: 'planner:sendMessage',
    effect: true,
    args: { to: 'team' },
  };
  const fingerprint = toolArgumentFingerprint(call.identity, call.args);
  await journal.reserve(fingerprint, { name: call.name, effect: true, state: 'reserved' });
  expect(await journal.begin(fingerprint)).toBe(true);

  const execute = vi.fn(async () => ({ success: true }));
  const recovered = createTurnToolExecution(`room:${replyId}`, journal, await journal.read());
  await expect(recovered.run(call, execute)).rejects.toThrow('could not be confirmed');
  expect(execute).not.toHaveBeenCalled();
  await journal.clearUnattempted();
  expect((await journal.read())[fingerprint]?.state).toBe('claimed');
  expect(
    (await listMessages(db, userId, conversationId)).filter(({ role }) => role === 'assistant'),
  ).toMatchObject([
    {
      clientMessageId: replyId,
      content: expect.stringContaining('sendMessage: Attempt recorded; outcome unconfirmed.'),
    },
  ]);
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

it('replays a durable tool result after a failed reply save and upserts one final message', async () => {
  const userId = 'room-tool-retry-user';
  const conversationId = 'room-tool-retry-conversation';
  const agentInfo = {
    id: 'planner',
    name: 'Planner',
    handle: 'planner',
    color: null,
    character: null,
  };
  await upsertConversation(db, {
    oxyUserId: userId,
    conversationId,
    agentId: ROOM_GEMIE_ID,
    titleOnInsert: 'Room tool retry',
  });
  await insertMessages(db, [
    {
      oxyUserId: userId,
      conversationId,
      role: 'user',
      seq: 0,
      clientMessageId: 'request',
      content: 'Send the shuttle update to the team.',
    },
  ]);

  const runtime = roomRuntime().deps;
  const triggerId = await runtime.latestPersonMessageId(userId, conversationId);
  if (!triggerId) throw new Error('Expected the stored room trigger');
  const key = {
    userId,
    conversationId,
    agentInfo,
    triggerId,
    clientMessageId: replyIdOf(triggerId, 1),
  };
  const journal = openRoomToolJournal(db, key);
  const contribution = 'Send the confirmed departure time in a team message.';
  const send = vi.fn(async () => {
    const receipt = (await listMessages(db, userId, conversationId)).find(
      ({ clientMessageId }) => clientMessageId === key.clientMessageId,
    );
    expect(receipt?.content).toContain('sendMessage: Attempt recorded; outcome unconfirmed.');
    return { success: true, messageId: 'external-message-one' };
  });
  const lookup = vi.fn(async () => ({ departure: '17:55' }));
  const queue: RoomJobData[] = [];
  let executions = 0;
  let attempts = 0;
  const results: unknown[] = [];
  const tools = wrapToolsWithTruncation({
    sendMessage: tool({
      inputSchema: z.object({ to: z.string(), text: z.string() }),
      execute: send,
    }),
    lookup: declareReadOnly(tool({ inputSchema: z.object({}), execute: lookup })),
  });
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
    publish: () => {},
    loadAgent: async () => ({ _id: agentInfo.id }) as HydratedAgent,
    runTurn: async ({ toolExecution }) => {
      if (!toolExecution) throw new Error('Expected room tool execution');
      executions++;
      const wrapped = journalTurnTools(tools, toolExecution, (name) => name, agentInfo.id);
      const options = { toolCallId: `provider-attempt-${executions}`, messages: [] };
      await wrapped.lookup?.execute?.({}, options);
      const args = executions === 1 ? { to: 'team', text: '17:55' } : { text: '17:55', to: 'team' };
      results.push(await wrapped.sendMessage?.execute?.(args, options));
      if (executions > 1) {
        await expect(
          wrapped.sendMessage?.execute?.({ ...args, text: 'changed on retry' }, options),
        ).rejects.toThrow('cannot start additional actions');
      }
      expect(Object.values(await journal.read())).toEqual(
        expect.arrayContaining([
          expect.objectContaining({ name: 'lookup', effect: false, state: 'returned' }),
          expect.objectContaining({ name: 'sendMessage', effect: true, state: 'returned' }),
        ]),
      );
      return {
        response: 'I sent the shuttle departure at 17:55 to the team.',
        tokensUsed: 0,
        creditsCharged: 0,
      };
    },
    storeReply: (reply) => {
      if (++attempts === 1) throw new Error('injected save failure');
      return appendRoomReply(db, reply);
    },
    storeRetryDelaysMs: [],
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
  if (!speaking) throw new Error('Expected a speaking job');
  await expect(processRoomStep(speaking, deps)).rejects.toThrow('injected save failure');
  const pending = (await listMessages(db, userId, conversationId)).filter(
    ({ role }) => role === 'assistant',
  );
  expect(pending).toMatchObject([
    { clientMessageId: key.clientMessageId, content: expect.stringContaining('sendMessage') },
  ]);
  expect(pending[0]?.content).not.toContain('lookup');

  await processRoomStep(speaking, deps);
  await appendRoomReply(db, { ...key, content: 'Must not overwrite the committed reply.' });
  const final = (await listMessages(db, userId, conversationId)).filter(
    ({ role }) => role === 'assistant',
  );
  expect(final).toMatchObject([
    {
      id: pending[0]?.id,
      clientMessageId: key.clientMessageId,
      content: 'I sent the shuttle departure at 17:55 to the team.',
    },
  ]);
  expect(executions).toBe(2);
  expect(send).toHaveBeenCalledOnce();
  expect(lookup).toHaveBeenCalledOnce();
  expect(results).toEqual([
    { success: true, messageId: 'external-message-one' },
    { success: true, messageId: 'external-message-one' },
  ]);
  expect(await journal.read()).toEqual({});
  await deleteMessages(db, userId, conversationId);
});
