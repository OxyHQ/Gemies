import type { ToolInvocation } from '../types';

/**
 * The files an external agent (Claude Code, Codex, OpenCode) changed, as the conversation keeps
 * them (ADR 0043 §5): the tool result of an edit carries `changes`, one standard `diff --git` patch
 * per file, made by the server from whatever each CLI recorded
 * (`packages/api/src/lib/external-agents/file-changes.ts`).
 *
 * Pure. The result is read like every tool result (`cardOf`): the snapshot is untrusted JSON, so
 * every field is checked and an entry that is not a change is left out.
 */

export type FileChangeOperation = 'add' | 'update' | 'delete' | 'rename';

export interface FileChange {
  /** Relative to the agent's folder when the daemon said so. */
  path: string;
  /** Where a renamed file was. */
  oldPath?: string;
  operation: FileChangeOperation;
  /** Not text (an image, a binary): its patch only says the file changed. */
  binary: boolean;
  /** Absent when nothing was recorded to build one from, or it was too large to keep. */
  patch?: string;
  additions: number;
  deletions: number;
  /** The patch was left out because it was too large (the stats are still the file's). */
  truncated: boolean;
}

/** A change and the call that made it, so two edits of one file stay two sections. */
export interface CallFileChange extends FileChange {
  /** Unique within the turn: the call's id and the file's place in it. */
  key: string;
}

export interface FileChangeTotals {
  /** Distinct paths: a file edited twice is one file. */
  files: number;
  additions: number;
  deletions: number;
}

const OPERATIONS: readonly FileChangeOperation[] = ['add', 'update', 'delete', 'rename'];

const isCount = (value: unknown): value is number =>
  typeof value === 'number' && Number.isFinite(value) && value >= 0;

function fileChange(value: unknown): FileChange | null {
  if (value === null || typeof value !== 'object') return null;
  const v = value as Record<string, unknown>;
  if (typeof v.path !== 'string' || v.path === '') return null;
  if (!OPERATIONS.includes(v.operation as FileChangeOperation)) return null;
  return {
    path: v.path,
    ...(typeof v.oldPath === 'string' && v.oldPath !== '' ? { oldPath: v.oldPath } : {}),
    operation: v.operation as FileChangeOperation,
    binary: v.binary === true,
    ...(typeof v.patch === 'string' ? { patch: v.patch } : {}),
    additions: isCount(v.additions) ? v.additions : 0,
    deletions: isCount(v.deletions) ? v.deletions : 0,
    truncated: v.truncated === true,
  };
}

/** A list of changes as the server sent it, each keyed under `key`; none for anything else. */
export function fileChangesFrom(changes: unknown, key: string): CallFileChange[] {
  if (!Array.isArray(changes)) return [];
  return changes.flatMap((entry, index) => {
    const change = fileChange(entry);
    return change === null ? [] : [{ ...change, key: `${key}:${index}` }];
  });
}

/** The files a finished call changed, in the order it reported them; none for any other call. */
export function fileChangesOf(call: ToolInvocation): CallFileChange[] {
  if (call.state !== 'result') return [];
  const changes = (call.result as { changes?: unknown } | undefined)?.changes;
  return fileChangesFrom(changes, call.toolCallId);
}

/**
 * The step a turn's checkpoint is stored as (the API's `external_turn_checkpoints`): what the whole
 * turn changed, whatever made the change.
 */
export const CHECKPOINT_STEP_PREFIX = 'ext_checkpoint_';

export function isCheckpointCall(call: Pick<ToolInvocation, 'toolCallId'>): boolean {
  return call.toolCallId.startsWith(CHECKPOINT_STEP_PREFIX);
}

/**
 * Every file a turn changed. A turn with a checkpoint says it with that, once; its edit calls would
 * name the same files again. Otherwise the calls say it, call by call.
 */
export function turnFileChanges(calls: readonly ToolInvocation[]): CallFileChange[] {
  const checkpoints = calls.filter(isCheckpointCall);
  return (checkpoints.length > 0 ? checkpoints : calls).flatMap(fileChangesOf);
}

/** What "N files changed +X −Y" says of a list of changes. */
export function fileChangeTotals(changes: readonly FileChange[]): FileChangeTotals {
  const files = new Set<string>();
  let additions = 0;
  let deletions = 0;
  for (const change of changes) {
    files.add(change.path);
    additions += change.additions;
    deletions += change.deletions;
  }
  return { files: files.size, additions, deletions };
}

/** The file's name, without its folder. */
export function fileChangeName(path: string): string {
  const parts = path.replaceAll('\\', '/').split('/');
  return parts.at(-1) || path;
}

/** One line of a patch's hunks, as a plain list can draw it. */
export type PatchLine =
  | { kind: 'hunk'; text: string }
  | { kind: 'context' | 'add' | 'delete'; text: string; oldLine?: number; newLine?: number }
  | { kind: 'note'; text: string };

const HUNK_HEADER = /^@@ -(\d+)(?:,\d+)? \+(\d+)(?:,\d+)? @@(.*)$/;

/**
 * The lines of a patch's hunks with their line numbers, for a view that draws no more than text.
 * The headers before the first hunk (`diff --git`, `---`, `+++`, `new file mode`) are not lines of
 * the file and are left out; `\ No newline at end of file` is kept as a note.
 */
export function patchLines(patch: string): PatchLine[] {
  const out: PatchLine[] = [];
  let oldLine = 0;
  let newLine = 0;
  let inHunk = false;
  const lines = patch.split('\n');
  if (lines.at(-1) === '') lines.pop();
  for (const line of lines) {
    const header = HUNK_HEADER.exec(line);
    if (header) {
      inHunk = true;
      oldLine = Number(header[1]);
      newLine = Number(header[2]);
      out.push({ kind: 'hunk', text: line });
      continue;
    }
    if (!inHunk) continue;
    if (line.startsWith('\\')) {
      out.push({ kind: 'note', text: line.slice(1).trim() });
    } else if (line.startsWith('+')) {
      out.push({ kind: 'add', text: line.slice(1), newLine: newLine++ });
    } else if (line.startsWith('-')) {
      out.push({ kind: 'delete', text: line.slice(1), oldLine: oldLine++ });
    } else if (line.startsWith('diff --git ')) {
      // A second file's section in a patch of several: the viewer is handed one file's patch.
      break;
    } else {
      out.push({
        kind: 'context',
        text: line.startsWith(' ') ? line.slice(1) : line,
        oldLine: oldLine++,
        newLine: newLine++,
      });
    }
  }
  return out;
}
