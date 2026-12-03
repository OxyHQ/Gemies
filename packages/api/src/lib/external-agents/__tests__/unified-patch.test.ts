/**
 * Reading and writing unified patches (ADR 0043 §5). The rules under test: every form a coding CLI
 * writes a patch in is split into one section per file with its names, flags and hunks; a hunk is
 * followed by its line counts, so a removed line that looks like a file header stays a line; and a
 * section is written back as one `diff --git` patch.
 */
import { describe, expect, it } from 'vitest';
import { formatGitPatch, parsePatchSections } from '../unified-patch.js';

const GIT = [
  'diff --git a/src/a.ts b/src/a.ts',
  'index 1111111..2222222 100644',
  '--- a/src/a.ts',
  '+++ b/src/a.ts',
  '@@ -1,3 +1,3 @@',
  ' one',
  '-two',
  '+TWO',
  ' three',
  '',
].join('\n');

describe('parsePatchSections', () => {
  const summary = (text: string) =>
    parsePatchSections(text).map((s) => ({
      oldPath: s.oldPath,
      newPath: s.newPath,
      newFile: s.newFile,
      deletedFile: s.deletedFile,
      renamed: s.renamed,
      binary: s.binary,
      hunks: s.hunks.length,
      additions: s.additions,
      deletions: s.deletions,
    }));

  const forms: ReadonlyArray<{
    name: string;
    patch: string;
    expected: ReturnType<typeof summary>;
  }> = [
    {
      name: 'a full git patch',
      patch: GIT,
      expected: [
        {
          oldPath: 'src/a.ts',
          newPath: 'src/a.ts',
          newFile: false,
          deletedFile: false,
          renamed: false,
          binary: false,
          hunks: 1,
          additions: 1,
          deletions: 1,
        },
      ],
    },
    {
      name: '--- and +++ lines with no diff --git',
      patch: '--- src/a.ts\n+++ src/a.ts\n@@ -1 +1 @@\n-a\n+b\n',
      expected: [
        {
          oldPath: 'src/a.ts',
          newPath: 'src/a.ts',
          newFile: false,
          deletedFile: false,
          renamed: false,
          binary: false,
          hunks: 1,
          additions: 1,
          deletions: 1,
        },
      ],
    },
    {
      name: 'a plain diff -u with a/ and b/ prefixes and timestamps',
      patch:
        '--- a/x.ts\t2026-01-01 10:00:00\n+++ b/x.ts\t2026-01-02 10:00:00\n@@ -1 +1 @@\n-a\n+b\n',
      expected: [
        {
          oldPath: 'x.ts',
          newPath: 'x.ts',
          newFile: false,
          deletedFile: false,
          renamed: false,
          binary: false,
          hunks: 1,
          additions: 1,
          deletions: 1,
        },
      ],
    },
    {
      name: 'bare hunks, as Codex records them',
      patch: '@@ -1,2 +1,2 @@\n a\n-b\n+c\n',
      expected: [
        {
          oldPath: undefined,
          newPath: undefined,
          newFile: false,
          deletedFile: false,
          renamed: false,
          binary: false,
          hunks: 1,
          additions: 1,
          deletions: 1,
        },
      ],
    },
    {
      name: 'an OpenCode patch for two files, an Index: line before each',
      patch: [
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
      ].join('\n'),
      expected: [
        {
          oldPath: 'a.ts',
          newPath: 'a.ts',
          newFile: false,
          deletedFile: false,
          renamed: false,
          binary: false,
          hunks: 1,
          additions: 1,
          deletions: 1,
        },
        {
          oldPath: 'dir/b.ts',
          newPath: 'dir/b.ts',
          newFile: false,
          deletedFile: false,
          renamed: false,
          binary: false,
          hunks: 1,
          additions: 1,
          deletions: 0,
        },
      ],
    },
    {
      name: 'a new file',
      patch:
        'diff --git a/n.ts b/n.ts\nnew file mode 100644\n--- /dev/null\n+++ b/n.ts\n@@ -0,0 +1,2 @@\n+x\n+y\n',
      expected: [
        {
          oldPath: null,
          newPath: 'n.ts',
          newFile: true,
          deletedFile: false,
          renamed: false,
          binary: false,
          hunks: 1,
          additions: 2,
          deletions: 0,
        },
      ],
    },
    {
      name: 'a deleted file',
      patch:
        'diff --git a/d.ts b/d.ts\ndeleted file mode 100644\n--- a/d.ts\n+++ /dev/null\n@@ -1,2 +0,0 @@\n-x\n-y\n',
      expected: [
        {
          oldPath: 'd.ts',
          newPath: null,
          newFile: false,
          deletedFile: true,
          renamed: false,
          binary: false,
          hunks: 1,
          additions: 0,
          deletions: 2,
        },
      ],
    },
    {
      name: 'a rename with no edit',
      patch:
        'diff --git a/old.ts b/new.ts\nsimilarity index 100%\nrename from old.ts\nrename to new.ts\n',
      expected: [
        {
          oldPath: 'old.ts',
          newPath: 'new.ts',
          newFile: false,
          deletedFile: false,
          renamed: true,
          binary: false,
          hunks: 0,
          additions: 0,
          deletions: 0,
        },
      ],
    },
    {
      name: 'a binary file',
      patch:
        'diff --git a/i.png b/i.png\nindex 1..2 100644\nBinary files a/i.png and b/i.png differ\n',
      expected: [
        {
          oldPath: 'i.png',
          newPath: 'i.png',
          newFile: false,
          deletedFile: false,
          renamed: false,
          binary: true,
          hunks: 0,
          additions: 0,
          deletions: 0,
        },
      ],
    },
    {
      name: 'an empty new file (a header and no hunk)',
      patch: 'diff --git a/e.txt b/e.txt\nnew file mode 100644\nindex 0000000..e69de29\n',
      expected: [
        {
          oldPath: 'e.txt',
          newPath: 'e.txt',
          newFile: true,
          deletedFile: false,
          renamed: false,
          binary: false,
          hunks: 0,
          additions: 0,
          deletions: 0,
        },
      ],
    },
    {
      name: 'a quoted name with a space',
      patch:
        'diff --git "a/my file.ts" "b/my file.ts"\n--- "a/my file.ts"\n+++ "b/my file.ts"\n@@ -1 +1 @@\n-a\n+b\n',
      expected: [
        {
          oldPath: 'my file.ts',
          newPath: 'my file.ts',
          newFile: false,
          deletedFile: false,
          renamed: false,
          binary: false,
          hunks: 1,
          additions: 1,
          deletions: 1,
        },
      ],
    },
    {
      name: 'an unquoted name with a space',
      patch:
        'diff --git a/my file.ts b/my file.ts\n--- a/my file.ts\n+++ b/my file.ts\n@@ -1 +1 @@\n-a\n+b\n',
      expected: [
        {
          oldPath: 'my file.ts',
          newPath: 'my file.ts',
          newFile: false,
          deletedFile: false,
          renamed: false,
          binary: false,
          hunks: 1,
          additions: 1,
          deletions: 1,
        },
      ],
    },
    { name: 'a file’s raw contents', patch: 'const a = 1;\nconst b = 2;\n', expected: [] },
    { name: 'nothing', patch: '', expected: [] },
  ];

  it.each(forms)('reads $name', ({ patch, expected }) => {
    expect(summary(patch)).toEqual(expected);
  });

  it('follows hunks by their counts: a removed line that reads like a file header is a line', () => {
    const patch = [
      'diff --git a/a.md b/a.md',
      '--- a/a.md',
      '+++ b/a.md',
      '@@ -1,3 +1,3 @@',
      ' title',
      '--- not a header',
      '+++ not a header either',
      ' end',
      '',
    ].join('\n');
    const [section, ...rest] = parsePatchSections(patch);
    expect(rest).toEqual([]);
    expect(section?.hunks).toHaveLength(1);
    expect(section?.deletions).toBe(1);
    expect(section?.additions).toBe(1);
    expect(section?.hunks[0]).toContain('--- not a header');
  });

  it('keeps the no-newline marker with its hunk', () => {
    const [section] = parsePatchSections(
      '--- a\n+++ a\n@@ -1 +1 @@\n-x\n\\ No newline at end of file\n+y\n\\ No newline at end of file\n',
    );
    expect(section?.hunks[0]).toEqual([
      '@@ -1 +1 @@',
      '-x',
      '\\ No newline at end of file',
      '+y',
      '\\ No newline at end of file',
    ]);
  });

  it('reads a blank line inside a hunk as context whose space an editor stripped', () => {
    const [section] = parsePatchSections('--- a\n+++ a\n@@ -1,3 +1,3 @@\n a\n\n-b\n+c\n');
    expect(section?.hunks[0]).toEqual(['@@ -1,3 +1,3 @@', ' a', ' ', '-b', '+c']);
  });

  it('ends a hunk that was cut short at the next header, not in the middle of it', () => {
    const patch = [
      'diff --git a/a.ts b/a.ts',
      '--- a/a.ts',
      '+++ b/a.ts',
      '@@ -1,5 +1,5 @@',
      ' a',
      'diff --git a/b.ts b/b.ts',
      '--- a/b.ts',
      '+++ b/b.ts',
      '@@ -1 +1 @@',
      '-x',
      '+y',
      '',
    ].join('\n');
    expect(parsePatchSections(patch).map((s) => s.newPath)).toEqual(['a.ts', 'b.ts']);
  });

  it('reads several git sections in a row', () => {
    expect(
      parsePatchSections(`${GIT}${GIT.replaceAll('a.ts', 'b.ts')}`).map((s) => s.newPath),
    ).toEqual(['src/a.ts', 'src/b.ts']);
  });
});

