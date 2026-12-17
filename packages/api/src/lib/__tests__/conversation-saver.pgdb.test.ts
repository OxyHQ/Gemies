import { mutateMessageReaction } from '../../db/chat/reactionRepository.js';
import { ALIA_GEMIE_ID } from '../../domain/alia-gemie.js';
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { eq, sql } from 'drizzle-orm';

/**
 * `saveConversation`'s append-only storage, against a REAL Postgres server.
 *
 * ## Why this stopped being a mocked test
 *
 * The function's whole shape is a branch on a DUPLICATE-KEY ERROR: it appends
 * optimistically and reads `23505` on `messages_oxy_user_conversation_seq_key`
 * as "a concurrent append claimed this seq", converging with a full rewrite.
 * The mocked version asserted that with `mockRejectedValueOnce({ code: 11000 })`
 * — which is not the error Postgres raises, is not where drizzle puts the code
 * (`cause`, never `error.code`), and would keep passing against a predicate
 * that matches nothing.
 *
 * So the race is produced rather than described: a row is planted at the seq the
 * append is about to claim, and the index refuses it.
 *
 * The counterpart matters as much. A failure that is NOT a duplicate must
 * propagate and must NOT reach the destructive rewrite — a
 * read-back-after-duplicate-key recovery does not work in a transaction, and
 * answering "already done" to an infrastructure failure is how a thread gets deleted and not
 * rewritten. That case is a real CHECK violation, not a fabricated one.
 */

/**
 * The hook that turns the append race from a description into an event.
 *
 * `saveConversation` reads the stored count and the stored tail, decides it can
 * append, and inserts. A concurrent writer claims the seq BETWEEN those two
 * steps, and there is no other window in which it can — plant the row before the
 * read and the count changes, so the fast path is never taken and the duplicate
 * branch is never reached. (Measured: an earlier version of this file planted
 * the row up front, took the slow path, and passed with the branch's constraint
 * name mutated to a completely different index.)
 *
 * So the mock wraps the REAL `findLastMessage` — the second of the two reads —
 * and runs the hook after it returns.
 */
const H = vi.hoisted(() => ({ afterTailRead: null as null | (() => Promise<void>) }));

vi.mock('../../db/chat/messageRepository.js', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../../db/chat/messageRepository.js')>();
  return {
    ...actual,
    findLastMessage: async (...args: Parameters<typeof actual.findLastMessage>) => {
      const row = await actual.findLastMessage(...args);
      await H.afterTailRead?.();
      return row;
    },
    // The turn's own read of the thread, inside its transaction: a writer that does not take the
    // thread's lock can still claim a position between it and the insert.
    listMessages: async (...args: Parameters<typeof actual.listMessages>) => {
      const rows = await actual.listMessages(...args);
      await H.afterTailRead?.();
      return rows;
    },
  };
});

/** What each save told the person's other surfaces (`publishConversation`'s change). */
const published = vi.hoisted(() => [] as unknown[]);
vi.mock('../realtime/conversations.js', () => ({
  publishConversation: async (_user: string, _conversation: string, change: unknown) => {
    published.push(change ?? {});
  },
}));

vi.mock('../chat-core.js', () => ({
  resolveModel: vi.fn(),
  getAIModel: vi.fn(),
}));

vi.mock('ai', async (importOriginal) => ({
  ...(await importOriginal<typeof import('ai')>()),
  generateText: vi.fn(),
}));

vi.mock('../logger.js', () => ({
  log: {
    chat: { info: vi.fn(), warn: vi.fn(), error: vi.fn() },
    v1: { info: vi.fn(), warn: vi.fn(), error: vi.fn() },
  },
}));

import { closePostgres, connectPostgres, type ApiDatabase } from '../../db/index.js';
import { conversations, messages } from '../../db/schema/chat.js';
import { resolveMessageReply, withMessageReply } from '../chat/message-reply.js';
import { toClientMessages } from '../chat/client-message.js';
import { saveConversation } from '../conversation-saver.js';
import { sharedMessagesOf } from '../shared-conversation.js';
import { clientMessageExists, messagesFrom, voteMessage } from '../../db/chat/messageRepository.js';
import { messageReactionStates } from '../../db/schema/message-reactions.js';

let db: ApiDatabase;

beforeAll(() => {
  const connected = connectPostgres(process.env.DATABASE_URL);
  if (!connected) throw new Error('DATABASE_URL is not set; vitest.pg.globalSetup.ts must run.');
  db = connected;
});

afterAll(async () => {
  await closePostgres();
});

/** Unique to this file: the pgdb suite shares one database across every file. */
const USER = `saver-${process.pid}`;
const CONV = 'saver-conv';

const stored = () =>
  db
    .select()
    .from(messages)
    .where(eq(messages.oxyUserId, USER))
    .orderBy(sql`${messages.seq} asc nulls first`, messages.createdAt);

beforeEach(async () => {
  await db.delete(messages).where(eq(messages.oxyUserId, USER));
  await db.delete(conversations).where(eq(conversations.oxyUserId, USER));
  H.afterTailRead = null;
  vi.clearAllMocks();
});

/** The client's echoed history for a conversation whose turns are U1/A1/U2. */
const THREE_TURNS = [
  { role: 'user', content: 'U1' },
  { role: 'assistant', content: 'A1' },
  { role: 'user', content: 'U2' },
];

