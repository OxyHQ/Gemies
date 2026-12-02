import { and, eq } from 'drizzle-orm';
import type { AgentInfo, ToolInvocation } from '../../domain/conversation.js';
import { ROOM_GEMIE_ID } from '../../domain/alia-gemie.js';
import { effectWasAttempted, turnActionReceipt } from '../../domain/turn-tool-journal.js';
import type { TurnToolJournal } from '../../lib/tools/turn-tool-journal.js';
import type { Executor } from '../index.js';
import { conversations, messages } from '../schema/chat.js';
import { upsertConversation } from './conversationRepository.js';
import { lockMessageThread } from './messageLock.js';
import { findLastMessage, findLatestUserMessage, insertMessages } from './messageRepository.js';
import {
  beginTurnTool,
  clearTurnToolJournal,
  finishTurnTool,
  readTurnToolRuns,
  reserveTurnTool,
  type TurnToolKey,
} from './turnToolJournalRepository.js';

export interface RoomReplyKey {
  readonly userId: string;
  readonly conversationId: string;
  readonly clientMessageId: string;
  readonly agentInfo: AgentInfo;
}

export interface RoomToolTurnKey extends RoomReplyKey {
  readonly triggerId: string;
}

export interface RoomToolJournal extends TurnToolJournal {
  clearUnattempted(): Promise<void>;
}

interface RoomReply extends RoomReplyKey {
  readonly content: string;
  readonly toolInvocations?: readonly ToolInvocation[];
}

const toolKey = (key: RoomReplyKey): TurnToolKey => ({
  namespace: 'room',
  turn: [key.userId, key.conversationId, key.clientMessageId],
  authority: [key.userId, key.conversationId],
});

const messageKey = (key: RoomReplyKey) =>
  and(
    eq(messages.oxyUserId, key.userId),
    eq(messages.conversationId, key.conversationId),
    eq(messages.clientMessageId, key.clientMessageId),
  );

/** Callers hold the thread write lock. New receipts and completed replies share one message ID. */
async function writeReply(db: Executor, input: RoomReply, replaceReceipt: boolean) {
  const [existing] = await db
    .select({
      seq: messages.seq,
      createdAt: messages.createdAt,
      content: messages.content,
      role: messages.role,
      agentId: messages.agentInfoId,
    })
    .from(messages)
    .where(messageKey(input));
  if (existing && (existing.role !== 'assistant' || existing.agentId !== input.agentInfo.id)) {
    throw new Error('Room reply ID belongs to another author');
  }
  const last = await findLastMessage(db, input.userId, input.conversationId);
  const seq = existing?.seq ?? (last?.seq == null ? 0 : last.seq + 1);
  const createdAt = existing?.createdAt ?? new Date();
  if (existing && !replaceReceipt) {
    if (typeof existing.content !== 'string') throw new Error('Stored room reply is not text');
    return { id: input.clientMessageId, seq, createdAt, content: existing.content };
  }
  if (existing) {
    await db
      .update(messages)
      .set({
        content: input.content,
        toolInvocations: input.toolInvocations ?? null,
      })
      .where(messageKey(input));
  } else {
    await insertMessages(db, [
      {
        conversationId: input.conversationId,
        oxyUserId: input.userId,
        clientMessageId: input.clientMessageId,
        role: 'assistant',
        content: input.content,
        agentInfo: input.agentInfo,
        seq,
        createdAt,
        ...(input.toolInvocations?.length ? { toolInvocations: [...input.toolInvocations] } : {}),
      },
    ]);
  }
  // An old member's receipt may finish after a newer person message has been stored.
  if (!existing || last?.seq === seq) {
    await upsertConversation(db, {
      oxyUserId: input.userId,
      conversationId: input.conversationId,
      lastMessage: input.content.slice(0, 100),
      titleOnInsert: input.agentInfo.name,
      agentId: ROOM_GEMIE_ID,
      ...(existing ? {} : { unread: 1 }),
    });
  }
  return { id: input.clientMessageId, seq, createdAt, content: input.content };
}

/** Record each effect's dispatch and visible receipt together under the room's write lock. */
export function openRoomToolJournal(db: Executor, key: RoomToolTurnKey): RoomToolJournal {
  const journal = toolKey(key);
  const write = <T>(run: (tx: Executor) => Promise<T>) =>
    db.transaction(async (tx) => {
      await lockMessageThread(tx, key.userId, key.conversationId);
      return run(tx);
    });

  return {
    read: () => readTurnToolRuns(db, journal),
    reserve: (fingerprint, call) =>
      write(async (tx) => {
        const calls = await readTurnToolRuns(tx, journal);
        if (!Object.values(calls).some(effectWasAttempted)) {
          const [reply] = await tx
            .select({ id: messages.id })
            .from(messages)
            .where(messageKey(key));
          if (reply) throw new Error('Room turn has already been saved');
        }
        const [conversation] = await tx
          .select({ id: conversations.id })
          .from(conversations)
          .where(
            and(
              eq(conversations.oxyUserId, key.userId),
              eq(conversations.conversationId, key.conversationId),
            ),
          )
          .for('key share');
        if (!conversation) throw new Error('Room conversation no longer exists');
        return reserveTurnTool(tx, journal, fingerprint, call);
      }),
    begin: (fingerprint) =>
      write(async (tx) => {
        const calls = await readTurnToolRuns(tx, journal);
        const call = calls[fingerprint];
        if (call?.state !== 'reserved') return false;
        if (call.effect && !Object.values(calls).some(effectWasAttempted)) {
          const latest = await findLatestUserMessage(tx, key.userId, key.conversationId);
          if (latest?.id !== key.triggerId)
            throw new Error('Room turn was superseded before its first action');
        }
        if (!(await beginTurnTool(tx, journal, fingerprint))) return false;
        if (call.effect) {
          calls[fingerprint] = { ...call, state: 'claimed' };
          await writeReply(tx, { ...key, content: turnActionReceipt(Object.values(calls)) }, true);
        }
        return true;
      }),
    finish: (fingerprint, outcome) =>
      write(async (tx) => {
        await finishTurnTool(tx, journal, fingerprint, outcome);
        const calls = await readTurnToolRuns(tx, journal);
        if (calls[fingerprint]?.effect) {
          const content = turnActionReceipt(Object.values(calls), outcome.state === 'uncertain');
          await writeReply(tx, { ...key, content }, true);
        }
      }),
    clearUnattempted: () =>
      write(async (tx) => {
        const calls = await readTurnToolRuns(tx, journal);
        if (!Object.values(calls).some(effectWasAttempted)) await clearTurnToolJournal(tx, journal);
      }),
  };
}

/** Upsert a reply by client ID and settle the journal atomically under the message write lock. */
export async function upsertRoomReply(db: Executor, input: RoomReply) {
  return db.transaction(async (tx) => {
    await lockMessageThread(tx, input.userId, input.conversationId);
    const journal = toolKey(input);
    const calls = await readTurnToolRuns(tx, journal);
    const stored = await writeReply(tx, input, Object.values(calls).some(effectWasAttempted));
    await clearTurnToolJournal(tx, journal);
    return stored;
  });
}
