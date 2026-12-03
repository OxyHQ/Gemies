import { parsePatchFiles } from '@pierre/diffs';
import { describe, expect, it } from 'vitest';
import { normalizeFileChanges } from '../../../../../../../api/src/lib/external-agents/file-changes';

/**
 * The server's normalised patch is the renderer's input. The API makes it (`file-changes.ts`) and
 * `@pierre/diffs` reads it, in two packages that never meet at runtime in a test, so this is where
 * they do: whatever form a CLI recorded an edit in, the library parses the normalised patch as one
 * file of the kind the change says, with the stats the change reports. A patch the API writes and
 * the library cannot read would be a blank file in the viewer.
 */

type Report = Parameters<typeof normalizeFileChanges>[0];

const cases: ReadonlyArray<{
  name: string;
  report: Report;
  type: string;
  prevName?: string;
}> = [
  {
    name: 'bare hunks (Codex)',
    report: {
      diff: '@@ -1,2 +1,2 @@\n a\n-b\n+c\n',
      changes: [{ path: 'src/a.ts', operation: 'update' }],
    },
    type: 'change',
  },
  {
    name: 'a full git patch',
    report: {
      diff: 'diff --git a/src/a.ts b/src/a.ts\nindex 1..2 100644\n--- a/src/a.ts\n+++ b/src/a.ts\n@@ -1 +1 @@\n-a\n+b\n',
      changes: [{ path: 'src/a.ts', operation: 'update' }],
    },
    type: 'change',
  },
  {
    name: 'an OpenCode patch with an Index: line',
    report: {
      diff: 'Index: a.ts\n===\n--- a.ts\t(before)\n+++ a.ts\t(after)\n@@ -1 +1 @@\n-a\n+b\n',
      changes: [{ path: 'a.ts', operation: 'update' }],
    },
    type: 'change',
  },
  {
    name: 'an added file’s raw contents',
    report: { diff: 'x\ny', changes: [{ path: 'n.txt', operation: 'add' }] },
    type: 'new',
  },
  {
    name: 'a deleted file’s text',
    report: { changes: [{ path: 'd.txt', operation: 'delete', before: 'x\ny\n' }] },
    type: 'deleted',
  },
  {
    name: 'a file before and after, its name with spaces',
    report: {
      changes: [{ path: 'my dir/my file.ts', operation: 'update', before: 'a\n', after: 'b\n' }],
    },
    type: 'change',
  },
  {
    name: 'a rename with no edit',
    report: { changes: [{ path: 'new.ts', oldPath: 'old.ts', operation: 'rename' }] },
    type: 'rename-pure',
    prevName: 'old.ts',
  },
  {
    name: 'an empty file added',
    report: { changes: [{ path: 'e.txt', operation: 'add', after: '' }] },
    type: 'new',
  },
  {
    name: 'an image added',
    report: { changes: [{ path: 'logo.png', operation: 'add' }] },
    type: 'new',
  },
];

describe('the API’s patches, read by @pierre/diffs', () => {
  it.each(cases)('$name is one file of the kind it is, with the stats it reports', (c) => {
    const [change, ...rest] = normalizeFileChanges(c.report);
    expect(rest).toEqual([]);
    expect(change?.patch).toBeDefined();
    const parsed = parsePatchFiles(change?.patch ?? '').flatMap((patch) => patch.files);
    expect(parsed).toHaveLength(1);
    const [file] = parsed;
    expect(file?.name).toBe(change?.path);
    expect(file?.type).toBe(c.type);
    if (c.prevName !== undefined) expect(file?.prevName).toBe(c.prevName);
    const added = file?.hunks.reduce((total, hunk) => total + hunk.additionLines, 0);
    const removed = file?.hunks.reduce((total, hunk) => total + hunk.deletionLines, 0);
    expect([added, removed]).toEqual([change?.additions, change?.deletions]);
  });
});
