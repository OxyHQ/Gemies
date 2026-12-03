/**
 * `gemies logs`: the tail of the daemon's own log, optionally followed. Reads the file directly, so it
 * works whether or not a service is installed.
 */
import { closeSync, fstatSync, openSync, readSync, statSync } from 'node:fs';
import { StringDecoder } from 'node:string_decoder';

export const DEFAULT_LOG_LINES = 40;

const CHUNK = 64 * 1024;

/** The last `count` lines of the file (fewer when it has fewer); empty when it is missing. */
export function tailLines(path: string, count: number): string[] {
  if (count <= 0) return [];
  let fd: number;
  try {
    fd = openSync(path, 'r');
  } catch {
    return [];
  }
  try {
    let position = fstatSync(fd).size;
    const chunks: Buffer[] = [];
    let newlines = 0;
    // Reading backwards until there are more line breaks than lines wanted (one more than `count`,
    // so the first line returned is whole), or the file starts.
    while (position > 0 && newlines <= count) {
      const length = Math.min(CHUNK, position);
      position -= length;
      const buffer = Buffer.alloc(length);
      readSync(fd, buffer, 0, length, position);
      for (const byte of buffer) if (byte === 0x0a) newlines += 1;
      chunks.unshift(buffer);
    }
    const lines = Buffer.concat(chunks).toString('utf8').split('\n');
    if (lines[lines.length - 1] === '') lines.pop();
    // A start in the middle of the file may have cut the first line in half.
    const whole = position > 0 ? lines.slice(1) : lines;
    return whole.slice(-count);
  } finally {
    closeSync(fd);
  }
}

export interface FollowInput {
  readonly path: string;
  readonly write: (text: string) => void;
  readonly signal: AbortSignal;
  /** Where to start; defaults to the file's current end. */
  readonly offset?: number;
  readonly intervalMs?: number;
}

/**
 * Writes what is appended to the file until aborted. A file that shrinks (the log rotated to `.1`)
 * is read again from its start; one that does not exist yet is waited for.
 */
export async function followFile(input: FollowInput): Promise<void> {
  const { path, write, signal } = input;
  const decoder = new StringDecoder('utf8');
  let offset = input.offset ?? sizeOf(path);
  while (!signal.aborted) {
    const size = sizeOf(path);
    if (size < offset) offset = 0;
    if (size > offset) {
      const text = readRange(path, offset, size);
      offset = size;
      if (text.length > 0) write(decoder.write(text));
    }
    await new Promise<void>((resolve) => {
      const timer = setTimeout(resolve, input.intervalMs ?? 500);
      signal.addEventListener(
        'abort',
        () => {
          clearTimeout(timer);
          resolve();
        },
        { once: true },
      );
    });
  }
}

export function sizeOf(path: string): number {
  try {
    return statSync(path).size;
  } catch {
    return 0;
  }
}

function readRange(path: string, from: number, to: number): Buffer {
  let fd: number;
  try {
    fd = openSync(path, 'r');
  } catch {
    return Buffer.alloc(0);
  }
  try {
    const buffer = Buffer.alloc(to - from);
    const read = readSync(fd, buffer, 0, buffer.length, from);
    return buffer.subarray(0, read);
  } finally {
    closeSync(fd);
  }
}
