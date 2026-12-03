/**
 * The files an external agent changed, as one standard patch each (ADR 0043 §5). The rules under
 * test: whatever a CLI recorded (a full patch, bare hunks, a multi-file patch with Index: lines, a
 * file's raw contents, its text before and after) comes out as the same `diff --git` patch with the
 * same stats; renames, binary files and empty files say what happened; an absolute path inside the
 * agent's folder is shown relative to it; what is too large to keep is left out and said so; and a
 * frame that is not what a daemon sends reports nothing.
 */
import { describe, expect, it } from 'vitest';
import {
  EXTERNAL_FILE_CHANGES_MAX,
  EXTERNAL_FILE_PATCH_MAX_CHARS,
  EXTERNAL_FILE_PATCHES_MAX_CHARS,
  EXTERNAL_FILE_REPORT_MAX_CHARS,
  type ExternalFileChangeReport,
} from '../../../domain/external-agent.js';
import { normalizeFileChanges, sanitizeFileChanges } from '../file-changes.js';

const EDIT =
  'diff --git a/src/a.ts b/src/a.ts\n--- a/src/a.ts\n+++ b/src/a.ts\n@@ -1,2 +1,2 @@\n a\n-b\n+c\n';
const change = (
  path: string,
  operation: ExternalFileChangeReport['operation'],
  extra: Partial<ExternalFileChangeReport> = {},
): ExternalFileChangeReport => ({ path, operation, ...extra });

