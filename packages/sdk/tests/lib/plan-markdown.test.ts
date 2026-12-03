import { describe, expect, it } from 'vitest';
import { englishCopy, spanishCopy } from '../../src/lib/copy';
import { planMarkdown } from '../../src/lib/plan-markdown';

describe('planMarkdown', () => {
  it('numbers the steps, each description under its own', () => {
    expect(
      planMarkdown('Plan', [
        { action: 'Search', description: 'In Gràcia' },
        { action: 'Compare', description: '' },
      ]),
    ).toBe('# Plan\n\n1. Search\n   In Gràcia\n2. Compare\n');
  });

  it('keeps a step that runs over several lines inside its list item', () => {
    expect(planMarkdown('Plan', [{ action: 'Search\nlistings', description: 'a\n\n- b\n' }])).toBe(
      '# Plan\n\n1. Search\n   listings\n   a\n   - b\n',
    );
  });

  it('takes Windows line breaks and long runs of spaces from a model', () => {
    const spaces = ' '.repeat(100_000);
    expect(
      planMarkdown('Plan', [{ action: `a${spaces}b`, description: `c\r\n${spaces}\r\nd` }]),
    ).toBe(`# Plan\n\n1. a${spaces}b\n   c\n   d\n`);
  });
});

describe('the plan card’s words', () => {
  it.each(['collapse', 'copy', 'download', 'downloadFailed', 'expand'])(
    'has planCard.%s in English and Spanish',
    (name) => {
      const key = `planCard.${name}`;
      expect(englishCopy(key)).not.toBe(key);
      expect(spanishCopy(key)).not.toBe(key);
      expect(spanishCopy(key)).not.toBe(englishCopy(key));
    },
  );
});
