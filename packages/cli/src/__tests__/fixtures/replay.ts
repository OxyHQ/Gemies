/**
 * A stand-in for a coding CLI's binary that prints a checked-in transcript, so an adapter is driven
 * through its real process handling: arguments, a prompt on stdin, output split anywhere.
 */
import { chmodSync, existsSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import type { ActivityEvent, ExternalRuntime } from '../../external/types.js';

const TRANSCRIPTS = fileURLToPath(new URL('./transcripts/', import.meta.url));

export function transcript(name: string): string {
  return readFileSync(join(TRANSCRIPTS, name), 'utf8');
}

export interface Replay {
  /** What the binary prints, from the transcript `<name>.stdout.{jsonl,txt}`. */
  readonly name: string;
  readonly exitCode?: number;
  /** Bytes per write. Small, so lines and characters arrive in pieces. */
  readonly chunkBytes?: number;
}

/** An executable that replays `name`, writing Codex's `--output-last-message` file when it has one. */
export function replayBinary({ name, exitCode = 0, chunkBytes = 97 }: Replay): string {
  const file = (suffix: string): string | null => {
    const path = join(TRANSCRIPTS, `${name}.${suffix}`);
    return existsSync(path) ? path : null;
  };
  const sources = {
    stdout: file('stdout.jsonl') ?? file('stdout.txt'),
    stderr: file('stderr.txt'),
    answer: file('answer.txt'),
  };
  if (!sources.stdout) throw new Error(`No transcript named ${name}`);
  const binary = join(mkdtempSync(join(tmpdir(), 'gemies-replay-')), 'cli.cjs');
  writeFileSync(
    binary,
    `#!/usr/bin/env node
const { readFileSync, writeFileSync } = require('node:fs');
const sources = ${JSON.stringify(sources)};
const answerFlag = process.argv.indexOf('--output-last-message');
if (sources.answer && answerFlag > 0) {
  writeFileSync(process.argv[answerFlag + 1], readFileSync(sources.answer));
}
if (sources.stderr) process.stderr.write(readFileSync(sources.stderr));
const out = readFileSync(sources.stdout);
let at = 0;
const next = () => {
  if (at >= out.length) {
    process.exitCode = ${exitCode};
    return;
  }
  process.stdout.write(out.subarray(at, (at += ${chunkBytes})), () => setImmediate(next));
};
process.stdin.on('end', next).resume();
`,
  );
  chmodSync(binary, 0o755);
  return binary;
}

/** Everything an adapter tells its caller, in the order it told it. */
export type PublicEvent = { delta: string } | { activity: ActivityEvent } | { session: string };

export async function runAdapter(
  runtime: ExternalRuntime,
): Promise<{ events: PublicEvent[]; text?: string; error?: string }> {
  const events: PublicEvent[] = [];
  try {
    const text = await runtime.run({
      prompt: 'Read notes.txt',
      cwd: tmpdir(),
      write: false,
      signal: new AbortController().signal,
      onDelta: (delta) => events.push({ delta }),
      onActivity: (activity) => events.push({ activity }),
      onSession: (session) => events.push({ session }),
    });
    return { events, text };
  } catch (error) {
    return { events, error: (error as Error).message };
  }
}