describe('normalizeFileChanges: one file, whatever the CLI recorded', () => {
  const table: ReadonlyArray<{
    name: string;
    input: Parameters<typeof normalizeFileChanges>[0];
    cwd?: string;
    expected: {
      path: string;
      oldPath?: string;
      operation: string;
      binary: boolean;
      additions: number;
      deletions: number;
      patch: string;
    };
  }> = [
    {
      name: 'a full diff --git patch',
      input: { diff: EDIT, changes: [change('src/a.ts', 'update')] },
      expected: {
        path: 'src/a.ts',
        operation: 'update',
        binary: false,
        additions: 1,
        deletions: 1,
        patch: EDIT,
      },
    },
    {
      name: 'a git patch with index and mode lines (they are dropped)',
      input: {
        diff: 'diff --git a/a.ts b/a.ts\nindex 111..222 100644\n--- a/a.ts\n+++ b/a.ts\n@@ -1 +1 @@\n-a\n+b\n',
        changes: [change('a.ts', 'update')],
      },
      expected: {
        path: 'a.ts',
        operation: 'update',
        binary: false,
        additions: 1,
        deletions: 1,
        patch: 'diff --git a/a.ts b/a.ts\n--- a/a.ts\n+++ b/a.ts\n@@ -1 +1 @@\n-a\n+b\n',
      },
    },
    {
      name: '--- and +++ with no diff --git',
      input: {
        diff: '--- a.ts\n+++ a.ts\n@@ -1 +1 @@\n-a\n+b\n',
        changes: [change('a.ts', 'update')],
      },
      expected: {
        path: 'a.ts',
        operation: 'update',
        binary: false,
        additions: 1,
        deletions: 1,
        patch: 'diff --git a/a.ts b/a.ts\n--- a/a.ts\n+++ b/a.ts\n@@ -1 +1 @@\n-a\n+b\n',
      },
    },
    {
      name: 'bare @@ hunks (Codex)',
      input: { diff: '@@ -1,2 +1,2 @@\n a\n-b\n+c\n', changes: [change('src/a.ts', 'update')] },
      expected: {
        path: 'src/a.ts',
        operation: 'update',
        binary: false,
        additions: 1,
        deletions: 1,
        patch: EDIT,
      },
    },
    {
      name: 'bare hunks of an absolute path, shown relative to the folder',
      input: {
        diff: '@@ -1,2 +1,2 @@\n a\n-b\n+c\n',
        changes: [change('/work/repo/src/a.ts', 'update')],
      },
      cwd: '/work/repo',
      expected: {
        path: 'src/a.ts',
        operation: 'update',
        binary: false,
        additions: 1,
        deletions: 1,
        patch: EDIT,
      },
    },
    {
      name: 'an added file recorded as its raw contents (Codex)',
      input: { diff: 'x\ny\n', changes: [change('n.txt', 'add')] },
      expected: {
        path: 'n.txt',
        operation: 'add',
        binary: false,
        additions: 2,
        deletions: 0,
        patch:
          'diff --git a/n.txt b/n.txt\nnew file mode 100644\n--- /dev/null\n+++ b/n.txt\n@@ -0,0 +1,2 @@\n+x\n+y\n',
      },
    },
    {
      name: 'an added file whose contents lack a final newline',
      input: { diff: 'x\ny', changes: [change('n.txt', 'add')] },
      expected: {
        path: 'n.txt',
        operation: 'add',
        binary: false,
        additions: 2,
        deletions: 0,
        patch:
          'diff --git a/n.txt b/n.txt\nnew file mode 100644\n--- /dev/null\n+++ b/n.txt\n@@ -0,0 +1,2 @@\n+x\n+y\n\\ No newline at end of file\n',
      },
    },
    {
      name: 'a deleted file recorded as its raw contents',
      input: { diff: 'x\ny\n', changes: [change('d.txt', 'delete')] },
      expected: {
        path: 'd.txt',
        operation: 'delete',
        binary: false,
        additions: 0,
        deletions: 2,
        patch:
          'diff --git a/d.txt b/d.txt\ndeleted file mode 100644\n--- a/d.txt\n+++ /dev/null\n@@ -1,2 +0,0 @@\n-x\n-y\n',
      },
    },
    {
      name: 'an added file that is itself a patch file (contents, not the edit)',
      input: {
        diff: 'diff --git a/x b/x\n--- a/x\n+++ b/x\n@@ -1 +1 @@\n-a\n+b\n',
        changes: [change('fix.patch', 'add')],
      },
      expected: {
        path: 'fix.patch',
        operation: 'add',
        binary: false,
        additions: 6,
        deletions: 0,
        patch:
          'diff --git a/fix.patch b/fix.patch\nnew file mode 100644\n--- /dev/null\n+++ b/fix.patch\n@@ -0,0 +1,6 @@\n+diff --git a/x b/x\n+--- a/x\n++++ b/x\n+@@ -1 +1 @@\n+-a\n++b\n',
      },
    },
    {
      name: 'an added file recorded as a patch of it',
      input: {
        diff: 'diff --git a/n.ts b/n.ts\nnew file mode 100644\n--- /dev/null\n+++ b/n.ts\n@@ -0,0 +1 @@\n+x\n',
        changes: [change('n.ts', 'add')],
      },
      expected: {
        path: 'n.ts',
        operation: 'add',
        binary: false,
        additions: 1,
        deletions: 0,
        patch:
          'diff --git a/n.ts b/n.ts\nnew file mode 100644\n--- /dev/null\n+++ b/n.ts\n@@ -0,0 +1 @@\n+x\n',
      },
    },
    {
      name: 'an added file with its text, no patch',
      input: { changes: [change('n.ts', 'add', { after: 'x\n' })] },
      expected: {
        path: 'n.ts',
        operation: 'add',
        binary: false,
        additions: 1,
        deletions: 0,
        patch:
          'diff --git a/n.ts b/n.ts\nnew file mode 100644\n--- /dev/null\n+++ b/n.ts\n@@ -0,0 +1 @@\n+x\n',
      },
    },
    {
      name: 'a deleted file with its text, no patch',
      input: { changes: [change('d.ts', 'delete', { before: 'x\n' })] },
      expected: {
        path: 'd.ts',
        operation: 'delete',
        binary: false,
        additions: 0,
        deletions: 1,
        patch:
          'diff --git a/d.ts b/d.ts\ndeleted file mode 100644\n--- a/d.ts\n+++ /dev/null\n@@ -1 +0,0 @@\n-x\n',
      },
    },
    {
      name: 'an edit with the file before and after (the patch is made)',
      input: { changes: [change('a.ts', 'update', { before: 'a\nb\n', after: 'a\nc\n' })] },
      expected: {
        path: 'a.ts',
        operation: 'update',
        binary: false,
        additions: 1,
        deletions: 1,
        patch: 'diff --git a/a.ts b/a.ts\n--- a/a.ts\n+++ b/a.ts\n@@ -1,2 +1,2 @@\n a\n-b\n+c\n',
      },
    },
    {
      name: 'a recorded patch wins over before and after',
      input: {
        diff: '@@ -1 +1 @@\n-recorded\n+patch\n',
        changes: [change('a.ts', 'update', { before: 'x\n', after: 'y\n' })],
      },
      expected: {
        path: 'a.ts',
        operation: 'update',
        binary: false,
        additions: 1,
        deletions: 1,
        patch: 'diff --git a/a.ts b/a.ts\n--- a/a.ts\n+++ b/a.ts\n@@ -1 +1 @@\n-recorded\n+patch\n',
      },
    },
    {
      name: 'an empty file added',
      input: { changes: [change('e.txt', 'add', { after: '' })] },
      expected: {
        path: 'e.txt',
        operation: 'add',
        binary: false,
        additions: 0,
        deletions: 0,
        patch: 'diff --git a/e.txt b/e.txt\nnew file mode 100644\n',
      },
    },
    {
      name: 'an empty file deleted',
      input: { changes: [change('e.txt', 'delete', { before: '' })] },
      expected: {
        path: 'e.txt',
        operation: 'delete',
        binary: false,
        additions: 0,
        deletions: 0,
        patch: 'diff --git a/e.txt b/e.txt\ndeleted file mode 100644\n',
      },
    },
    {
      name: 'a rename with no edit',
      input: { changes: [change('new.ts', 'rename', { oldPath: 'old.ts' })] },
      expected: {
        path: 'new.ts',
        oldPath: 'old.ts',
        operation: 'rename',
        binary: false,
        additions: 0,
        deletions: 0,
        patch:
          'diff --git a/old.ts b/new.ts\nsimilarity index 100%\nrename from old.ts\nrename to new.ts\n',
      },
    },
    {
      name: 'a rename with an edit',
      input: {
        diff: 'diff --git a/old.ts b/new.ts\nsimilarity index 90%\nrename from old.ts\nrename to new.ts\n--- a/old.ts\n+++ b/new.ts\n@@ -1 +1 @@\n-a\n+b\n',
        changes: [change('new.ts', 'rename', { oldPath: 'old.ts' })],
      },
      expected: {
        path: 'new.ts',
        oldPath: 'old.ts',
        operation: 'rename',
        binary: false,
        additions: 1,
        deletions: 1,
        patch:
          'diff --git a/old.ts b/new.ts\nsimilarity index 90%\nrename from old.ts\nrename to new.ts\n--- a/old.ts\n+++ b/new.ts\n@@ -1 +1 @@\n-a\n+b\n',
      },
    },
    {
      name: 'a binary file the patch says differs',
      input: {
        diff: 'diff --git a/i.dat b/i.dat\nindex 1..2 100644\nBinary files a/i.dat and b/i.dat differ\n',
        changes: [change('i.dat', 'update')],
      },
      expected: {
        path: 'i.dat',
        operation: 'update',
        binary: true,
        additions: 0,
        deletions: 0,
        patch: 'diff --git a/i.dat b/i.dat\nBinary files a/i.dat and b/i.dat differ\n',
      },
    },
    {
      name: 'an image added, nothing recorded of it',
      input: { changes: [change('assets/logo.png', 'add')] },
      expected: {
        path: 'assets/logo.png',
        operation: 'add',
        binary: true,
        additions: 0,
        deletions: 0,
        patch:
          'diff --git a/assets/logo.png b/assets/logo.png\nnew file mode 100644\nBinary files /dev/null and b/assets/logo.png differ\n',
      },
    },
    {
      name: 'a file whose recorded text has NUL bytes',
      input: { changes: [change('blob', 'update', { before: 'a\0b', after: 'a\0c' })] },
      expected: {
        path: 'blob',
        operation: 'update',
        binary: true,
        additions: 0,
        deletions: 0,
        patch: 'diff --git a/blob b/blob\nBinary files a/blob and b/blob differ\n',
      },
    },
    {
      name: 'a file the CLI flagged binary',
      input: { changes: [change('data.bin', 'delete', { binary: true })] },
      expected: {
        path: 'data.bin',
        operation: 'delete',
        binary: true,
        additions: 0,
        deletions: 0,
        patch:
          'diff --git a/data.bin b/data.bin\ndeleted file mode 100644\nBinary files a/data.bin and /dev/null differ\n',
      },
    },
    {
      name: 'a name with a space',
      input: {
        diff: '@@ -1 +1 @@\n-a\n+b\n',
        changes: [change('my dir/my file.ts', 'update')],
      },
      expected: {
        path: 'my dir/my file.ts',
        operation: 'update',
        binary: false,
        additions: 1,
        deletions: 1,
        patch:
          'diff --git "a/my dir/my file.ts" "b/my dir/my file.ts"\n--- "a/my dir/my file.ts"\n+++ "b/my dir/my file.ts"\n@@ -1 +1 @@\n-a\n+b\n',
      },
    },
    {
      name: 'a rewrite too different to compare cheaply (one hunk, old lines out, new lines in)',
      input: {
        changes: [
          change('big.txt', 'update', {
            before: `${Array.from({ length: 3000 }, (_, i) => `old ${i}`).join('\n')}\n`,
            after: `${Array.from({ length: 3000 }, (_, i) => `new ${i}`).join('\n')}\n`,
          }),
        ],
      },
      expected: {
        path: 'big.txt',
        operation: 'update',
        binary: false,
        additions: 3000,
        deletions: 3000,
        patch: expect.stringContaining(
          '@@ -1,3000 +1,3000 @@\n-old 0\n-old 1\n',
        ) as unknown as string,
      },
    },
  ];

  it.each(table)('$name', ({ input, cwd, expected }) => {
    const [result, ...rest] = normalizeFileChanges(input, cwd === undefined ? {} : { cwd });
    expect(rest).toEqual([]);
    expect(result).toEqual(expected);
  });

  it('says nothing changed when before and after are the same', () => {
    expect(
      normalizeFileChanges({
        changes: [change('a.ts', 'update', { before: 'x\n', after: 'x\n' })],
      }),
    ).toEqual([
      {
        path: 'a.ts',
        operation: 'update',
        binary: false,
        additions: 0,
        deletions: 0,
        patch: 'diff --git a/a.ts b/a.ts\n',
      },
    ]);
  });

  it('keeps a change with nothing recorded of it, with no patch to draw', () => {
    expect(normalizeFileChanges({ changes: [change('a.ts', 'update')] })).toEqual([
      { path: 'a.ts', operation: 'update', binary: false, additions: 0, deletions: 0 },
    ]);
  });

  it('keeps a path outside the folder as it was reported', () => {
    const [result] = normalizeFileChanges(
      { changes: [change('/etc/hosts', 'update', { before: 'a\n', after: 'b\n' })] },
      { cwd: '/work/repo' },
    );
    expect(result?.path).toBe('/etc/hosts');
  });

  it('does not take a folder that merely shares a prefix for the agent’s folder', () => {
    const [result] = normalizeFileChanges(
      { changes: [change('/work/repo-other/a.ts', 'add', { after: 'x' })] },
      { cwd: '/work/repo' },
    );
    expect(result?.path).toBe('/work/repo-other/a.ts');
  });
});

