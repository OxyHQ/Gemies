import { describe, expect, it } from 'vitest';
import { type Platform, processMessage } from '../../src/runtime/thread/message-processor';

/**
 * The tags a reply carries for one platform or the other. The rules under test: the app drops what
 * only Telegram acts on and keeps its own components, Telegram the other way round, any other drops
 * both; a block goes from its opening tag to the first closing one, with the space after it; a tag
 * with no partner stays as written; and the work grows with the text, not with its square.
 */

const text = (content: string, platform: Platform = 'app') =>
  processMessage(content, platform).text;

const TELEGRAM =
  '[REACT:👍] [ALIA_TGIMAGE url="a.png"]\n[TGLINKS title="x"]\none\n[/TGLINKS]\n[TGDOC id=1] Hello';
const APP =
  '[COMPACTLIST title="x"]\n- a\n[/COMPACTLIST]\n[ALIA_BANNER]b[/ALIA_BANNER] [COMPARISON]c[/COMPARISON] [TIMELINE]d[/TIMELINE] [IMAGE src=a][CREDIBILITY 3] Hello';

describe('processMessage', () => {
  it('drops Telegram’s tags in the app, and keeps the app’s own', () => {
    expect(text(TELEGRAM)).toBe('Hello');
    expect(text(APP)).toBe(APP);
  });

  it('drops the app’s components for Telegram, and keeps its tags', () => {
    expect(text(APP, 'telegram')).toBe('Hello');
    expect(text(TELEGRAM, 'telegram')).toBe(TELEGRAM);
  });

  it('drops both anywhere else', () => {
    expect(text(`${TELEGRAM}\n${APP}`, 'sms' as Platform)).toBe('Hello\n Hello');
  });

  it('drops a title wherever it is read', () => {
    expect(text('[TITLE]x[/TITLE]Hello<TITRE>y</TITRE>')).toBe('Hello');
  });

  it('takes a block to its first closing tag, each block on its own', () => {
    expect(text('a [TGLINKS]1 [TGLINKS]2[/TGLINKS] b [TGLINKS]3[/ALIA_TGLINKS] c')).toBe('a b c');
  });

  it('leaves a tag with no partner as written', () => {
    const open = 'a [TGLINKS] b';
    const close = 'a [/TGLINKS] b [REACT:] [TGDOC';
    expect(text(open)).toBe(open);
    expect(text(close)).toBe(close);
  });

  it.each([
    '[REACT:',
    '[TGIMAGE',
    '[TGLINKS]',
    '[TGLINKS',
    '[COMPACTLIST]',
    '[COMPACTLIST',
    '[IMAGE',
  ])('reads a long run of unclosed %s markers once', (marker) => {
    // Read once per marker, this much text would take far longer than a test is given.
    const run = marker.repeat(100_000);
    for (const platform of ['app', 'telegram', 'sms' as Platform] as const) {
      expect(text(run, platform)).toBe(run);
    }
  });
});
