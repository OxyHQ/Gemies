/**
 * A command's output as the thread draws it: plain text, readable, bounded.
 *
 * What a CLI prints is for a terminal: colour escapes, a progress bar redrawn in place with `\r`,
 * a bell. None of that means anything in a conversation, and rendering escapes is how terminal
 * output becomes a way to put things on a person's screen, so they are removed rather than drawn.
 * The text that remains is what a person would copy.
 */

/** Characters of output the thread holds and draws at most (the server sends no more than its tail). */
export const COMMAND_OUTPUT_VIEW_CHARS = 32 * 1024;

// Control Sequence Introducer (`ESC [ … final`), Operating System Command (`ESC ] … BEL | ST`), and the
// two-character escapes (`ESC c`, `ESC =`…). Built from char codes so no control byte is written in
// the source.
const ESC = String.fromCharCode(0x1b);
const BEL = String.fromCharCode(0x07);
const CSI = new RegExp(`${ESC}\\[[0-?]*[ -/]*[@-~]`, 'g');
const OSC = new RegExp(`${ESC}\\][^${BEL}${ESC}]*(?:${BEL}|${ESC}\\\\)`, 'g');
const SHORT = new RegExp(`${ESC}[@-Z\\\\-_=>]`, 'g');
// Every control character but tab and newline (and `\r`, handled on its own).
const CONTROLS = new RegExp(
  `[${String.fromCharCode(0)}-${String.fromCharCode(8)}${String.fromCharCode(0x0b)}${String.fromCharCode(0x0c)}${String.fromCharCode(0x0e)}-${String.fromCharCode(0x1f)}${String.fromCharCode(0x7f)}]`,
  'g',
);

/** `text` without terminal escapes, bells and the like. */
export function stripAnsi(text: string): string {
  return text.replace(OSC, '').replace(CSI, '').replace(SHORT, '').replace(CONTROLS, '');
}

/**
 * A line a progress bar redrew with `\r` is the last thing it drew; `\r\n` is a newline.
 */
function settleCarriageReturns(text: string): string {
  if (!text.includes('\r')) return text;
  return text
    .replace(/\r\n/g, '\n')
    .split('\n')
    .map((line) => {
      const last = line.lastIndexOf('\r');
      return last === -1 ? line : line.slice(last + 1);
    })
    .join('\n');
}

/** What the thread draws for a step's output. */
export function displayOutput(raw: string): string {
  const text = settleCarriageReturns(stripAnsi(raw));
  return text.length > COMMAND_OUTPUT_VIEW_CHARS ? text.slice(-COMMAND_OUTPUT_VIEW_CHARS) : text;
}