describe('normalizeFileChanges: several files', () => {
  const opencode = [
    'Index: a.ts',
    '===================================================================',
    '--- a.ts\t(before)',
    '+++ a.ts\t(after)',
    '@@ -1 +1 @@',
    '-a',
    '+b',
    'Index: dir/b.ts',
    '===================================================================',
    '--- dir/b.ts\t(before)',
    '+++ dir/b.ts\t(after)',
    '@@ -1 +1,2 @@',
    ' c',
    '+d',
    '',
  ].join('\n');

  it('splits an OpenCode patch with Index: lines, one patch per file', () => {
    const result = normalizeFileChanges({
      diff: opencode,
      changes: [change('a.ts', 'update'), change('dir/b.ts', 'update')],
    });
    expect(result.map((c) => [c.path, c.additions, c.deletions])).toEqual([
      ['a.ts', 1, 1],
      ['dir/b.ts', 1, 0],
    ]);
    expect(result[0]?.patch).toBe(
      'diff --git a/a.ts b/a.ts\n--- a/a.ts\n+++ b/a.ts\n@@ -1 +1 @@\n-a\n+b\n',
    );
    expect(result[1]?.patch).toBe(
      'diff --git a/dir/b.ts b/dir/b.ts\n--- a/dir/b.ts\n+++ b/dir/b.ts\n@@ -1 +1,2 @@\n c\n+d\n',
    );
  });

  it('matches files to patches by path, not by order', () => {
    const result = normalizeFileChanges({
      diff: opencode,
      changes: [change('dir/b.ts', 'update'), change('a.ts', 'update')],
    });
    expect(result.map((c) => [c.path, c.additions])).toEqual([
      ['dir/b.ts', 1],
      ['a.ts', 1],
    ]);
  });

  it('matches a relative patch name to an absolute reported path', () => {
    const result = normalizeFileChanges(
      { diff: opencode, changes: [change('/w/a.ts', 'update'), change('/w/dir/b.ts', 'update')] },
      { cwd: '/w' },
    );
    expect(result.map((c) => [c.path, c.patch !== undefined])).toEqual([
      ['a.ts', true],
      ['dir/b.ts', true],
    ]);
  });

  it('lists the files of a patch no change names', () => {
    expect(normalizeFileChanges({ diff: opencode }).map((c) => c.path)).toEqual([
      'a.ts',
      'dir/b.ts',
    ]);
  });

  it('mixes an edit, an added file and a deleted one from one patch', () => {
    const diff = [
      EDIT.trimEnd(),
      'diff --git a/n.ts b/n.ts',
      'new file mode 100644',
      '--- /dev/null',
      '+++ b/n.ts',
      '@@ -0,0 +1 @@',
      '+x',
      'diff --git a/d.ts b/d.ts',
      'deleted file mode 100644',
      '--- a/d.ts',
      '+++ /dev/null',
      '@@ -1 +0,0 @@',
      '-y',
      '',
    ].join('\n');
    expect(
      normalizeFileChanges({ diff }).map((c) => [c.path, c.operation, c.additions, c.deletions]),
    ).toEqual([
      ['src/a.ts', 'update', 1, 1],
      ['n.ts', 'add', 1, 0],
      ['d.ts', 'delete', 0, 1],
    ]);
  });

  it('gives an empty added file in a multi-file patch a header and no hunk', () => {
    const diff = `${EDIT}diff --git a/e.txt b/e.txt\nnew file mode 100644\nindex 0000000..e69de29\n`;
    const result = normalizeFileChanges({
      diff,
      changes: [change('src/a.ts', 'update'), change('e.txt', 'add')],
    });
    expect(result[1]).toEqual({
      path: 'e.txt',
      operation: 'add',
      binary: false,
      additions: 0,
      deletions: 0,
      patch: 'diff --git a/e.txt b/e.txt\nnew file mode 100644\n',
    });
  });

  it('gives each file of a report its own patch from its own before and after', () => {
    const result = normalizeFileChanges({
      changes: [
        change('a.ts', 'update', { before: 'a\n', after: 'b\n' }),
        change('b.ts', 'add', { after: 'x\n' }),
      ],
    });
    expect(result.map((c) => [c.path, c.operation, c.additions, c.deletions])).toEqual([
      ['a.ts', 'update', 1, 1],
      ['b.ts', 'add', 1, 0],
    ]);
  });

  it('reports nothing for nothing', () => {
    expect(normalizeFileChanges({})).toEqual([]);
    expect(normalizeFileChanges({ diff: '   \n', changes: [] })).toEqual([]);
    expect(normalizeFileChanges({ diff: 'just prose, no patch' })).toEqual([]);
  });
});

