import { appendFileSync, mkdtempSync, renameSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { followFile, sizeOf, tailLines } from '../logs.js';

/** `gemies logs`: the tail of the daemon's log, and following it. */
const dirs: string[] = [];
const scratch = () => {
  const dir = mkdtempSync(join(tmpdir(), 'gemies-logs-'));
  dirs.push(dir);
  return dir;
};
afterEach(() => {
  for (const dir of dirs.splice(0)) rmSync(dir, { recursive: true, force: true });
});

const numbered = (count: number) => Array.from({ length: count }, (_, i) => `line ${i + 1}`);

describe('tailLines', () => {
  it('returns the last lines, in order, without the trailing newline', () => {
    const path = join(scratch(), 'daemon.log');
    writeFileSync(path, `${numbered(10).join('\n')}\n`);
    expect(tailLines(path, 3)).toEqual(['line 8', 'line 9', 'line 10']);
  });

  it('returns everything when the file has fewer lines, with or without a final newline', () => {
    const path = join(scratch(), 'daemon.log');
    writeFileSync(path, 'a\nb');
    expect(tailLines(path, 40)).toEqual(['a', 'b']);
    writeFileSync(path, 'a\nb\n');
    expect(tailLines(path, 40)).toEqual(['a', 'b']);
  });

  it('is empty for a missing or empty file or a count of 0', () => {
    const dir = scratch();
    expect(tailLines(join(dir, 'none.log'), 5)).toEqual([]);
    writeFileSync(join(dir, 'empty.log'), '');
    expect(tailLines(join(dir, 'empty.log'), 5)).toEqual([]);
    writeFileSync(join(dir, 'x.log'), 'a\n');
    expect(tailLines(join(dir, 'x.log'), 0)).toEqual([]);
  });

  it('reads a log far larger than one chunk without cutting a line or a character', () => {
    const path = join(scratch(), 'daemon.log');
    const lines = Array.from(
      { length: 20_000 },
      (_, i) => `2026-12-03T10:00:00Z [Codex · ñ] event ${i}`,
    );
    writeFileSync(path, `${lines.join('\n')}\n`);
    expect(tailLines(path, 3)).toEqual(lines.slice(-3));
    expect(tailLines(path, 1500)).toEqual(lines.slice(-1500));
  });
});

describe('followFile', () => {
  const until = async (check: () => boolean) => {
    const deadline = Date.now() + 3000;
    while (!check()) {
      if (Date.now() > deadline) throw new Error('timed out');
      await new Promise((r) => setTimeout(r, 5));
    }
  };

  it('prints what is appended, survives the log rotating, and stops when aborted', async () => {
    const dir = scratch();
    const path = join(dir, 'daemon.log');
    writeFileSync(path, 'old\n');
    const seen: string[] = [];
    const controller = new AbortController();
    const following = followFile({
      path,
      write: (text) => seen.push(text),
      signal: controller.signal,
      offset: sizeOf(path),
      intervalMs: 5,
    });
    appendFileSync(path, 'first\n');
    await until(() => seen.join('') === 'first\n');
    // The daemon moves a log past 5 MB to `.1` and starts a new one.
    renameSync(path, `${path}.1`);
    writeFileSync(path, 'after\n');
    await until(() => seen.join('') === 'first\nafter\n');
    controller.abort();
    await following;
  });

  it('waits for a log that does not exist yet', async () => {
    const path = join(scratch(), 'daemon.log');
    const seen: string[] = [];
    const controller = new AbortController();
    const following = followFile({
      path,
      write: (text) => seen.push(text),
      signal: controller.signal,
      intervalMs: 5,
    });
    writeFileSync(path, 'born\n');
    await until(() => seen.join('') === 'born\n');
    controller.abort();
    await following;
  });
});
