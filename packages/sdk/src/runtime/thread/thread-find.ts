import { messageText, questionParts } from '../../lib/content-utils';
import type { Message } from '../types';
import { fileChangeName } from './file-changes';

/**
 * Finding words in the open thread, and the turns it can be jumped between, as data.
 *
 * Both read only the rows already loaded, which includes those above the mounted window
 * (`timeline.ts`) but not history the thread has not paged in yet.
 */

/** A turn of the thread, as the jump list names it: the person's message that opened it. */
export interface ThreadTurn {
  /** The id of the person's message, which is the row a jump lands on. */
  id: string;
  /** Its first words, on one line. Empty for a turn that was only attachments. */
  preview: string;
}

/** How much of a question the jump list shows. */
const PREVIEW_LENGTH = 120;

const FENCE = /^[ \t]*(```|~~~).*$/;
const BLOCK_TAG =
  /\[\/?(?:ALIA_)?(?:COMPACTLIST|BANNER|COMPARISON|TIMELINE|IMAGE|CREDIBILITY)\b[^\]]*\]/g;

/** One line of Markdown without the marks a reader never sees. */
function stripInline(line: string): string {
  return (
    line
      .replace(/^[ \t]*(?:#{1,6}[ \t]+|>[ \t]?|[-*+][ \t]+|\d+\.[ \t]+)/, '')
      // An image or a link reads as its text; the address is not on screen.
      .replace(/!?\[([^\]]*)\]\([^)]*\)/g, '$1')
      .replace(/(\*\*|__|~~)(?=\S)(.+?)\1/g, '$2')
      // Single marks only around a whole run, so `snake_case` and `2 * 3` stay as written.
      .replace(/(?<![\w*_])([*_])(?!\s)([^*_\n]+?)\1(?![\w*_])/g, '$2')
      .replace(/`([^`]*)`/g, '$1')
  );
}

/** A reply's Markdown as the words it draws. Code inside a fence is kept exactly. */
function withoutMarkdown(source: string): string {
  const out: string[] = [];
  let fenced = false;
  for (const line of source.replace(BLOCK_TAG, ' ').split('\n')) {
    if (FENCE.test(line)) fenced = !fenced;
    else out.push(fenced ? line : stripInline(line));
  }
  return out.join('\n');
}

const visible = new WeakMap<Message, string>();

/** A question's words, then what the cards of its diff comments say: each file and comment. */
function questionWords(message: Message): string {
  const { text, diffComments } = questionParts(message);
  return [text, ...diffComments.flatMap((c) => [fileChangeName(c.path), c.text])].join(' ');
}

/**
 * The words a row shows: a question as typed, with its diff comments, a reply without its Markdown.
 * Remembered per message object, which a streamed token replaces, so an open find re-reads only the
 * reply being written.
 */
export function visibleText(message: Message): string {
  let text = visible.get(message);
  if (text === undefined) {
    const words =
      message.role === 'assistant' ? withoutMarkdown(messageText(message)) : questionWords(message);
    text = words.replace(/\s+/g, ' ').trim();
    visible.set(message, text);
  }
  return text;
}

/** Case and accents are not what a person is looking for: "informacion" finds "Información". */
function fold(text: string): string {
  return text
    .normalize('NFD')
    .replace(/\p{Mark}/gu, '')
    .toLowerCase();
}

/** The ids of the messages whose visible words contain `query`, in reading order. */
export function findMatches(rows: readonly Message[], query: string): string[] {
  const wanted = fold(query.replace(/\s+/g, ' ').trim());
  if (wanted === '') return [];
  return rows.filter((row) => fold(visibleText(row)).includes(wanted)).map((row) => row.id);
}

/** The index `delta` steps from `index` among `count` matches, wrapping at both ends. */
export function stepMatch(index: number, delta: 1 | -1, count: number): number {
  if (count === 0) return -1;
  return (index + delta + count) % count;
}

/** The thread's turns, one per message of the person's, in reading order. */
export function threadTurns(rows: readonly Message[]): ThreadTurn[] {
  return rows
    .filter((row) => row.role === 'user')
    .map((row) => ({ id: row.id, preview: visibleText(row).slice(0, PREVIEW_LENGTH) }));
}
