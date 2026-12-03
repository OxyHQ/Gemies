/**
 * The files an external agent changed, as one standard patch each (ADR 0043 §5).
 *
 * A coding CLI records an edit its own way (`unified-patch.ts` reads the patch forms); a daemon
 * forwards what its CLI recorded as {@link ExternalFileChangesReport}. This turns it into
 * {@link ExternalFileChange}s: a `diff --git` patch per file, whatever came in, with its stats, so
 * every client draws the same thing. Where the CLI recorded only a file's contents, or what it was
 * before and after, the patch is made from those with the `diff` package.
 *
 * Adapted from third-party code; see THIRD_PARTY_NOTICES.md.
 */
import { FILE_HEADERS_ONLY, formatPatch, structuredPatch } from 'diff';
import {
  EXTERNAL_FILE_CHANGES_MAX,
  EXTERNAL_FILE_OPERATIONS,
  EXTERNAL_FILE_PATCHES_MAX_CHARS,
  EXTERNAL_FILE_PATCH_MAX_CHARS,
  EXTERNAL_FILE_REPORT_MAX_CHARS,
  type ExternalFileChange,
  type ExternalFileChangeReport,
  type ExternalFileChangesReport,
  type ExternalFileOperation,
} from '../../domain/external-agent.js';
import { type PatchSection, formatGitPatch, parsePatchSections } from './unified-patch.js';

/** The longest path a change may name. */
const PATH_MAX_CHARS = 1024;

/**
 * The most edits `diff` looks for between two texts before it gives up; a rewrite larger than this
 * becomes one hunk that removes the old lines and adds the new.
 */
const MAX_EDIT_LENGTH = 2_000;

/** Files whose contents are never text, so an edit that recorded none cannot be drawn as lines. */
const BINARY_EXTENSIONS = new Set([
  'png',
  'jpg',
  'jpeg',
  'gif',
  'webp',
  'avif',
  'bmp',
  'ico',
  'tif',
  'tiff',
  'heic',
  'pdf',
  'zip',
  'gz',
  'tar',
  'woff',
  'woff2',
  'ttf',
  'otf',
  'mp3',
  'mp4',
  'mov',
  'wasm',
]);

export interface NormalizeOptions {
  /** The agent's folder: an absolute path inside it is shown relative to it. */
  readonly cwd?: string;
  /** Keep no patch (the report was too large to read); the files and their operations stay. */
  readonly omitPatches?: boolean;
}

function slashes(path: string): string {
  return path.replaceAll('\\', '/');
}

/** `path` relative to `cwd` when it is inside it; otherwise as it was reported. */
function relativeTo(path: string, cwd: string | undefined): string {
  if (cwd === undefined || cwd === '') return path;
  const root = slashes(cwd).replace(/\/+$/, '');
  const normal = slashes(path);
  if (root === '' || !normal.startsWith(`${root}/`)) return path;
  return normal.slice(root.length + 1);
}