describe('saveConversation (append-only)', () => {
  it('(e) first save on an empty conversation appends without deleting', async () => {
    await saveConversation({
      agentId: ALIA_GEMIE_ID,
      userId: USER,
      conversationId: CONV,
      messages: [{ role: 'user', content: 'U1' }],
      assistantResponse: 'A1',
    });

    const rows = await stored();
    expect(rows.map((row) => [row.seq, row.role, row.content])).toEqual([
      [0, 'user', 'U1'],
      [1, 'assistant', 'A1'],
    ]);
    // The conversation row is created by the same call, and its title comes
    // from the first user message rather than from the assistant's answer.
    const [conversation] = await db
      .select()
      .from(conversations)
      .where(eq(conversations.oxyUserId, USER));
    expect(conversation).toMatchObject({ conversationId: CONV, title: 'U1', lastMessage: 'A1' });
  });

  it('(a) second save appends only the new turn', async () => {
    await saveConversation({
      agentId: ALIA_GEMIE_ID,
      userId: USER,
      conversationId: CONV,
      messages: [{ role: 'user', content: 'U1' }],
      assistantResponse: 'A1',
    });
    const firstIds = (await stored()).map((row) => row.id);

    await saveConversation({
      agentId: ALIA_GEMIE_ID,
      userId: USER,
      conversationId: CONV,
      messages: THREE_TURNS,
      assistantResponse: 'A2',
    });

    const rows = await stored();
    expect(rows.map((row) => [row.seq, row.content])).toEqual([
      [0, 'U1'],
      [1, 'A1'],
      [2, 'U2'],
      [3, 'A2'],
    ]);
    /**
     * APPENDED, not rewritten — and the row ids are what says so. Comparing
     * contents cannot tell the two apart: a full rewrite produces exactly the
     * same four values.
     */
    expect(rows.slice(0, 2).map((row) => row.id)).toEqual(firstIds);
  });

  it('(b) a history that differs from the stored one adds the new turn and removes nothing', async () => {
    await saveConversation({
      agentId: ALIA_GEMIE_ID,
      userId: USER,
      conversationId: CONV,
      messages: [{ role: 'user', content: 'U1' }],
      assistantResponse: 'EDITED-DIFFERENT',
    });
    const firstIds = (await stored()).map((row) => row.id);

    await saveConversation({
      agentId: ALIA_GEMIE_ID,
      userId: USER,
      conversationId: CONV,
      messages: THREE_TURNS,
      assistantResponse: 'A2',
    });

    const rows = await stored();
    // The client's A1 is its own view, never stored over the thread: what is stored stays, and the
    // person's new message and the reply are added after it.
    expect(rows.map((row) => [row.seq, row.content])).toEqual([
      [0, 'U1'],
      [1, 'EDITED-DIFFERENT'],
      [2, 'U2'],
      [3, 'A2'],
    ]);
    expect(rows.slice(0, 2).map((row) => row.id)).toEqual(firstIds);
  });

  it('a client that sends less than the thread holds never deletes anything', async () => {
    await saveConversation({
      agentId: ALIA_GEMIE_ID,
      userId: USER,
      conversationId: CONV,
      messages: [{ role: 'user', content: 'U1', id: 'u-1' }],
      assistantResponse: 'A1',
      assistantMessageId: 'a-1',
    });
    await saveConversation({
      agentId: ALIA_GEMIE_ID,
      userId: USER,
      conversationId: CONV,
      messages: [
        { role: 'user', content: 'U1', id: 'u-1' },
        { role: 'assistant', content: 'A1', id: 'a-1' },
        { role: 'user', content: 'U2', id: 'u-2' },
      ],
      assistantResponse: 'A2',
      assistantMessageId: 'a-2',
    });
    const before = (await stored()).map((row) => row.id);

    // What the Bloom app sent until 2026-12-17: the new message alone.
    await saveConversation({
      agentId: ALIA_GEMIE_ID,
      userId: USER,
      conversationId: CONV,
      messages: [{ role: 'user', content: 'U3', id: 'u-3' }],
      assistantResponse: 'A3',
      assistantMessageId: 'a-3',
    });

    const rows = await stored();
    expect(rows.map((row) => [row.seq, row.clientMessageId])).toEqual([
      [0, 'u-1'],
      [1, 'a-1'],
      [2, 'u-2'],
      [3, 'a-2'],
      [4, 'u-3'],
      [5, 'a-3'],
    ]);
    expect(rows.slice(0, 4).map((row) => row.id)).toEqual(before);
  });

  it('an edit cuts the thread back from the question it names, and only from a question', async () => {
    await saveConversation({
      agentId: ALIA_GEMIE_ID,
      userId: USER,
      conversationId: CONV,
      messages: [{ role: 'user', content: 'U1', id: 'u-1' }],
      assistantResponse: 'A1',
      assistantMessageId: 'a-1',
    });
    await saveConversation({
      agentId: ALIA_GEMIE_ID,
      userId: USER,
      conversationId: CONV,
      messages: [
        { role: 'user', content: 'U1', id: 'u-1' },
        { role: 'assistant', content: 'A1', id: 'a-1' },
        { role: 'user', content: 'U2', id: 'u-2' },
      ],
      assistantResponse: 'A2',
      assistantMessageId: 'a-2',
    });
    await mutateMessageReaction(db, USER, CONV, 'a-2', {
      emoji: '❤️',
      active: true,
      mutationId: 'cut-reaction',
    });

    // An answer, or a message the thread does not hold, is no cut.
    expect(await messagesFrom(db, USER, CONV, 'a-1')).toEqual([]);
    expect(await messagesFrom(db, USER, CONV, 'nowhere')).toEqual([]);

    // U2 reworded (or asked again): the rows from it on, read when the turn is accepted.
    const cut = await messagesFrom(db, USER, CONV, 'u-2');
    expect(cut).toHaveLength(2);
    // An agent's outreach stored while the turn runs is not among them.
    await db.execute(sql`
      insert into ${messages} (id, conversation_id, oxy_user_id, client_message_id, role, content, seq)
      values ('saver-outreach', ${CONV}, ${USER}, 'agent-outreach-1', 'assistant', '"News"'::jsonb, 4)
    `);
    published.length = 0;
    await saveConversation({
      agentId: ALIA_GEMIE_ID,
      userId: USER,
      conversationId: CONV,
      cut,
      messages: [
        { role: 'user', content: 'U1', id: 'u-1' },
        { role: 'assistant', content: 'A1', id: 'a-1' },
        { role: 'user', content: 'U2, reworded', id: 'u-3' },
      ],
      assistantResponse: 'A3',
      assistantMessageId: 'a-3',
    });
    expect((await stored()).map((row) => row.clientMessageId)).toEqual([
      'u-1',
      'a-1',
      'agent-outreach-1',
      'u-3',
      'a-3',
    ]);
    // What the edit removed took its reactions with it, and the person's other surfaces read the thread again.
    const states = await db
      .select()
      .from(messageReactionStates)
      .where(eq(messageReactionStates.oxyUserId, USER));
    expect(states.map((state) => state.messageId)).not.toContain('a-2');
    expect(published.at(-1)).toEqual({ reload: true });
  });

  it('an edit leaves an agent’s own message the editing client never saw', async () => {
    await saveConversation({
      agentId: ALIA_GEMIE_ID,
      userId: USER,
      conversationId: CONV,
      messages: [{ role: 'user', content: 'U1', id: 'u-1' }],
      assistantResponse: 'A1',
      assistantMessageId: 'a-1',
    });
    await db.execute(sql`
      insert into ${messages} (id, conversation_id, oxy_user_id, client_message_id, role, content, seq)
      values ('outreach-row', ${CONV}, ${USER}, 'agent-push-1', 'assistant', '"Reminder"'::jsonb, 2)
    `);
    // The client held u-1 and a-1 only: the agent's reminder is not its to replace.
    const cut = await messagesFrom(db, USER, CONV, 'u-1', new Set(['u-1', 'a-1']));
    expect(cut).toHaveLength(2);
    // A client that held it replaces it with the rest.
    expect(
      await messagesFrom(db, USER, CONV, 'u-1', new Set(['u-1', 'a-1', 'agent-push-1'])),
    ).toHaveLength(3);
    await saveConversation({
      agentId: ALIA_GEMIE_ID,
      userId: USER,
      conversationId: CONV,
      cut,
      messages: [{ role: 'user', content: 'U1, reworded', id: 'u-2' }],
      assistantResponse: 'A2',
      assistantMessageId: 'a-2',
    });
    expect((await stored()).map((row) => row.clientMessageId)).toEqual([
      'agent-push-1',
      'u-2',
      'a-2',
    ]);
  });

  it('stores a new question that repeats an earlier one, and its reply, from a client that names no message', async () => {
    await saveConversation({
      agentId: ALIA_GEMIE_ID,
      userId: USER,
      conversationId: CONV,
      messages: [{ role: 'user', content: 'yes' }],
      assistantResponse: 'Done.',
    });
    await saveConversation({
      agentId: ALIA_GEMIE_ID,
      userId: USER,
      conversationId: CONV,
      messages: [
        { role: 'user', content: 'yes' },
        { role: 'assistant', content: 'Done.' },
        { role: 'user', content: 'yes' },
      ],
      assistantResponse: 'Done.',
    });
    expect((await stored()).map((row) => [row.seq, row.content])).toEqual([
      [0, 'yes'],
      [1, 'Done.'],
      [2, 'yes'],
      [3, 'Done.'],
    ]);
  });

  it('reads an older client’s regenerate as its cut, and appends its edit without removing anything', async () => {
    const turn = async (
      history: { role: string; content: string; id: string }[],
      reply: string,
      id: string,
    ) =>
      saveConversation({
        agentId: ALIA_GEMIE_ID,
        userId: USER,
        conversationId: CONV,
        messages: history,
        assistantResponse: reply,
        assistantMessageId: id,
      });
    await turn([{ role: 'user', content: 'U1', id: 'u-1' }], 'A1', 'a-1');
    await turn(
      [
        { role: 'user', content: 'U1', id: 'u-1' },
        { role: 'assistant', content: 'A1', id: 'a-1' },
        { role: 'user', content: 'U2', id: 'u-2' },
      ],
      'A2',
      'a-2',
    );
    // SDK ≤ 10.20 asking A2 again: the history up to U2, then U2's words under a new id, no truncateFrom.
    await turn(
      [
        { role: 'user', content: 'U1', id: 'u-1' },
        { role: 'assistant', content: 'A1', id: 'a-1' },
        { role: 'user', content: 'U2', id: 'u-3' },
      ],
      'A2, again',
      'a-3',
    );
    expect((await stored()).map((row) => row.clientMessageId)).toEqual([
      'u-1',
      'a-1',
      'u-3',
      'a-3',
    ]);

    // Its edit (other words at that position) is a new turn after the thread: nothing goes.
    await turn(
      [
        { role: 'user', content: 'U1', id: 'u-1' },
        { role: 'assistant', content: 'A1', id: 'a-1' },
        { role: 'user', content: 'U2, reworded', id: 'u-4' },
      ],
      'A4',
      'a-4',
    );
    expect((await stored()).map((row) => row.clientMessageId)).toEqual([
      'u-1',
      'a-1',
      'u-3',
      'a-3',
      'u-4',
      'a-4',
    ]);
  });

  it('an edit of a legacy thread without seq cuts by its order', async () => {
    await db.execute(sql`
      insert into ${messages} (id, conversation_id, oxy_user_id, role, content, seq, created_at)
      values ('legacy-u1', ${CONV}, ${USER}, 'user', '"U1"'::jsonb, null, now() - interval '4 minutes'),
             ('legacy-a1', ${CONV}, ${USER}, 'assistant', '"A1"'::jsonb, null, now() - interval '3 minutes'),
             ('legacy-u2', ${CONV}, ${USER}, 'user', '"U2"'::jsonb, null, now() - interval '2 minutes'),
             ('legacy-a2', ${CONV}, ${USER}, 'assistant', '"A2"'::jsonb, null, now() - interval '1 minute')
    `);
    // A legacy row is known to a client by its row id.
    const cut = await messagesFrom(db, USER, CONV, 'legacy-u2');
    expect(cut).toEqual(['legacy-u2', 'legacy-a2']);
    await saveConversation({
      agentId: ALIA_GEMIE_ID,
      userId: USER,
      conversationId: CONV,
      cut,
      messages: [
        { role: 'user', content: 'U1' },
        { role: 'assistant', content: 'A1' },
        { role: 'user', content: 'U2, reworded', id: 'u-9' },
      ],
      assistantResponse: 'A9',
      assistantMessageId: 'a-9',
    });
    expect((await stored()).map((row) => [row.id, row.content])).toEqual([
      ['legacy-u1', 'U1'],
      ['legacy-a1', 'A1'],
      [expect.any(String), 'U2, reworded'],
      [expect.any(String), 'A9'],
    ]);
  });

  it('keeps a question the thread missed (a failed turn’s) before the new one', async () => {
    await saveConversation({
      agentId: ALIA_GEMIE_ID,
      userId: USER,
      conversationId: CONV,
      messages: [{ role: 'user', content: 'U1', id: 'u-1' }],
      assistantResponse: 'A1',
      assistantMessageId: 'a-1',
    });
    // U2's turn failed and stored nothing; the client still shows it, and sends it with U3.
    await saveConversation({
      agentId: ALIA_GEMIE_ID,
      userId: USER,
      conversationId: CONV,
      messages: [
        { role: 'user', content: 'U1', id: 'u-1' },
        { role: 'assistant', content: 'A1', id: 'a-1' },
        { role: 'user', content: 'U2', id: 'u-2' },
        { role: 'user', content: 'U3', id: 'u-3' },
      ],
      assistantResponse: 'A3',
      assistantMessageId: 'a-3',
    });
    expect((await stored()).map((row) => [row.seq, row.clientMessageId])).toEqual([
      [0, 'u-1'],
      [1, 'a-1'],
      [2, 'u-2'],
      [3, 'u-3'],
      [4, 'a-3'],
    ]);
  });

  it('takes the results of client-side tools an answer gained since it was stored, and nothing else of it', async () => {
    await saveConversation({
      agentId: ALIA_GEMIE_ID,
      userId: USER,
      conversationId: CONV,
      messages: [{ role: 'user', content: 'U1', id: 'u-1' }],
      assistantResponse: 'A1',
      assistantMessageId: 'a-1',
      toolInvocations: [{ toolCallId: 'k1', toolName: 'host_tool', state: 'call', args: { x: 1 } }],
    });
    published.length = 0;
    await saveConversation({
      agentId: ALIA_GEMIE_ID,
      userId: USER,
      conversationId: CONV,
      messages: [
        { role: 'user', content: 'U1', id: 'u-1' },
        {
          role: 'assistant',
          content: 'A1, as the client rewrote it',
          id: 'a-1',
          toolInvocations: [
            {
              toolCallId: 'k1',
              toolName: 'host_tool',
              state: 'result',
              args: { x: 1 },
              result: 'done',
            },
          ],
        },
        { role: 'user', content: 'U2', id: 'u-2' },
      ],
      assistantResponse: 'A2',
      assistantMessageId: 'a-2',
    });
    const answer = (await stored()).find((row) => row.clientMessageId === 'a-1');
    expect(answer?.content).toBe('A1');
    expect(answer?.toolInvocations).toEqual([
      { toolCallId: 'k1', toolName: 'host_tool', state: 'result', args: { x: 1 }, result: 'done' },
    ]);
    expect(published.at(-1)).toEqual({ reload: true });
  });

  it('(c) a legacy conversation whose tail has no seq keeps it and is appended to', async () => {
    // Exactly what `routes/webhooks.ts` writes: rows with no ordering at all.
    await db.execute(sql`
      insert into ${messages} (id, conversation_id, oxy_user_id, role, content, seq)
      values ('saver-legacy-0', ${CONV}, ${USER}, 'user', '"U1"'::jsonb, null),
             ('saver-legacy-1', ${CONV}, ${USER}, 'assistant', '"A1"'::jsonb, null)
    `);

    await saveConversation({
      agentId: ALIA_GEMIE_ID,
      userId: USER,
      conversationId: CONV,
      messages: THREE_TURNS,
      assistantResponse: 'A2',
    });

    const rows = await stored();
    expect(rows.map((row) => [row.seq, row.content])).toEqual([
      [null, 'U1'],
      [null, 'A1'],
      [2, 'U2'],
      [3, 'A2'],
    ]);
    expect(rows.slice(0, 2).map((row) => row.id)).toEqual(['saver-legacy-0', 'saver-legacy-1']);
  });

  it('(d) a REAL duplicate seq appends after the concurrent writer and loses nothing', async () => {
    /**
     * The race, produced rather than mocked. Two turns are stored, so the fast
     * path is available; the hook then claims seq 2 — the position the append is
     * about to take — after the reads and before the insert, exactly as a
     * concurrent writer would. `messages_oxy_user_conversation_seq_key` refuses
     * the insert, and the rewrite converges the thread on the client's four
     * turns.
     *
     * Mutation check: naming any other index in the branch's
     * `isUniqueViolation(err, APPEND_SEQ_INDEX)` makes the driver error
     * propagate and this case fails; so does catching every error rather than
     * that one, via the CHECK-violation case below.
     */
    await saveConversation({
      agentId: ALIA_GEMIE_ID,
      userId: USER,
      conversationId: CONV,
      messages: [{ role: 'user', content: 'U1' }],
      assistantResponse: 'A1',
    });

    H.afterTailRead = async () => {
      H.afterTailRead = null;
      await db.execute(sql`
        insert into ${messages} (id, conversation_id, oxy_user_id, role, content, seq)
        values ('saver-squatter', ${CONV}, ${USER}, 'user', '"squatter"'::jsonb, 2)
      `);
    };

    await saveConversation({
      agentId: ALIA_GEMIE_ID,
      userId: USER,
      conversationId: CONV,
      messages: THREE_TURNS,
      assistantResponse: 'A2',
    });

    const rows = await stored();
    // The concurrent writer's message stays where it landed; this turn follows it.
    expect(rows.map((row) => [row.seq, row.content])).toEqual([
      [0, 'U1'],
      [1, 'A1'],
      [2, 'squatter'],
      [3, 'U2'],
      [4, 'A2'],
    ]);
  });

  it('re-throws a non-duplicate failure instead of destroying the thread', async () => {
    /**
     * A real failure, not a fabricated error: `jsonb` refuses a NUL character
     * (`unsupported Unicode escape sequence`), and nothing on the way in strips one.
     * (A role outside the tuple used to be the failure here; the saver now keeps
     * only the roles a conversation has, so it never reaches the CHECK.)
     *
     * The second assertion is the one that matters. Porting a duplicate-key
     * catch as a general exception handler answers "already done" to an
     * infrastructure failure — and here "already done" means delete the thread
     * and reinsert it, so a broken connection would take the conversation with
     * it. The rows written by the first save must still be there.
     */
    await saveConversation({
      agentId: ALIA_GEMIE_ID,
      userId: USER,
      conversationId: CONV,
      messages: [{ role: 'user', content: 'U1' }],
      assistantResponse: 'A1',
    });

    await expect(
      saveConversation({
        agentId: ALIA_GEMIE_ID,
        userId: USER,
        conversationId: CONV,
        messages: [
          { role: 'user', content: 'U1' },
          { role: 'assistant', content: 'A1' },
          { role: 'user', content: 'a NUL \u0000 jsonb refuses' },
        ],
        assistantResponse: 'A2',
      }),
    ).rejects.toThrow();

    expect((await stored()).map((row) => row.content)).toEqual(['U1', 'A1']);
  });

  it('names a message the client did not name by its position', async () => {
    /**
     * Not decoration: `packages/app` puts `Message.id` in the vote URL and
     * `routes/conversations.ts` matches on `client_message_id`, so a message
     * stored without one cannot be voted on. A caller that sends no ids — an
     * OpenAI-shaped `/v1` client — still gets one per message: a UUIDv7, never
     * `msg-<seq>`, which a rewrite that moved the message gave to another one.
     */
    await saveConversation({
      agentId: ALIA_GEMIE_ID,
      userId: USER,
      conversationId: CONV,
      messages: [{ role: 'user', content: 'U1' }],
      assistantResponse: 'A1',
    });

    const ids = (await stored()).map((row) => row.clientMessageId);
    expect(ids).toHaveLength(2);
    for (const id of ids) expect(id).toMatch(UUID_V7);
    expect(new Set(ids).size).toBe(2);
  });

  it('never stores a system message, whatever the client sent', async () => {
    // A channel's context and an embedding app's are the turn's prompt, not the conversation's.
    await saveConversation({
      agentId: ALIA_GEMIE_ID,
      userId: USER,
      conversationId: CONV,
      messages: [
        { role: 'system', content: 'The user is chatting via telegram. Be concise and friendly.' },
        { role: 'user', content: 'U1', id: 'u-1' },
      ],
      assistantResponse: 'A1',
      assistantMessageId: 'a-1',
    });
    // The append path too: a history that differs from what is stored.
    await saveConversation({
      agentId: ALIA_GEMIE_ID,
      userId: USER,
      conversationId: CONV,
      messages: [
        { role: 'system', content: 'You are in the Inbox app.' },
        { role: 'user', content: 'U1, reworded', id: 'u-1' },
      ],
      assistantResponse: 'A2',
      assistantMessageId: 'a-2',
    });

    expect((await stored()).map((row) => [row.role, row.clientMessageId])).toEqual([
      ['user', 'u-1'],
      ['assistant', 'a-1'],
      ['assistant', 'a-2'],
    ]);
  });

  it('keeps each message’s own time through every rewrite', async () => {
    await saveConversation({
      agentId: ALIA_GEMIE_ID,
      userId: USER,
      conversationId: CONV,
      messages: [{ role: 'user', content: 'U1', id: 'u-1' }],
      assistantResponse: 'A1',
      assistantMessageId: 'a-1',
    });
    const first = await stored();
    await new Promise((resolve) => setTimeout(resolve, 20));

    // A diverging history forces the full rewrite, which used to stamp every row with its own time.
    await saveConversation({
      agentId: ALIA_GEMIE_ID,
      userId: USER,
      conversationId: CONV,
      messages: [
        { role: 'user', content: 'U1', id: 'u-1' },
        { role: 'assistant', content: 'A1, as the client drew it', id: 'a-1' },
        { role: 'user', content: 'U2', id: 'u-2' },
      ],
      assistantResponse: 'A2',
      assistantMessageId: 'a-2',
    });

    const rows = await stored();
    expect(rows.map((row) => row.clientMessageId)).toEqual(['u-1', 'a-1', 'u-2', 'a-2']);
    expect(rows[0]?.createdAt).toEqual(first[0]?.createdAt);
    expect(rows[1]?.createdAt).toEqual(first[1]?.createdAt);
    expect(rows[2]!.createdAt.getTime()).toBeGreaterThan(first[1]!.createdAt.getTime());
  });

  it('keeps the id and the time of a message the client sent without its id', async () => {
    await saveConversation({
      agentId: ALIA_GEMIE_ID,
      userId: USER,
      conversationId: CONV,
      messages: [{ role: 'user', content: 'U1' }],
      assistantResponse: 'A1',
    });
    const first = await stored();

    // An id-less client edits its last message: the rewrite finds U1 and A1 as stored.
    await saveConversation({
      agentId: ALIA_GEMIE_ID,
      userId: USER,
      conversationId: CONV,
      messages: [
        { role: 'user', content: 'U1' },
        { role: 'assistant', content: 'A1' },
        { role: 'user', content: 'U2' },
        { role: 'assistant', content: 'stale' },
        { role: 'user', content: 'U3' },
      ],
      assistantResponse: 'A3',
    });

    const rows = await stored();
    expect(rows.slice(0, 2).map((row) => [row.clientMessageId, row.createdAt])).toEqual(
      first.map((row) => [row.clientMessageId, row.createdAt]),
    );
    expect(new Set(rows.map((row) => row.clientMessageId)).size).toBe(rows.length);
  });
});