describe('normalizeFileChanges: what is too large to keep', () => {
  const big = (lines: number) =>
    `${Array.from({ length: lines }, (_, i) => `line ${i}`).join('\n')}\n`;

  it('leaves out one file’s patch over the limit and says so, keeping its stats', () => {
    const lines = Math.ceil(EXTERNAL_FILE_PATCH_MAX_CHARS / 8) + 10;
    const [result] = normalizeFileChanges({
      changes: [change('big.txt', 'add', { after: big(lines) })],
    });
    expect(result?.patch).toBeUndefined();
    expect(result?.truncated).toBe(true);
    expect(result?.additions).toBe(lines);
  });

  it('keeps patches until the whole report reaches its limit, then leaves the rest out', () => {
    const each = Math.floor(EXTERNAL_FILE_PATCH_MAX_CHARS / 12);
    const count = Math.ceil(EXTERNAL_FILE_PATCHES_MAX_CHARS / (each * 12)) + 2;
    const result = normalizeFileChanges({
      changes: Array.from({ length: count }, (_, i) =>
        change(`f${i}.txt`, 'add', { after: big(each) }),
      ),
    });
    const kept = result.filter((c) => c.patch !== undefined);
    const left = result.filter((c) => c.truncated === true);
    expect(kept.length).toBeGreaterThan(0);
    expect(left.length).toBeGreaterThan(0);
    expect(kept.length + left.length).toBe(count);
    expect(kept.reduce((total, c) => total + (c.patch?.length ?? 0), 0)).toBeLessThanOrEqual(
      EXTERNAL_FILE_PATCHES_MAX_CHARS,
    );
  });

  it('reports at most the files a report may carry', () => {
    const result = normalizeFileChanges({
      changes: Array.from({ length: EXTERNAL_FILE_CHANGES_MAX + 20 }, (_, i) =>
        change(`f${i}.txt`, 'add', { after: 'x\n' }),
      ),
    });
    expect(result).toHaveLength(EXTERNAL_FILE_CHANGES_MAX);
  });
});

