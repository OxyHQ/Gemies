import { parseInlineMarkdown } from '@oxy.so/bloom/markdown/inline';
import { standaloneEmojiText } from '@oxy.so/bloom/message-bubble';
import { ALIA_GEMIE_ID, canonicalGemieId } from '../../lib/alia-gemie';
import { standaloneLink } from '../../lib/standalone-link';
import { messageText, questionParts, replyBubbleTexts } from '../../lib/content-utils';
import type { Message } from '../../runtime/types';
import { type BubblePart, selectionKey } from './message-selection-context';

export interface ExchangeRowData {
  id: string;
  text: string;
  day: string;
  author: string;
  authorId: string;
  mine: boolean;
  continues: boolean;
  canCopy: boolean;
  quote: string;
  quoteId: string;
  link?: NonNullable<ReturnType<typeof standaloneLink>>;
}

/** Only content with identical presentation and actions can use the native text viewport. */
function plainSegment(text: string, mine: boolean): boolean {
  if (!text || standaloneEmojiText(text) || /(?:https?:\/\/|www\.)/iu.test(text)) return false;
  if (mine) return true;
  // Multi-block documents, references and Markdown block syntax stay with the full renderer.
  if (
    /[\r\n\u2028\u2029]/u.test(text) ||
    /^(?:\s|#{1,6}\s|>|[-+*]\s|\d+[.)]\s|---|~~~|```)/u.test(text)
  )
    return false;
  const nodes = parseInlineMarkdown(text);
  return nodes.length === 1 && nodes[0]?.type === 'text' && nodes[0].value === text;
}

export function textExchange(
  messages: readonly Message[],
  dates: ReadonlyMap<string, string>,
  linksEnabled = false,
) {
  const rows: ExchangeRowData[] = [];
  const parts = new Map<string, BubblePart>();
  const copyByRow = new Map<string, string>();
  const authors = new Map<string, NonNullable<Message['agentInfo']>>();
  let hasLinks = false;
  let previous: Message | undefined;
  for (const message of messages) {
    const { agentInfo, id, role } = message;
    if (
      role === 'system' ||
      (role === 'assistant' && !agentInfo) ||
      typeof message.content !== 'string' ||
      message.isStreaming ||
      message.thinking ||
      message.plan ||
      message.researchProgress ||
      message.toolInvocations?.length ||
      message.reactions?.length ||
      message.replyTo ||
      message.unsaved ||
      message.source === 'voice' ||
      (message.turnOutcome && message.turnOutcome !== 'completed') ||
      (agentInfo && canonicalGemieId(agentInfo.id) === ALIA_GEMIE_ID)
    )
      return null;
    const mine = role === 'user';
    const question = mine ? questionParts(message) : undefined;
    if (question?.diffComments.length) return null;
    const body = question?.text ?? messageText(message);
    const texts = question ? [body] : replyBubbleTexts(body);
    if (!texts.length) return null;
    const day = dates.get(id) ?? '';
    const continues =
      !day &&
      previous?.role === role &&
      (mine || (agentInfo !== undefined && previous?.agentInfo?.id === agentInfo.id));
    if (agentInfo) authors.set(agentInfo.id, agentInfo);
    for (const [index, text] of texts.entries()) {
      const link = texts.length === 1 ? standaloneLink(text) : undefined;
      if (link && !linksEnabled) return null;
      if (link) hasLinks = true;
      if (!link && !plainSegment(text, mine)) return null;
      const part = { messageId: id, index, text };
      const key = selectionKey(part);
      if (parts.has(key)) return null;
      parts.set(key, part);
      const canCopy = index === texts.length - 1;
      if (canCopy) copyByRow.set(key, body);
      rows.push({
        id: key,
        text,
        day: index ? '' : day,
        author: !mine && !continues && index === 0 ? (agentInfo?.name ?? '') : '',
        authorId: agentInfo?.id ?? '',
        mine,
        continues: index > 0 || continues,
        canCopy,
        quote: '',
        quoteId: '',
        ...(link && { link }),
      });
    }
    previous = message;
  }
  return { rows, parts, authors, copyByRow, hasLinks };
}
