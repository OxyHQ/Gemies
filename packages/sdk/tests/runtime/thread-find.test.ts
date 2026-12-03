import { describe, expect, it } from 'vitest';
import { composeTurnText, type DiffComment } from '../../src/runtime/thread/diff-comments';
import {
  findMatches,
  stepMatch,
  threadTurns,
  visibleText,
} from '../../src/runtime/thread/thread-find';
import type { Message } from '../../src/runtime/types';

const question = (id: string, content: Message['content']): Message => ({
  id,
  role: 'user',
  content,
});
const reply = (id: string, content: string): Message => ({ id, role: 'assistant', content });

describe('what a row shows', () => {
  it('is a reply without its Markdown, keeping code and names as written', () => {
    const text = visibleText(
      reply(
        'a',
        '## Plan\n\n- Run **the [tests](https://example.test/hidden)** with `bun`\n```sh\necho *_ok_*\n```\nKeep snake_case_name and 2 * 3.',
      ),
    );
    expect(text).toBe('Plan Run the tests with bun echo *_ok_* Keep snake_case_name and 2 * 3.');
  });

  it('is a question exactly as typed', () => {
    expect(visibleText(question('q', 'what is **this**?'))).toBe('what is **this**?');
  });

  const comment: DiffComment = {
    id: 'k1',
    path: 'src/deep/parser.ts',
    range: { from: { side: 'new', line: 1 }, to: { side: 'new', line: 1 } },
    lines: { side: 'new', start: 1, end: 1 },
    snippet: '+const hidden = 1;',
    text: 'Keep the old name',
  };

  it('is a question’s words and what its diff comments say, never the block that carries them', () => {
    const asked = question('q', composeTurnText('Please fix', [comment]));
    expect(visibleText(asked)).toBe('Please fix parser.ts Keep the old name');
    expect(findMatches([asked], 'old name')).toEqual(['q']);
    expect(findMatches([asked], 'diff_comment')).toEqual([]);
    expect(findMatches([asked], 'hidden')).toEqual([]);
  });

  it('names a turn that was only comments by what they say', () => {
    expect(threadTurns([question('q', composeTurnText('', [comment]))])).toEqual([
      { id: 'q', preview: 'parser.ts Keep the old name' },
    ]);
  });
});

describe('find', () => {
  const rows = [
    question('q1', 'Dame la información'),
    reply('a1', 'Aquí va la **INFORMACION** pedida'),
    question('q2', [{ type: 'image_url', image_url: { url: 'https://example.test/info.png' } }]),
    reply('a2', 'See [the docs](https://example.test/informacion)'),
  ];

  it('matches visible words whatever their case or accents, in reading order', () => {
    expect(findMatches(rows, 'informacion')).toEqual(['q1', 'a1']);
    expect(findMatches(rows, '  INFORMACIÓN ')).toEqual(['q1', 'a1']);
  });

  it('finds nothing for an empty query', () => {
    expect(findMatches(rows, '')).toEqual([]);
    expect(findMatches(rows, '   ')).toEqual([]);
  });

  it('reuses an unchanged query and picks up edits, reordered history and a different account', () => {
    const original = findMatches(rows, 'información');
    expect(findMatches(rows, ' INFORMACION ')).toBe(original);
    const edited = reply('a1', 'otra cosa');
    expect(findMatches([edited, rows[0]!], 'información')).toEqual(['q1']);
    expect(findMatches([rows[1]!, rows[0]!], 'información')).toEqual(['a1', 'q1']);
    expect(findMatches([question('q1', 'una pregunta distinta')], 'información')).toEqual([]);
    expect(findMatches(rows, 'información')).toBe(original);
  });

  it('keeps a whole grapheme at the end of the turn preview', () => {
    const family = '👩‍👩‍👧‍👦';
    const prefix = 'a'.repeat(119);
    expect(threadTurns([question('q', prefix + family + '!')])).toEqual([
      { id: 'q', preview: prefix + family },
    ]);
  });

  it('wraps at both ends', () => {
    expect(stepMatch(0, -1, 3)).toBe(2);
    expect(stepMatch(2, 1, 3)).toBe(0);
    expect(stepMatch(0, 1, 0)).toBe(-1);
  });

  it('lists a turn per question', () => {
    expect(threadTurns(rows)).toEqual([
      { id: 'q1', preview: 'Dame la información' },
      { id: 'q2', preview: '' },
    ]);
  });
});