const UUID_V7 = /^[0-9a-f]{8}-[0-9a-f]{4}-7[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/;

/**
 * One identity per message: the one the client drew it under.
 *
 * The app votes on a reply and reads it aloud by `Message.id`, and both routes
 * find the row by `client_message_id`. This saver used to drop every id the
 * client sent and write `msg-<seq>`, so a reply streamed in this session was
 * addressed by an id the server had never stored: the vote and the speech
 * route both answered 404, until a reload swapped the ids for the server's.
 */
describe('saveConversation keeps the client’s message ids', () => {
  it('stores the turn under the ids the client drew it with, and a vote and read-aloud find it', async () => {
    await saveConversation({
      agentId: ALIA_GEMIE_ID,
      userId: USER,
      conversationId: CONV,
      messages: [{ role: 'user', content: 'U1', id: 'u-1' }],
      assistantResponse: 'A1',
      assistantMessageId: 'a-1',
    });

    expect((await stored()).map((row) => row.clientMessageId)).toEqual(['u-1', 'a-1']);
    await expect(voteMessage(db, USER, CONV, 'a-1', 'up')).resolves.toEqual({ vote: 'up' });
    await expect(clientMessageExists(db, USER, CONV, 'a-1')).resolves.toBe(true);
  });

  it('keeps the echoed ids through an append, including ones the server named', async () => {
    await saveConversation({
      agentId: ALIA_GEMIE_ID,
      userId: USER,
      conversationId: CONV,
      messages: [{ role: 'user', content: 'U1' }],
      assistantResponse: 'A1',
    });
    // A reload hands the client the ids the server drew; the next turn echoes them.
    const [u1, a1] = (await stored()).map((row) => row.clientMessageId as string);
    await saveConversation({
      agentId: ALIA_GEMIE_ID,
      userId: USER,
      conversationId: CONV,
      messages: [
        { role: 'user', content: 'U1', id: u1 },
        { role: 'assistant', content: 'A1', id: a1 },
        { role: 'user', content: 'U2', id: 'u-2' },
      ],
      assistantResponse: 'A2',
      assistantMessageId: 'a-2',
    });

    expect((await stored()).map((row) => row.clientMessageId)).toEqual([u1, a1, 'u-2', 'a-2']);
  });

  it('keeps the votes of what an edit leaves', async () => {
    await saveConversation({
      agentId: ALIA_GEMIE_ID,
      userId: USER,
      conversationId: CONV,
      messages: [{ role: 'user', content: 'U1', id: 'u-1' }],
      assistantResponse: 'A1',
      assistantMessageId: 'a-1',
    });
    await saveConversation({
      agentId: ALIA_GEMIE_ID,
      userId: USER,
      conversationId: CONV,
      messages: [
        { role: 'user', content: 'U1', id: 'u-1' },
        { role: 'assistant', content: 'A1', id: 'a-1' },
        { role: 'user', content: 'U2', id: 'u-2' },
      ],
      assistantResponse: 'A2',
      assistantMessageId: 'a-2',
    });
    await voteMessage(db, USER, CONV, 'a-1', 'down');
    await voteMessage(db, USER, CONV, 'a-2', 'up');

    // U2 edited: the client cuts back to it and sends the new version, naming the cut.
    await saveConversation({
      agentId: ALIA_GEMIE_ID,
      userId: USER,
      conversationId: CONV,
      cut: await messagesFrom(db, USER, CONV, 'u-2'),
      messages: [
        { role: 'user', content: 'U1', id: 'u-1' },
        { role: 'assistant', content: 'A1', id: 'a-1' },
        { role: 'user', content: 'U2, reworded', id: 'u-3' },
      ],
      assistantResponse: 'A3',
      assistantMessageId: 'a-3',
    });

    const rows = await stored();
    expect(rows.map((row) => [row.clientMessageId, row.vote])).toEqual([
      ['u-1', null],
      ['a-1', 'down'],
      ['u-3', null],
      ['a-3', null],
    ]);
  });

  it('does not lend a vote to a different message the client sent without an id', async () => {
    // No ids from the client, and the answer is a different one: a new message, with no vote.
    await saveConversation({
      agentId: ALIA_GEMIE_ID,
      userId: USER,
      conversationId: CONV,
      messages: [{ role: 'user', content: 'U1' }],
      assistantResponse: 'A1',
    });
    const [, a1] = (await stored()).map((row) => row.clientMessageId as string);
    await voteMessage(db, USER, CONV, a1!, 'up');

    await saveConversation({
      agentId: ALIA_GEMIE_ID,
      userId: USER,
      conversationId: CONV,
      messages: [{ role: 'user', content: 'U1, reworded' }],
      assistantResponse: 'another answer',
    });

    // Appended after what is stored: the earlier answer keeps its vote, and the new one has none.
    const rows = await stored();
    expect(rows.map((row) => row.vote)).toEqual([null, 'up', null, null]);
    expect(rows.map((row) => row.clientMessageId).filter((id) => id === a1)).toHaveLength(1);
  });

  it('ignores an id that is not a usable name', async () => {
    await saveConversation({
      agentId: ALIA_GEMIE_ID,
      userId: USER,
      conversationId: CONV,
      messages: [{ role: 'user', content: 'U1', id: 'x'.repeat(129) }],
      assistantResponse: 'A1',
    });

    for (const row of await stored()) expect(row.clientMessageId).toMatch(UUID_V7);
  });

  it('stores a message once when a history repeats it', async () => {
    await saveConversation({
      agentId: ALIA_GEMIE_ID,
      userId: USER,
      conversationId: CONV,
      messages: [
        { role: 'user', content: 'y ahora?', id: 'telegram:1:22' },
        { role: 'assistant', content: 'A', id: 'a-22' },
        { role: 'user', content: 'y ahora?', id: 'telegram:1:22' },
      ],
      assistantResponse: 'B',
      assistantMessageId: 'a-23',
    });

    expect((await stored()).map((row) => row.clientMessageId)).toEqual([
      'telegram:1:22',
      'a-22',
      'a-23',
    ]);
  });
});

describe('a message an agent wrote on its own survives the client that has not seen it', () => {
  async function agentWrote(content: string, seq: number) {
    await db.insert(messages).values({
      oxyUserId: USER,
      conversationId: CONV,
      clientMessageId: `agent-push-${seq}`,
      role: 'assistant',
      content,
      agentInfoId: 'agent-1',
      agentInfoName: 'Scout',
      agentInfoHandle: 'scout',
      seq,
    });
  }

  it('keeps it, in place, when the next turn comes from a client that never saw it', async () => {
    await saveConversation({
      agentId: ALIA_GEMIE_ID,
      userId: USER,
      conversationId: CONV,
      messages: [{ role: 'user', content: 'U1' }],
      assistantResponse: 'A1',
    });
    // While the person was away the agent reported back.
    await agentWrote('The price dropped', 2);

    // Their client still holds U1/A1 and sends U2 on top of it — which used to
    // make storage converge on the client's copy and delete the report.
    await saveConversation({
      agentId: ALIA_GEMIE_ID,
      userId: USER,
      conversationId: CONV,
      messages: THREE_TURNS.map((m) =>
        m.content === 'U2' ? { role: 'user', content: 'Great, buy it' } : m,
      ),
      assistantResponse: 'Done',
    });

    const rows = await stored();
    expect(rows.map((row) => [row.seq, row.role, row.content])).toEqual([
      [0, 'user', 'U1'],
      [1, 'assistant', 'A1'],
      [2, 'assistant', 'The price dropped'],
      [3, 'user', 'Great, buy it'],
      [4, 'assistant', 'Done'],
    ]);
    expect(rows[2]).toMatchObject({ clientMessageId: 'agent-push-2', agentInfoId: 'agent-1' });
  });

  it('does not duplicate it when the client did see it and echoes it back', async () => {
    await saveConversation({
      agentId: ALIA_GEMIE_ID,
      userId: USER,
      conversationId: CONV,
      messages: [{ role: 'user', content: 'U1' }],
      assistantResponse: 'A1',
    });
    await agentWrote('The price dropped', 2);

    await saveConversation({
      agentId: ALIA_GEMIE_ID,
      userId: USER,
      conversationId: CONV,
      messages: [
        { role: 'user', content: 'U1' },
        { role: 'assistant', content: 'A1' },
        { role: 'assistant', content: 'The price dropped' },
        { role: 'user', content: 'Great' },
      ],
      assistantResponse: 'Done',
    });

    const rows = await stored();
    expect(rows.map((row) => row.content)).toEqual([
      'U1',
      'A1',
      'The price dropped',
      'Great',
      'Done',
    ]);
  });
});

describe('reaction preservation during server reconciliation', () => {
  it('keeps the latest reaction revision in a full rewrite and after another turn', async () => {
    await saveConversation({
      agentId: ALIA_GEMIE_ID,
      userId: USER,
      conversationId: CONV,
      messages: [{ id: 'reaction-user', role: 'user', content: 'Hola' }],
      assistantResponse: 'Respuesta',
      assistantMessageId: 'reaction-answer',
    });
    await mutateMessageReaction(db, USER, CONV, 'reaction-answer', {
      emoji: '❤️',
      active: true,
      mutationId: 'reaction-add',
    });
    await saveConversation({
      agentId: ALIA_GEMIE_ID,
      userId: USER,
      conversationId: CONV,
      messages: [
        { id: 'reaction-user', role: 'user', content: 'Hola editado' },
        { id: 'reaction-answer', role: 'assistant', content: 'Respuesta' },
        { id: 'reaction-next', role: 'user', content: 'Otra cosa' },
      ],
      assistantResponse: 'Siguiente',
      assistantMessageId: 'reaction-answer-2',
    });
    expect((await stored()).find((row) => row.clientMessageId === 'reaction-answer')).toMatchObject(
      { reactions: ['❤️'], reactionRevision: 1 },
    );
    await mutateMessageReaction(db, USER, CONV, 'reaction-answer', {
      emoji: '❤️',
      active: false,
      mutationId: 'reaction-remove',
    });
    await saveConversation({
      agentId: ALIA_GEMIE_ID,
      userId: USER,
      conversationId: CONV,
      messages: [
        { id: 'reaction-user', role: 'user', content: 'Hola editado' },
        { id: 'reaction-answer', role: 'assistant', content: 'Respuesta' },
        { id: 'reaction-next-edited', role: 'user', content: 'Una corrección' },
      ],
      assistantResponse: 'Corregido',
      assistantMessageId: 'reaction-answer-3',
    });
    expect((await stored()).find((row) => row.clientMessageId === 'reaction-answer')).toMatchObject(
      { reactions: null, reactionRevision: 2 },
    );
  });
});

/**
 * A channel keeps each message the moment it arrives and its turns overlap, so a channel turn is
 * appended after what the conversation holds; the history it sent is only the model's context.
 */
describe('saveConversation (a channel turn)', () => {
  const keep = async (id: string, content: string) => {
    const { appendConversationMessages } = await import('../conversation-saver.js');
    await appendConversationMessages({
      userId: USER,
      conversationId: CONV,
      agentId: ALIA_GEMIE_ID,
      titleOnInsert: 'Telegram · Ana',
      source: 'telegram',
      messages: [{ id, role: 'user', content }],
    });
  };
  const reply = (history: { id?: string; role: string; content: string }[], text: string) =>
    saveConversation({
      agentId: ALIA_GEMIE_ID,
      userId: USER,
      conversationId: CONV,
      messages: history,
      assistantResponse: text,
      channelSource: 'telegram',
    });

  it('appends only the reply after a message kept when it arrived, named after it', async () => {
    await keep('telegram:1:1', 'U1');
    const before = (await stored()).map((row) => row.id);

    await reply([{ id: 'telegram:1:1', role: 'user', content: 'U1' }], 'A1');

    const rows = await stored();
    expect(rows.map((row) => [row.seq, row.clientMessageId, row.content])).toEqual([
      [0, 'telegram:1:1', 'U1'],
      [1, 'reply:telegram:1:1', 'A1'],
    ]);
    expect(rows[0]?.id).toBe(before[0]);
  });

  it('keeps a message that arrived while the turn before it ran, and both replies', async () => {
    await keep('telegram:1:1', 'U1');
    await keep('telegram:1:2', 'U2');

    // Each turn read the conversation before the other's reply was stored.
    await reply([{ id: 'telegram:1:1', role: 'user', content: 'U1' }], 'A1');
    await reply(
      [
        { id: 'telegram:1:1', role: 'user', content: 'U1' },
        { id: 'telegram:1:2', role: 'user', content: 'U2' },
      ],
      'A2',
    );

    expect((await stored()).map((row) => [row.clientMessageId, row.content])).toEqual([
      ['telegram:1:1', 'U1'],
      ['telegram:1:2', 'U2'],
      ['reply:telegram:1:1', 'A1'],
      ['reply:telegram:1:2', 'A2'],
    ]);
  });

  it('never cuts the thread down to a history the channel could not read', async () => {
    await keep('telegram:1:1', 'U1');
    await reply([{ id: 'telegram:1:1', role: 'user', content: 'U1' }], 'A1');
    await keep('telegram:1:2', 'U2');

    // The channel's read of the conversation failed: it sent the new message alone.
    await reply([{ id: 'telegram:1:2', role: 'user', content: 'U2' }], 'A2');

    expect((await stored()).map((row) => row.content)).toEqual(['U1', 'A1', 'U2', 'A2']);
  });

  it('keeps a retried delivery of a message once, and answers it once', async () => {
    await keep('telegram:1:22', 'y ahora?');
    await keep('telegram:1:22', 'y ahora?');
    await reply([{ id: 'telegram:1:22', role: 'user', content: 'y ahora?' }], 'A');
    // The retry of a turn whose reply is stored adds nothing.
    await reply([{ id: 'telegram:1:22', role: 'user', content: 'y ahora?' }], 'A, again');

    expect((await stored()).map((row) => [row.seq, row.clientMessageId, row.content])).toEqual([
      [0, 'telegram:1:22', 'y ahora?'],
      [1, 'reply:telegram:1:22', 'A'],
    ]);
    // A retry that stored nothing changed nothing: the preview is still the stored reply's.
    const [conversation] = await db
      .select()
      .from(conversations)
      .where(eq(conversations.oxyUserId, USER));
    expect(conversation?.lastMessage).toBe('A');
  });

  it('appends its person’s message too when the channel did not keep it', async () => {
    await reply([{ role: 'user', content: 'U1' }], 'A1');

    expect((await stored()).map((row) => [row.role, row.content])).toEqual([
      ['user', 'U1'],
      ['assistant', 'A1'],
    ]);
    const [conversation] = await db
      .select()
      .from(conversations)
      .where(eq(conversations.oxyUserId, USER));
    expect(conversation?.source).toBe('telegram');
  });
});

describe('message replies', () => {
  it('resolves the selected bubble in this account and thread, and preserves it across history rewrites', async () => {
    const thread = { agentId: ALIA_GEMIE_ID, userId: USER, conversationId: CONV };
    const first = { role: 'user', id: 'prompt', content: 'Which days?' };
    const source = { role: 'assistant', id: 'source', content: 'Monday Tuesday Thursday Friday' };
    await saveConversation({
      ...thread,
      messages: [first],
      assistantResponse: source.content,
      assistantMessageId: source.id,
    });
    const selected = {
      messageId: source.id,
      segmentIndex: 2,
      text: 'invented quote',
      authorName: 'someone else',
    };
    for (const [owner, convo, selector] of [
      ['another owner', CONV, selected],
      [USER, 'another conversation', selected],
      [USER, CONV, { ...selected, segmentIndex: 3 }],
      [USER, CONV, { messageId: first.id, segmentIndex: 0 }],
    ] as const) {
      expect(await resolveMessageReply(db, owner, convo, selector, 'answer')).toBeUndefined();
    }
    expect(await resolveMessageReply(db, USER, CONV, selected, source.id)).toBeUndefined();
    const replyTo = await resolveMessageReply(db, USER, CONV, selected, 'answer');
    expect(replyTo).toEqual({
      messageId: source.id,
      segmentIndex: 2,
      role: 'assistant',
      text: 'Thursday Friday',
    });
    const answer = { role: 'user', id: 'answer', content: 'Those work.' };
    const history = [first, source, answer];
    const model = withMessageReply(history, replyTo);
    expect(model.at(-1)?.content).toContain('Thursday Friday');
    expect(history.at(-1)?.content).toBe('Those work.');
    await saveConversation({
      ...thread,
      messages: history,
      replyTo,
      assistantResponse: 'OK',
      assistantMessageId: 'ack',
    });
    expect(toClientMessages(await stored()).find((m) => m.id === answer.id)).toMatchObject({
      content: answer.content,
      replyTo,
    });
    // An older client edits a later message without echoing any reply metadata.
    await saveConversation({
      ...thread,
      messages: history,
      assistantResponse: 'New answer',
      assistantMessageId: 'new-ack',
    });
    const reloaded = toClientMessages(await stored());
    expect(reloaded.filter((m) => m.replyTo).map((m) => [m.id, m.replyTo])).toEqual([
      [answer.id, replyTo],
    ]);
  });
});