describe('sanitizeFileChanges: a daemon’s frame is untrusted', () => {
  it('normalises what a well-formed frame reports', () => {
    expect(
      sanitizeFileChanges(
        {
          diff: '@@ -1 +1 @@\n-a\n+b\n',
          changes: [{ path: '/w/a.ts', operation: 'update' }],
        },
        { cwd: '/w' },
      ),
    ).toEqual([
      {
        path: 'a.ts',
        operation: 'update',
        binary: false,
        additions: 1,
        deletions: 1,
        patch: 'diff --git a/a.ts b/a.ts\n--- a/a.ts\n+++ b/a.ts\n@@ -1 +1 @@\n-a\n+b\n',
      },
    ]);
  });

  it('reads a patch that names its own files with no changes listed', () => {
    expect(sanitizeFileChanges({ diff: EDIT })?.map((c) => c.path)).toEqual(['src/a.ts']);
  });

  it.each([
    ['null', null],
    ['a string', 'src/a.ts'],
    ['an array', []],
    ['an object with no changes or diff', { summary: 'x' }],
    ['changes that are not a list', { changes: 'a.ts' }],
    ['an empty list', { changes: [] }],
    ['changes with no path', { changes: [{ operation: 'update' }, null, 3, 'a.ts'] }],
    ['an empty path', { changes: [{ path: '', operation: 'add' }] }],
    ['a path with a NUL', { changes: [{ path: 'a\0b', operation: 'add' }] }],
    ['a path far too long', { changes: [{ path: 'a'.repeat(5000), operation: 'add' }] }],
    ['a diff that is not text', { diff: { a: 1 } }],
  ])('reports nothing for %s', (_name, frame) => {
    expect(sanitizeFileChanges(frame)).toBeUndefined();
  });

  it('reads an unknown operation as an update and ignores fields of the wrong type', () => {
    expect(
      sanitizeFileChanges({
        changes: [{ path: 'a.ts', operation: 'explode', before: 5, after: ['x'], binary: 'yes' }],
      }),
    ).toEqual([{ path: 'a.ts', operation: 'update', binary: false, additions: 0, deletions: 0 }]);
  });

  it('keeps the files of a report whose texts are too large to read, and no patch', () => {
    const huge = 'x'.repeat(EXTERNAL_FILE_REPORT_MAX_CHARS + 1);
    expect(
      sanitizeFileChanges({
        diff: huge,
        changes: [change('a.ts', 'update'), change('b.ts', 'add', { after: huge })],
      })?.map((c) => [c.path, c.patch, c.truncated]),
    ).toEqual([
      ['a.ts', undefined, true],
      ['b.ts', undefined, true],
    ]);
  });
});
