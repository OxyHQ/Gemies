import { describe, expect, it } from 'vitest';
import {
  fileChangeName,
  fileChangesOf,
  fileChangeTotals,
  patchLines,
  turnFileChanges,
} from '../../src/runtime/thread/file-changes';
import type { ToolInvocation } from '../../src/runtime/types';

/**
 * The files an external agent changed, read from the tool result that carries them (ADR 0043 §5).
 * The result is what the API's `alia.tool_result` frame and the stored message hold: one standard
 * patch per file. The rules under test: a finished edit call yields its files in order; an entry
 * that is not a change is left out, and a call that carries none yields none; totals count a file
 * edited twice once; and a patch reads as numbered lines for a view that draws only text.
 */

const PATCH =
  'diff --git a/src/a.ts b/src/a.ts\n--- a/src/a.ts\n+++ b/src/a.ts\n@@ -1,2 +1,2 @@\n a\n-b\n+c\n';

const edit = (changes: unknown, state: ToolInvocation['state'] = 'result'): ToolInvocation => ({
  toolCallId: 'ext_e1',
  toolName: 'Edit',
  state,
  result: { status: 'done', summary: 'src/a.ts', changes },
});

const wire = {
  path: 'src/a.ts',
  operation: 'update',
  binary: false,
  additions: 1,
  deletions: 1,
  patch: PATCH,
};

describe('fileChangesOf', () => {
  it('reads the files of a finished edit, in the order the call reported them', () => {
    const second = {
      path: 'src/new.ts',
      operation: 'add',
      binary: false,
      additions: 3,
      deletions: 0,
    };
    expect(fileChangesOf(edit([wire, second]))).toEqual([
      { ...wire, truncated: false, key: 'ext_e1:0' },
      { ...second, truncated: false, key: 'ext_e1:1' },
    ]);
  });

  it('keeps a rename’s old path, a binary flag and a left-out patch', () => {
    const [change] = fileChangesOf(
      edit([
        {
          path: 'b.png',
          oldPath: 'a.png',
          operation: 'rename',
          binary: true,
          additions: 0,
          deletions: 0,
          truncated: true,
        },
      ]),
    );
    expect(change).toMatchObject({
      oldPath: 'a.png',
      operation: 'rename',
      binary: true,
      truncated: true,
    });
    expect(change?.patch).toBeUndefined();
  });

  it.each([
    ['a call still running', edit([wire], 'call')],
    ['a result with no changes', { ...edit([]), result: { status: 'done' } }],
    ['a result that is not an object', { ...edit([]), result: 'done' }],
    ['no result at all', { toolCallId: 'x', toolName: 'Edit', state: 'result' as const }],
    ['changes that are not a list', edit({ path: 'a' })],
    ['an empty list', edit([])],
  ])('reads none from %s', (_name, call) => {
    expect(fileChangesOf(call as ToolInvocation)).toEqual([]);
  });

  it('leaves out an entry that is not a change, and fixes a number that is not one', () => {
    const changes = fileChangesOf(
      edit([
        null,
        'a.ts',
        { operation: 'update' },
        { path: '', operation: 'update' },
        { path: 'a.ts', operation: 'explode' },
        { path: 'ok.ts', operation: 'update', additions: -4, deletions: 'many', patch: 5 },
      ]),
    );
    expect(changes).toEqual([
      {
        path: 'ok.ts',
        operation: 'update',
        binary: false,
        additions: 0,
        deletions: 0,
        truncated: false,
        key: 'ext_e1:5',
      },
    ]);
  });
});

describe('turnFileChanges and fileChangeTotals', () => {
  const calls: ToolInvocation[] = [
    edit([wire, { ...wire, path: 'src/b.ts', additions: 2, deletions: 0 }]),
    { ...edit([wire]), toolCallId: 'ext_e2' },
    { toolCallId: 'ext_r', toolName: 'Read', state: 'result', result: { status: 'done' } },
  ];

  it('collects the files of every call of a turn, keeping each edit its own', () => {
    expect(turnFileChanges(calls).map((c) => c.key)).toEqual(['ext_e1:0', 'ext_e1:1', 'ext_e2:0']);
  });

  it('counts a file edited twice as one file, and adds every line', () => {
    expect(fileChangeTotals(turnFileChanges(calls))).toEqual({
      files: 2,
      additions: 4,
      deletions: 2,
    });
  });

  it('is empty for nothing', () => {
    expect(fileChangeTotals([])).toEqual({ files: 0, additions: 0, deletions: 0 });
  });
});

describe('fileChangeName', () => {
  it.each([
    ['src/a.ts', 'a.ts'],
    ['a.ts', 'a.ts'],
    ['C:\\work\\a.ts', 'a.ts'],
    ['dir/', 'dir/'],
  ])('%s is %s', (path, name) => {
    expect(fileChangeName(path)).toBe(name);
  });
});

describe('patchLines', () => {
  it('numbers the lines of a patch and tells added, removed and context apart', () => {
    expect(patchLines(PATCH)).toEqual([
      { kind: 'hunk', text: '@@ -1,2 +1,2 @@' },
      { kind: 'context', text: 'a', oldLine: 1, newLine: 1 },
      { kind: 'delete', text: 'b', oldLine: 2 },
      { kind: 'add', text: 'c', newLine: 2 },
    ]);
  });

  it('starts numbering where each hunk says, and keeps the no-newline note', () => {
    const lines = patchLines(
      'diff --git a/x b/x\n--- a/x\n+++ b/x\n@@ -10 +10,2 @@\n-a\n\\ No newline at end of file\n+b\n+c\n@@ -40,2 +41,2 @@\n x\n-y\n+z\n',
    );
    expect(lines).toEqual([
      { kind: 'hunk', text: '@@ -10 +10,2 @@' },
      { kind: 'delete', text: 'a', oldLine: 10 },
      { kind: 'note', text: 'No newline at end of file' },
      { kind: 'add', text: 'b', newLine: 10 },
      { kind: 'add', text: 'c', newLine: 11 },
      { kind: 'hunk', text: '@@ -40,2 +41,2 @@' },
      { kind: 'context', text: 'x', oldLine: 40, newLine: 41 },
      { kind: 'delete', text: 'y', oldLine: 41 },
      { kind: 'add', text: 'z', newLine: 42 },
    ]);
  });

  it('draws a new file’s lines from 1', () => {
    expect(
      patchLines(
        'diff --git a/n b/n\nnew file mode 100644\n--- /dev/null\n+++ b/n\n@@ -0,0 +1,2 @@\n+x\n+y\n',
      ).map((l) => ('newLine' in l ? l.newLine : l.kind)),
    ).toEqual(['hunk', 1, 2]);
  });

  it.each([
    ['a patch of headers only', 'diff --git a/e b/e\nnew file mode 100644\n'],
    ['a binary file', 'diff --git a/i.png b/i.png\nBinary files a/i.png and b/i.png differ\n'],
    ['nothing', ''],
  ])('has no lines for %s', (_name, patch) => {
    expect(patchLines(patch)).toEqual([]);
  });

  it('stops at the next file of a patch it was handed whole', () => {
    expect(
      patchLines(`${PATCH}diff --git a/z b/z\n--- a/z\n+++ b/z\n@@ -1 +1 @@\n-z\n+y\n`),
    ).toHaveLength(4);
  });
});