/** Whether two paths name the same file, one of them possibly relative to a folder the other is in. */
function samePath(a: string, b: string): boolean {
  const left = slashes(a).replace(/^\.\//, '');
  const right = slashes(b).replace(/^\.\//, '');
  return left === right || left.endsWith(`/${right}`) || right.endsWith(`/${left}`);
}

function extensionOf(path: string): string {
  const name = slashes(path).split('/').pop() ?? path;
  const dot = name.lastIndexOf('.');
  return dot < 0 ? '' : name.slice(dot + 1).toLowerCase();
}

const hasNul = (text: string | undefined): boolean => text?.includes('\0') === true;

/** The lines of a file's text, and whether its last line ended with a newline. */
function linesOf(text: string): { lines: string[]; endsWithNewline: boolean } {
  const lines = text.split('\n');
  const endsWithNewline = lines.at(-1) === '';
  if (endsWithNewline) lines.pop();
  return { lines, endsWithNewline };
}

/** A hunk that adds (`+`) or removes (`-`) the whole of a file's contents. */
function wholeFileHunk(text: string, kind: 'add' | 'delete'): string[][] {
  if (text === '') return [];
  const { lines, endsWithNewline } = linesOf(text);
  const mark = kind === 'add' ? '+' : '-';
  const range = lines.length === 1 ? '1' : `1,${lines.length}`;
  const header = kind === 'add' ? `@@ -0,0 +${range} @@` : `@@ -${range} +0,0 @@`;
  const hunk = [header, ...lines.map((line) => `${mark}${line}`)];
  if (!endsWithNewline) hunk.push('\\ No newline at end of file');
  return [hunk];
}

/** The hunks that turn `before` into `after`, three lines of context around each change. */
function hunksBetween(before: string, after: string): string[][] {
  if (before === after) return [];
  if (before === '') return wholeFileHunk(after, 'add');
  if (after === '') return wholeFileHunk(before, 'delete');
  const patch = structuredPatch('a', 'b', before, after, undefined, undefined, {
    context: 3,
    maxEditLength: MAX_EDIT_LENGTH,
  });
  if (patch !== undefined) {
    return parsePatchSections(formatPatch(patch, FILE_HEADERS_ONLY)).flatMap(
      (section) => section.hunks,
    );
  }
  // Too different to compare cheaply: say the old lines went and the new ones came.
  const old = linesOf(before);
  const next = linesOf(after);
  const hunk = [
    `@@ -1,${old.lines.length} +1,${next.lines.length} @@`,
    ...old.lines.map((line) => `-${line}`),
    ...(old.endsWithNewline ? [] : ['\\ No newline at end of file']),
    ...next.lines.map((line) => `+${line}`),
    ...(next.endsWithNewline ? [] : ['\\ No newline at end of file']),
  ];
  return [hunk];
}

function operationOf(section: PatchSection): ExternalFileOperation {
  if (section.newFile) return 'add';
  if (section.deletedFile) return 'delete';
  if (section.renamed) return 'rename';
  return 'update';
}

function sectionPath(section: PatchSection): string | undefined {
  return section.newPath ?? section.oldPath ?? undefined;
}

/**
 * Whether `diff` is really a patch of the one added or deleted file `report` names, and not that
 * file's contents. An added file's patch removes nothing and a deleted file's adds nothing; text that
 * parses to anything else (a patch file that was itself added, say) is contents.
 */
function isPatchOfFile(diff: string, report: ExternalFileChangeReport): boolean {
  const sections = parsePatchSections(diff);
  if (sections.length === 0) return false;
  return sections.every((section) => {
    const name = sectionPath(section);
    if (name !== undefined && !samePath(name, report.path)) return false;
    return report.operation === 'add' ? section.deletions === 0 : section.additions === 0;
  });
}

interface Entry {
  report: ExternalFileChangeReport | null;
  section: PatchSection | null;
  /** What the CLI recorded in place of a patch: the added or deleted file's text. */
  contents?: string;
}

/** Pairs each reported change with its section of the patch, and keeps the sections left over. */
function pair(
  reports: readonly ExternalFileChangeReport[],
  sections: readonly PatchSection[],
): Entry[] {
  const unclaimed = [...sections];
  const entries: Entry[] = reports.map((report) => {
    const index = unclaimed.findIndex((section) => {
      const name = sectionPath(section);
      const was = section.oldPath ?? undefined;
      return (
        (name !== undefined && samePath(name, report.path)) ||
        (report.oldPath !== undefined && was !== undefined && samePath(was, report.oldPath))
      );
    });
    const [section] = index < 0 ? [] : unclaimed.splice(index, 1);
    return { report, section: section ?? null };
  });
  // One file and one patch that names no file (bare hunks): the patch is that file's.
  const unmatched = entries.filter((entry) => entry.section === null);
  const anonymous = unclaimed.filter((section) => sectionPath(section) === undefined);
  if (unmatched.length === 1 && anonymous.length === 1 && unmatched[0] !== undefined) {
    unmatched[0].section = anonymous[0] ?? null;
    unclaimed.splice(unclaimed.indexOf(anonymous[0] as PatchSection), 1);
  }
  for (const section of unclaimed) {
    if (sectionPath(section) !== undefined) entries.push({ report: null, section });
  }
  return entries;
}

function build(
  entry: Entry,
  options: NormalizeOptions,
): { change: ExternalFileChange; patch?: string } | null {
  const { report, section, contents } = entry;
  const rawPath = report?.path ?? (section ? sectionPath(section) : undefined);
  if (rawPath === undefined || rawPath === '') return null;
  const path = relativeTo(rawPath, options.cwd);
  const operation = report?.operation ?? (section ? operationOf(section) : 'update');
  const rawOld = report?.oldPath ?? (section?.renamed ? (section.oldPath ?? undefined) : undefined);
  const oldPath =
    operation === 'rename' && rawOld !== undefined ? relativeTo(rawOld, options.cwd) : undefined;

  const before = report?.before;
  const after = report?.after;
  const text = [before, after, contents].filter((t): t is string => t !== undefined);
  const hasText = (section?.hunks.length ?? 0) > 0 || (text.length > 0 && !text.some(hasNul));
  const binary =
    report?.binary === true ||
    section?.binary === true ||
    text.some(hasNul) ||
    (!hasText && BINARY_EXTENSIONS.has(extensionOf(path)));

  let hunks: readonly (readonly string[])[] = [];
  if (!binary) {
    if (section && section.hunks.length > 0) hunks = section.hunks;
    else if (contents !== undefined && (operation === 'add' || operation === 'delete'))
      hunks = wholeFileHunk(contents, operation);
    else if (operation === 'add' && after !== undefined) hunks = wholeFileHunk(after, 'add');
    else if (operation === 'delete' && before !== undefined)
      hunks = wholeFileHunk(before, 'delete');
    else if (before !== undefined && after !== undefined) hunks = hunksBetween(before, after);
  }

  let additions = 0;
  let deletions = 0;
  for (const hunk of hunks) {
    for (const line of hunk.slice(1)) {
      if (line.startsWith('+')) additions++;
      else if (line.startsWith('-')) deletions++;
    }
  }

  // Something to draw a patch from: a patch, text, or at least the fact of the operation.
  const known =
    binary ||
    section !== null ||
    contents !== undefined ||
    before !== undefined ||
    after !== undefined ||
    operation === 'rename';
  const base = { path, operation, binary, additions, deletions };
  const change: ExternalFileChange = {
    ...base,
    ...(oldPath !== undefined && oldPath !== path ? { oldPath } : {}),
  };
  if (report?.truncated === true && section === null) {
    return {
      change: {
        ...change,
        additions: report.additions ?? 0,
        deletions: report.deletions ?? 0,
        truncated: true,
      },
    };
  }
  if (options.omitPatches) return { change: { ...change, truncated: true } };
  if (!known) return { change };

  const patch = formatGitPatch({
    oldPath: operation === 'add' ? null : (change.oldPath ?? path),
    newPath: operation === 'delete' ? null : path,
    ...(section?.mode !== undefined && (operation === 'add' || operation === 'delete')
      ? { mode: section.mode }
      : {}),
    renamed: operation === 'rename',
    ...(section?.similarity !== undefined ? { similarity: section.similarity } : {}),
    binary,
    hunks,
  });
  return { change, patch };
}

/**
 * The changes a report describes, each with its patch. Bounded: a patch over
 * `EXTERNAL_FILE_PATCH_MAX_CHARS`, or past `EXTERNAL_FILE_PATCHES_MAX_CHARS` over the whole report,
 * is left out and the change says it was `truncated`, keeping its stats.
 */
export function normalizeFileChanges(
  report: ExternalFileChangesReport,
  options: NormalizeOptions = {},
): ExternalFileChange[] {
  const reports = [...(report.changes ?? [])];
  const diff = report.diff?.trim() === '' ? undefined : report.diff;

  // A CLI that records an added or deleted file may record its contents where a patch goes.
  let contents: string | undefined;
  let sections: PatchSection[] = [];
  if (diff !== undefined) {
    const only = reports.length === 1 ? reports[0] : undefined;
    const isContents =
      only !== undefined &&
      (only.operation === 'add' || only.operation === 'delete') &&
      !isPatchOfFile(diff, only);
    if (isContents) contents = diff;
    else sections = parsePatchSections(diff);
  }

  const entries = pair(reports, sections);
  if (contents !== undefined && entries[0] !== undefined) entries[0].contents = contents;

  const out: ExternalFileChange[] = [];
  let kept = 0;
  for (const entry of entries.slice(0, EXTERNAL_FILE_CHANGES_MAX)) {
    const built = build(entry, options);
    if (built === null) continue;
    const { change, patch } = built;
    if (patch === undefined) {
      out.push(change);
      continue;
    }
    if (
      patch.length > EXTERNAL_FILE_PATCH_MAX_CHARS ||
      kept + patch.length > EXTERNAL_FILE_PATCHES_MAX_CHARS
    ) {
      out.push({ ...change, truncated: true });
      continue;
    }
    kept += patch.length;
    out.push({ ...change, patch });
  }
  return out;
}

const isOperation = (value: unknown): value is ExternalFileOperation =>
  typeof value === 'string' && (EXTERNAL_FILE_OPERATIONS as readonly string[]).includes(value);

const lineCount = (value: unknown): number =>
  typeof value === 'number' && Number.isInteger(value) && value >= 0 ? value : 0;

/**
 * What a daemon's `activity` frame says about the files an edit changed, read defensively (the frame
 * is untrusted JSON) and normalised. `undefined` when the frame reports none.
 */
export function sanitizeFileChanges(
  raw: unknown,
  options: Pick<NormalizeOptions, 'cwd'> = {},
): ExternalFileChange[] | undefined {
  if (raw === null || typeof raw !== 'object') return undefined;
  const { diff, changes } = raw as { diff?: unknown; changes?: unknown };
  const listed: unknown[] = Array.isArray(changes) ? changes : [];
  if (listed.length === 0 && typeof diff !== 'string') return undefined;

  let oversized = false;
  const text = (value: unknown): string | undefined => {
    if (typeof value !== 'string') return undefined;
    if (value.length > EXTERNAL_FILE_REPORT_MAX_CHARS) {
      oversized = true;
      return undefined;
    }
    return value;
  };

  const reports: ExternalFileChangeReport[] = [];
  for (const entry of listed.slice(0, EXTERNAL_FILE_CHANGES_MAX)) {
    if (entry === null || typeof entry !== 'object') continue;
    const record = entry as Record<string, unknown>;
    const { path, oldPath, operation, before, after, binary, truncated } = record;
    if (typeof path !== 'string' || path === '' || path.length > PATH_MAX_CHARS) continue;
    if (path.includes('\0')) continue;
    const old =
      typeof oldPath === 'string' &&
      oldPath !== '' &&
      oldPath.length <= PATH_MAX_CHARS &&
      !oldPath.includes('\0')
        ? oldPath
        : undefined;
    const beforeText = text(before);
    const afterText = text(after);
    reports.push({
      path,
      ...(old !== undefined ? { oldPath: old } : {}),
      operation: isOperation(operation) ? operation : 'update',
      ...(beforeText !== undefined ? { before: beforeText } : {}),
      ...(afterText !== undefined ? { after: afterText } : {}),
      ...(binary === true ? { binary: true } : {}),
      ...(truncated === true
        ? {
            truncated: true,
            additions: lineCount(record.additions),
            deletions: lineCount(record.deletions),
          }
        : {}),
    });
  }
  const diffText = text(diff);

  const normalized = normalizeFileChanges(
    { ...(diffText !== undefined ? { diff: diffText } : {}), changes: reports },
    { ...options, omitPatches: oversized },
  );
  return normalized.length > 0 ? normalized : undefined;
}
