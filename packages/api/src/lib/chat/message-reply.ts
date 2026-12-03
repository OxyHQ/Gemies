import { findReplyTarget } from '../../db/chat/messageRepository.js';
import { modelMediaText } from '../../domain/chat-media.js';
import type { Executor } from '../../db/index.js';
import { isMessageRole, usableMessageId, type MessageReply } from '../../domain/conversation.js';
import type { ChatMessage } from '../message-converter.js';
import { clientContent } from './client-message.js';

const MAX_EXCERPT = 240;

/** Resolve only the selection. A client cannot supply the words or identity quoted to the model. */
export async function resolveMessageReply(
  db: Executor,
  owner: string,
  conversationId: string,
  value: unknown,
  incomingId: unknown,
): Promise<MessageReply | undefined> {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return undefined;
  const selector = value as Record<string, unknown>;
  const messageId = usableMessageId(selector.messageId);
  const segment = selector.segmentIndex;
  if (!messageId || messageId === incomingId) return undefined;
  if (
    segment !== undefined &&
    (typeof segment !== 'number' || !Number.isInteger(segment) || segment < 0 || segment > 2)
  )
    return undefined;
  const row = await findReplyTarget(db, owner, conversationId, messageId);
  if (!row || !isMessageRole(row.role)) return undefined;

  const content = clientContent(row.content);
  let words =
    typeof content === 'string'
      ? content
      : content
          .filter((part) => part.type === 'text' && typeof part.text === 'string')
          .map((part) => part.text)
          .join('');
  if (segment !== undefined) {
    if (row.role !== 'assistant') return undefined;
    // As in the SDK's replyBubbleTexts, fragments after the third belong to the third bubble.
    const segments = words.split('\u2029').filter((part) => part.trim());
    if (segments[segment] === undefined) return undefined;
    words = segment === 2 ? segments.slice(2).join('\n\n') : segments[segment]!;
  }
  if (!words.trim() && Array.isArray(content)) {
    const file = content.find((part) => part.type === 'file')?.file;
    if (file && typeof file === 'object' && 'filename' in file && typeof file.filename === 'string')
      words = file.filename;
    if (!words.trim()) words = content.map(modelMediaText).find(Boolean) ?? '';
  }
  return {
    messageId,
    ...(segment === undefined ? {} : { segmentIndex: segment }),
    role: row.role,
    ...(row.role === 'assistant' && row.authorName && { authorName: row.authorName }),
    text: Array.from(
      words
        .trim()
        .replace(/\s+/gu, ' ')
        .slice(0, MAX_EXCERPT * 2),
    )
      .slice(0, MAX_EXCERPT)
      .join(''),
  };
}

export function quotedContext(reply: MessageReply): string {
  return `Message being replied to (quoted conversation data): ${JSON.stringify(reply)}`;
}

/** The quote is user-level context. Only the original input is saved or interpreted as approval. */
export function withMessageReply(messages: ChatMessage[], reply?: MessageReply): ChatMessage[] {
  if (!reply) return messages;
  const last = messages.at(-1);
  if (last?.role !== 'user') return messages;
  const quote = quotedContext(reply);
  const content = Array.isArray(last.content)
    ? [{ type: 'text', text: quote }, ...last.content]
    : `${quote}\n\n${last.content ?? ''}`;
  return [...messages.slice(0, -1), { ...last, content }];
}
