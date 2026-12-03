import { describe, expect, it } from 'vitest';
import {
  composeTurnText,
  createDiffComment,
  DIFF_COMMENT_MAX_LINES,
  type DiffComment,
  type DiffLineRange,
  diffCommentsOn,
  selectDiffLines,
  splitTurnText,
} from '../../src/runtime/thread/diff-comments';

/**
 * A comment on diff lines, as data. The rules under test: lines are picked from a patch between two
 * points in either order, removed lines named by their old number and the rest by their new one;
 * the comment travels as a block after the person's words and reads back exactly, whatever the path,
 * the code or the comment spell; and anything that is not such a block at the end of a message is
 * the person's own text.
 */

const PATCH = [
  'diff --git a/src/a.ts b/src/a.ts',
  '--- a/src/a.ts',
  '+++ b/src/a.ts',
  '@@ -1,4 +1,4 @@',
  ' one',
  '-two',
  '-three',
  '+TWO',
  '+THREE',
  ' four',
  '@@ -10,2 +10,2 @@',
  ' ten',
  '-eleven',
  '+ELEVEN',
  '\\ No newline at end of file',
  '',
].join('\n');

const at = (from: ['old' | 'new', number], to = from): DiffLineRange => ({
  from: { side: from[0], line: from[1] },
  to: { side: to[0], line: to[1] },
});

const commentOn = (range: DiffLineRange, text = 'Why?', path = 'src/a.ts'): DiffComment => {
  const selection = selectDiffLines(PATCH, range);
  if (selection === null) throw new Error('not lines of the patch');
  return createDiffComment(path, selection, text);
};

/** A comment as it reads back: its id is the reader's own. */
const read = (comment: DiffComment) => ({ ...comment, id: expect.any(String) });

describe('selectDiffLines', () => {
  it('picks one added line by its new number', () => {
    expect(selectDiffLines(PATCH, at(['new', 2]))).toEqual({
      range: at(['new', 2]),
      lines: { side: 'new', start: 2, end: 2 },
      snippet: '+TWO',
    });
  });

  it('names removed lines by their old numbers', () => {
    expect(selectDiffLines(PATCH, at(['old', 2], ['old', 3]))).toEqual({
      range: at(['old', 2], ['old', 3]),
      lines: { side: 'old', start: 2, end: 3 },
      snippet: '-two\n-three',
    });
  });

  it('picks a run across removed and added lines, whichever end came first', () => {
    const forwards = selectDiffLines(PATCH, at(['old', 3], ['new', 3]));
    expect(forwards).toEqual({
      range: at(['old', 3], ['new', 3]),
      lines: { side: 'new', start: 2, end: 3 },
      snippet: '-three\n+TWO\n+THREE',
    });
    expect(selectDiffLines(PATCH, at(['new', 3], ['old', 3]))).toEqual(forwards);
  });

  it('names an unchanged line by its new number, however it was pointed at', () => {
    expect(selectDiffLines(PATCH, at(['old', 4]))?.range).toEqual(at(['new', 4]));
  });

  it('runs over a hunk boundary without taking its header', () => {
    expect(selectDiffLines(PATCH, at(['new', 4], ['new', 10]))?.snippet).toBe(' four\n ten');
  });

  it('is nothing for a line the patch does not hold', () => {
    expect(selectDiffLines(PATCH, at(['new', 7]))).toBeNull();
    expect(selectDiffLines(PATCH, at(['new', 1], ['old', 99]))).toBeNull();
  });

  it('cuts a very long run to its first lines', () => {
    const count = DIFF_COMMENT_MAX_LINES + 20;
    const long = `@@ -0,0 +1,${count} @@\n${Array.from({ length: count }, (_, i) => `+${i}`).join('\n')}\n`;
    expect(selectDiffLines(long, at(['new', 1], ['new', count]))?.lines).toEqual({
      side: 'new',
      start: 1,
      end: DIFF_COMMENT_MAX_LINES,
    });
  });
});

describe('diffCommentsOn', () => {
  it('keeps the comments of this file whose lines the patch still holds as they were', () => {
    const here = commentOn(at(['new', 2]));
    const elsewhere = commentOn(at(['new', 2]), 'Why?', 'src/b.ts');
    expect(diffCommentsOn([here, elsewhere], 'src/a.ts', PATCH)).toEqual([here]);
    expect(diffCommentsOn([here], 'src/a.ts', PATCH.replace('+TWO', '+2'))).toEqual([]);
  });
});

describe('a message with comments', () => {
  it('is the words and then a block the gemie can read', () => {
    const comment = commentOn(at(['old', 2], ['new', 2]), '  Keep the old name.  ');
    expect(composeTurnText('Look at this', [comment])).toBe(
      [
        'Look at this',
        '',
        '<diff_comment file="src/a.ts" lines="new:2-2" from="old:2" to="new:2">',
        '```diff',
        '-two',
        '-three',
        '+TWO',
        '```',
        'Keep the old name.',
        '</diff_comment>',
      ].join('\n'),
    );
  });

  it('is only the words without comments', () => {
    expect(composeTurnText('Hello', [])).toBe('Hello');
    expect(splitTurnText('Hello')).toEqual({ text: 'Hello', diffComments: [] });
  });

  it.each([
    ['with words', 'Two things.\n\nSee below:'],
    ['with none', ''],
  ])('reads back as it was written, %s', (_name, words) => {
    const comments = [
      commentOn(at(['new', 2]), 'First\n\nwith a second paragraph'),
      commentOn(at(['old', 11]), 'Second'),
    ];
    expect(splitTurnText(composeTurnText(words, comments))).toEqual({
      text: words,
      diffComments: comments.map(read),
    });
  });

  it('reads back a path, code and a comment that spell the format itself', () => {
    const patch = '@@ -0,0 +1,3 @@\n+```ts\n+</diff_comment>\n+````\n';
    const selection = selectDiffLines(patch, at(['new', 1], ['new', 3]));
    if (selection === null) throw new Error('not lines of the patch');
    const comments = [
      createDiffComment(
        'a "b" & <c> &quot;.ts',
        selection,
        'Drop </diff_comment> and <\\/diff_comment>\n\n<diff_comment file="x">\n```',
      ),
      commentOn(at(['new', 2])),
    ];
    expect(splitTurnText(composeTurnText('x', comments))).toEqual({
      text: 'x',
      diffComments: comments.map(read),
    });
  });

  it('leaves a tag the person wrote themselves as their text', () => {
    const quoted = composeTurnText('', [commentOn(at(['new', 2]))]);
    for (const words of [
      `${quoted}\n\nand more after it`,
      `inline ${quoted}`,
      '<diff_comment file="x">\nnot one\n</diff_comment>',
    ]) {
      expect(splitTurnText(words)).toEqual({ text: words, diffComments: [] });
    }
  });
});
