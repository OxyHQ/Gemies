import { describe, expect, it } from 'vitest';
import {
  COMMAND_OUTPUT_VIEW_CHARS,
  displayOutput,
  stripAnsi,
} from '../../src/runtime/thread/command-output';

/**
 * A command's output as a conversation draws it: what a terminal would show, with the terminal's
 * control codes gone, so what is on screen is text and what is copied is the same text.
 */

const ESC = String.fromCharCode(0x1b);
const BEL = String.fromCharCode(0x07);

describe('stripAnsi', () => {
  it('removes colours and cursor moves, and keeps the words', () => {
    expect(stripAnsi(`${ESC}[31mFAIL${ESC}[0m ${ESC}[1;32mok${ESC}[0m${ESC}[2K${ESC}[1A`)).toBe(
      'FAIL ok',
    );
  });

  it('removes a terminal title and a hyperlink, with either terminator', () => {
    expect(stripAnsi(`${ESC}]0;title${BEL}x`)).toBe('x');
    expect(stripAnsi(`${ESC}]8;;https://x.test${ESC}\\link${ESC}]8;;${ESC}\\`)).toBe('link');
  });

  it('drops bells and other control bytes but keeps tabs and newlines', () => {
    expect(stripAnsi(`a${BEL}\tb\nc${String.fromCharCode(0)}`)).toBe('a\tb\nc');
  });

  it('leaves text with no escapes as it is', () => {
    expect(stripAnsi('plain [brackets] and ] ')).toBe('plain [brackets] and ] ');
  });
});

describe('displayOutput', () => {
  it('shows a progress bar redrawn in place as the last thing it drew', () => {
    expect(displayOutput('10%\r50%\r100%\ndone\n')).toBe('100%\ndone\n');
  });

  it('treats a Windows newline as a newline', () => {
    expect(displayOutput('a\r\nb\r\n')).toBe('a\nb\n');
  });

  it('keeps the end of an output longer than the view holds', () => {
    const text = `${'x'.repeat(COMMAND_OUTPUT_VIEW_CHARS)}END`;
    const shown = displayOutput(text);
    expect(shown).toHaveLength(COMMAND_OUTPUT_VIEW_CHARS);
    expect(shown.endsWith('END')).toBe(true);
  });
});
