import { createRandomUuid } from '../random-uuid';
import { type PatchLine, patchLines } from './file-changes';

/**
 * A comment a person leaves on lines of a change an agent made, and how it travels to the gemie.
 *
 * Comments are draft context: they live in the composer's draft until the next message is sent, and
 * are then part of that message's own words, as one tagged block each after what the person wrote
 * (`composeTurnText`). The model reads the file, the lines and the comment as text, so nothing on
 * the server knows about them; the thread and the composer read the blocks back (`splitTurnText`),
 * which is how a sent comment is drawn as a card and comes back as a chip when its turn is edited,
 * or when its send fails.
 *
 * The selection, excerpt and block format follow the design of third-party code (see
 * THIRD_PARTY_NOTICES.md).
 *
 * Pure.
 */

/** Which side of a diff a line number counts in: the file before the change, or after it. */
export type DiffSide = 'old' | 'new';

/** One line of a patch, named by a side and its number there. */
export interface DiffLinePoint {
  side: DiffSide;
  line: number;
}

/** A run of a patch's lines, both ends included. */
export interface DiffLineRange {
  from: DiffLinePoint;
  to: DiffLinePoint;
}

/** The lines a comment is about, as a person names them: "lines 3–5", or removed ones. */
export interface DiffLineSpan {
  side: DiffSide;
  start: number;
  end: number;
}

/** The lines picked in one file's patch. */
export interface DiffSelection {
  /** Its ends in the patch's own order, each named by the side the line is on. */
  range: DiffLineRange;
  lines: DiffLineSpan;
  /** The picked lines of the diff, each behind its `+`, `-` or space. */
  snippet: string;
}

export interface DiffComment extends DiffSelection {
  id: string;
  path: string;
  text: string;
}

/** The longest run one comment covers; a longer selection is cut to its first lines. */
export const DIFF_COMMENT_MAX_LINES = 200;

/** The longest comment the editor takes. */
export const DIFF_COMMENT_MAX_CHARS = 4000;

/** A line of the file, which a hunk header and a note are not. */
export type DiffCodeLine = Extract<PatchLine, { kind: 'context' | 'add' | 'delete' }>;

const isCodeLine = (line: PatchLine): line is DiffCodeLine =>
  line.kind !== 'hunk' && line.kind !== 'note';

/** The point a line is named by: a removed line has only its old number. */
export function diffLinePoint(line: DiffCodeLine): DiffLinePoint {
  return line.kind === 'delete'
    ? { side: 'old', line: line.oldLine ?? 0 }
    : { side: 'new', line: line.newLine ?? 0 };
}

const isAt = (line: DiffCodeLine, point: DiffLinePoint): boolean =>
  point.side === 'old'
    ? line.kind !== 'add' && line.oldLine === point.line
    : line.kind !== 'delete' && line.newLine === point.line;

const SIGN = { add: '+', delete: '-', context: ' ' } as const;

/** The picked lines' numbers: the new file's where any of them is in it, else the old file's. */
function spanOf(lines: readonly DiffCodeLine[]): DiffLineSpan {
  const inNew = lines.flatMap((line) => (line.newLine === undefined ? [] : [line.newLine]));
  const side: DiffSide = inNew.length > 0 ? 'new' : 'old';
  const numbers = side === 'new' ? inNew : lines.map((line) => line.oldLine ?? 0);
  return { side, start: Math.min(...numbers), end: Math.max(...numbers) };
}

/**
 * The lines of `patch` between two points, in either order; `null` when a point is not a line of
 * this patch.
 */
export function selectDiffLines(patch: string, range: DiffLineRange): DiffSelection | null {
  const lines = patchLines(patch).filter(isCodeLine);
  const first = lines.findIndex((line) => isAt(line, range.from));
  const second = lines.findIndex((line) => isAt(line, range.to));
  if (first < 0 || second < 0) return null;
  const start = Math.min(first, second);
  const end = Math.min(Math.max(first, second), start + DIFF_COMMENT_MAX_LINES - 1);
  const picked = lines.slice(start, end + 1);
  const [head] = picked;
  const tail = picked.at(-1);
  if (head === undefined || tail === undefined) return null;
  return {
    range: { from: diffLinePoint(head), to: diffLinePoint(tail) },
    lines: spanOf(picked),
    snippet: picked.map((line) => `${SIGN[line.kind]}${line.text}`).join('\n'),
  };
}

