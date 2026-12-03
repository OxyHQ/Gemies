import { describe, expect, it } from 'vitest';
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
