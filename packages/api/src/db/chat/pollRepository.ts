import { and, eq, isNull, or } from 'drizzle-orm';
import type { ApiDatabase } from '../index.js';
import { conversations, messages } from '../schema/chat.js';
import { pollForViewer, pollOf } from '../../domain/chat-media.js';
import { lockMessageThread } from './messageLock.js';

/** A person's choice replaces their previous choice. Retrying the same vote changes nothing. */
export async function setPollVote(
  db: ApiDatabase,
  userId: string,
  conversationId: string,
  messageId: string,
  optionId: string | null,
) {
  return db.transaction(async (tx) => {
    await lockMessageThread(tx, userId, conversationId);
    const [target] = await tx
      .select({ id: messages.id, content: messages.content, ballots: messages.pollBallots })
      .from(messages)
      .innerJoin(
        conversations,
        and(
          eq(conversations.oxyUserId, messages.oxyUserId),
          eq(conversations.conversationId, messages.conversationId),
        ),
      )
      .where(
        and(
          eq(messages.oxyUserId, userId),
          eq(messages.conversationId, conversationId),
          or(
            eq(messages.clientMessageId, messageId),
            and(isNull(messages.clientMessageId), eq(messages.id, messageId)),
          ),
        ),
      )
      .limit(1);
    const poll = pollOf(target?.content);
    if (!target || !poll) return { status: 'missing' } as const;
    if (optionId !== null && !poll.options.some((option) => option.id === optionId)) {
      return { status: 'invalid' } as const;
    }

    const ballots = new Map(Object.entries(target.ballots ?? {}));
    const changed = (ballots.get(userId) ?? null) !== optionId;
    if (optionId === null) ballots.delete(userId);
    else ballots.set(userId, optionId);
    const stored = Object.fromEntries(ballots);
    if (changed) {
      await tx
        .update(messages)
        .set({ pollBallots: ballots.size ? stored : null })
        .where(eq(messages.id, target.id));
    }
    return { status: 'ok', changed, poll: pollForViewer(poll, stored, userId) } as const;
  });
}
