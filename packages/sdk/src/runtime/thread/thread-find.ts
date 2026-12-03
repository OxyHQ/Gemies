import { messageText, questionParts } from '../../lib/content-utils';
import type { Message } from '../types';
import { fileChangeName } from './file-changes';
import { matchingMessages, threadTurnPreviews } from './thread-find.generated';
export { stepMatch, type ThreadTurn } from './thread-find.generated';

/**
 * Finding words in the open thread, and the turns it can be jumped between, as data.
 *
 * Both read only the rows already loaded, which includes those above the mounted window
 * (`timeline.ts`) but not history the thread has not paged in yet.
 */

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

// A streamed token replaces its message. Unchanged messages keep their folded text,
// even when a new transcript array arrives or the user types a different query.
const folded = new WeakMap<Message, string>();
function searchableText(message: Message): string {
  const cached = folded.get(message);
  if (cached !== undefined) return cached;
  const text = fold(visibleText(message));
  folded.set(message, text);
  return text;
}

// Setting the query, rendering the count, and stepping to the next match use the same
// result. Keep only the last query per immutable transcript and let it go with the rows.
const lastSearch = new WeakMap<readonly Message[], { query: string; ids: readonly string[] }>();
const noMatches: readonly string[] = [];

export function findMatches(rows: readonly Message[], query: string): readonly string[] {
  const wanted = fold(query.replace(/\s+/g, ' ').trim());
  if (wanted === '') return noMatches;
  const cached = lastSearch.get(rows);
  if (cached?.query === wanted) return cached.ids;
  const ids = matchingMessages(rows, wanted, (index) => searchableText(rows[index]!));
  lastSearch.set(rows, { query: wanted, ids });
  return ids;
}

export function threadTurns(rows: readonly Message[]) {
  return threadTurnPreviews(rows, (index) => visibleText(rows[index]!));
}
