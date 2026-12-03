import type { MessageReply } from '../runtime/types';
import type { Translate } from './copy';

export function replySenderName(
  reply: MessageReply,
  t: Translate,
  defaultAuthorName?: string,
): string {
  return reply.role === 'user'
    ? t('chat.searchThreadYou')
    : reply.authorName || defaultAuthorName || t('chat.searchThreadAgent');
}

export function replyPreview(reply: MessageReply, t: Translate): string {
  return reply.text || t('chat.attachment.file');
}