describe('formatGitPatch', () => {
  const hunk = ['@@ -1 +1 @@', '-a', '+b'];

  it.each([
    {
      name: 'an edit',
      input: { oldPath: 'a.ts', newPath: 'a.ts', hunks: [hunk] },
      expected: 'diff --git a/a.ts b/a.ts\n--- a/a.ts\n+++ b/a.ts\n@@ -1 +1 @@\n-a\n+b\n',
    },
    {
      name: 'a new file',
      input: { oldPath: null, newPath: 'n.ts', hunks: [['@@ -0,0 +1 @@', '+x']] },
      expected:
        'diff --git a/n.ts b/n.ts\nnew file mode 100644\n--- /dev/null\n+++ b/n.ts\n@@ -0,0 +1 @@\n+x\n',
    },
    {
      name: 'a deleted file',
      input: { oldPath: 'd.ts', newPath: null, mode: '100755', hunks: [['@@ -1 +0,0 @@', '-x']] },
      expected:
        'diff --git a/d.ts b/d.ts\ndeleted file mode 100755\n--- a/d.ts\n+++ /dev/null\n@@ -1 +0,0 @@\n-x\n',
    },
    {
      name: 'an empty new file',
      input: { oldPath: null, newPath: 'e.txt', hunks: [] },
      expected: 'diff --git a/e.txt b/e.txt\nnew file mode 100644\n',
    },
    {
      name: 'a rename',
      input: { oldPath: 'a.ts', newPath: 'b.ts', renamed: true, hunks: [] },
      expected:
        'diff --git a/a.ts b/b.ts\nsimilarity index 100%\nrename from a.ts\nrename to b.ts\n',
    },
    {
      name: 'a rename with an edit',
      input: { oldPath: 'a.ts', newPath: 'b.ts', renamed: true, similarity: 80, hunks: [hunk] },
      expected:
        'diff --git a/a.ts b/b.ts\nsimilarity index 80%\nrename from a.ts\nrename to b.ts\n--- a/a.ts\n+++ b/b.ts\n@@ -1 +1 @@\n-a\n+b\n',
    },
    {
      name: 'a binary file',
      input: { oldPath: 'i.png', newPath: 'i.png', binary: true, hunks: [] },
      expected: 'diff --git a/i.png b/i.png\nBinary files a/i.png and b/i.png differ\n',
    },
    {
      name: 'a new binary file',
      input: { oldPath: null, newPath: 'i.png', binary: true, hunks: [] },
      expected:
        'diff --git a/i.png b/i.png\nnew file mode 100644\nBinary files /dev/null and b/i.png differ\n',
    },
    {
      name: 'a name with a space, quoted',
      input: { oldPath: 'my file.ts', newPath: 'my file.ts', hunks: [hunk] },
      expected:
        'diff --git "a/my file.ts" "b/my file.ts"\n--- "a/my file.ts"\n+++ "b/my file.ts"\n@@ -1 +1 @@\n-a\n+b\n',
    },
  ])('writes $name', ({ input, expected }) => {
    expect(formatGitPatch(input)).toBe(expected);
  });

  it('writes what it reads', () => {
    const [section] = parsePatchSections(GIT);
    expect(
      formatGitPatch({
        oldPath: section?.oldPath ?? null,
        newPath: section?.newPath ?? null,
        hunks: section?.hunks ?? [],
      }),
    ).toBe(GIT.replace('index 1111111..2222222 100644\n', ''));
  });
});