/** The comments of `comments` that are about lines this patch of `path` still holds, as written. */
export function diffCommentsOn(
  comments: readonly DiffComment[],
  path: string,
  patch: string,
): DiffComment[] {
  return comments.filter(
    (comment) =>
      comment.path === path && selectDiffLines(patch, comment.range)?.snippet === comment.snippet,
  );
}

/** A comment on a selection of `path`'s diff. */
export function createDiffComment(
  path: string,
  selection: DiffSelection,
  text: string,
): DiffComment {
  return { ...selection, id: createRandomUuid(), path, text: text.trim() };
}

const ATTRIBUTE_ENTITIES = [
  ['&', '&amp;'],
  ['"', '&quot;'],
  ['<', '&lt;'],
  ['>', '&gt;'],
  ['\n', '&#10;'],
] as const;

const escapeAttribute = (value: string): string =>
  ATTRIBUTE_ENTITIES.reduce((out, [raw, entity]) => out.replaceAll(raw, entity), value);

// Read back in reverse, `&amp;` last, so a path that spells an entity keeps it.
const unescapeAttribute = (value: string): string =>
  ATTRIBUTE_ENTITIES.reduceRight((out, [raw, entity]) => out.replaceAll(entity, raw), value);

/** A comment that spells the closing tag keeps it as words: one backslash in, one out. */
const escapeText = (text: string): string =>
  text.replace(/<(\\*)\/diff_comment/g, '<$1\\/diff_comment');
const unescapeText = (text: string): string =>
  text.replace(/<\\(\\*)\/diff_comment/g, '<$1/diff_comment');

/** Longer than any run of backticks in the snippet, so nothing in it closes the fence. */
function fenceFor(snippet: string): string {
  const longest = Math.max(0, ...Array.from(snippet.matchAll(/`+/g), (run) => run[0].length));
  return '`'.repeat(Math.max(3, longest + 1));
}

const point = ({ side, line }: DiffLinePoint) => `${side}:${line}`;

function commentBlock(comment: DiffComment): string {
  const { lines, range } = comment;
  const fence = fenceFor(comment.snippet);
  return [
    `<diff_comment file="${escapeAttribute(comment.path)}" lines="${lines.side}:${lines.start}-${lines.end}" from="${point(range.from)}" to="${point(range.to)}">`,
    `${fence}diff`,
    comment.snippet,
    fence,
    escapeText(comment.text),
    '</diff_comment>',
  ].join('\n');
}

/** The words of a message that carries `comments`: what the person wrote, then a block for each. */
export function composeTurnText(words: string, comments: readonly DiffComment[]): string {
  if (comments.length === 0) return words;
  return [...(words === '' ? [] : [words]), ...comments.map(commentBlock)].join('\n\n');
}

const BLOCK =
  /<diff_comment file="([^"\n]*)" lines="(old|new):(\d+)-(\d+)" from="(old|new):(\d+)" to="(old|new):(\d+)">\n(`{3,})diff\n([\s\S]*?)\n\9\n([\s\S]*?)\n<\/diff_comment>(?:\n\n|\s*$)/y;

/** Every block from `start` to the end of `content`, or `null` when something else is there too. */
function blocksFrom(content: string, start: number): DiffComment[] | null {
  const block = new RegExp(BLOCK);
  block.lastIndex = start;
  const comments: DiffComment[] = [];
  while (block.lastIndex < content.length) {
    const match = block.exec(content);
    if (match === null) return null;
    const [, path, side, first, last, fromSide, from, toSide, to, , snippet, text] =
      match as unknown as string[];
    comments.push({
      id: createRandomUuid(),
      path: unescapeAttribute(path as string),
      lines: { side: side as DiffSide, start: Number(first), end: Number(last) },
      range: {
        from: { side: fromSide as DiffSide, line: Number(from) },
        to: { side: toSide as DiffSide, line: Number(to) },
      },
      snippet: snippet as string,
      text: unescapeText(text as string),
    });
  }
  return comments;
}

/**
 * A message's words and the comments it carries: the inverse of `composeTurnText`, named as a
 * composer's draft names them. Only blocks at the end of the message count; a tag anywhere else is
 * something the person wrote.
 */
export function splitTurnText(content: string): { text: string; diffComments: DiffComment[] } {
  let start = content.indexOf('<diff_comment ');
  while (start >= 0) {
    if (start === 0 || content.slice(start - 2, start) === '\n\n') {
      const diffComments = blocksFrom(content, start);
      if (diffComments !== null && diffComments.length > 0) {
        return { text: content.slice(0, Math.max(0, start - 2)), diffComments };
      }
    }
    start = content.indexOf('<diff_comment ', start + 1);
  }
  return { text: content, diffComments: [] };
}
