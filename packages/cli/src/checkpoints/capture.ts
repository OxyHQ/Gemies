/**
 * The checkpoint of one write turn (Gemies ADR 0052 §1): a snapshot of the agent's folder before
 * the CLI runs and one after, kept as hidden refs `refs/gemies/checkpoints/<agent>/<id>/…`, on no
 * branch. The turn's changes are the difference between the two.
 */
import { randomUUID } from 'node:crypto';
import { checkouts, type CheckoutRegistry } from './checkouts.js';
import { git, type Checkout, openCheckout, readHead, snapshot } from './git.js';
import { checkpointRef, formatTrailers, pruneCheckpoints } from './refs.js';
import type { CheckpointFile, CheckpointOperation, CheckpointReport } from './types.js';

/** The most files a report lists, and the most patch it carries: what Gemies keeps. */
export const REPORT_FILES_MAX = 100;
export const REPORT_PATCH_MAX_CHARS = 120_000;
export const REPORT_PATCHES_MAX_CHARS = 400_000;
/** A file with more changed lines than this is listed without its patch. */
const PATCH_MAX_LINES = 5_000;

export interface TurnCheckpoint {
  /** Takes the second snapshot and releases the folder. Null when there is nothing to report. */
  finish(): Promise<CheckpointReport | null>;
}

export interface BeginTurnInput {
  readonly agentId: string;
  readonly cwd: string;
  /** The conversation the turn belongs to; a turn of none keeps no checkpoint. */
  readonly conversationId: string | undefined;
  /** Whether this Gemies keeps checkpoints (`auth-ok.features`). */
  readonly record: boolean;
  /** Whether the CLI's conversation can be started again without the turn. */
  readonly rewindable: boolean;
  readonly log?: (message: string) => void;
  readonly registry?: CheckoutRegistry;
}

const reason = (err: unknown): string => (err instanceof Error ? err.message : String(err));

const OPERATIONS: Record<string, CheckpointOperation> = { A: 'add', D: 'delete', R: 'rename' };

interface Listed {
  readonly path: string;
  readonly oldPath?: string;
  readonly operation: CheckpointOperation;
}

/** `--name-status -z -M`: `M\0path\0`, or `R100\0old\0new\0`. */
function listedFiles(output: string): Listed[] {
  const parts = output.split('\0');
  const files: Listed[] = [];
  for (let i = 0; i + 1 < parts.length; ) {
    const status = (parts[i++] as string)[0] ?? '';
    if (status === 'R' || status === 'C') {
      const oldPath = parts[i++] as string;
      files.push({ path: parts[i++] as string, oldPath, operation: 'rename' });
    } else {
      files.push({ path: parts[i++] as string, operation: OPERATIONS[status] ?? 'update' });
    }
  }
  return files;
}

/** `--numstat -z -M`: each file's lines added and removed by its path; `-` for a binary one. */
function lineCounts(output: string): Map<string, { added: string; removed: string }> {
  const parts = output.split('\0');
  const counts = new Map<string, { added: string; removed: string }>();
  for (let i = 0; i < parts.length; i++) {
    const [added, removed, path] = (parts[i] as string).split('\t');
    if (added === undefined || removed === undefined || path === undefined) continue;
    // A rename names no path here: the old one and the new one follow.
    if (path === '') i += 2;
    counts.set(path === '' ? (parts[i] as string) : path, { added, removed });
  }
  return counts;
}

/** The turn as Gemies shows it: paths relative to the folder, a patch per file while they fit. */
async function describeChanges(
  checkout: Checkout,
  before: string,
  after: string,
): Promise<{ changes: CheckpointFile[]; diff: string; files: number }> {
  const diff = (...args: string[]) =>
    git(checkout.cwd, ['diff', '--no-ext-diff', '--no-textconv', '--no-color', '-M', ...args]);
  const range = ['--relative', before, after];
  const listed = listedFiles(await diff('--name-status', '-z', ...range));
  const counts = lineCounts(await diff('--numstat', '-z', ...range));
  const changes: CheckpointFile[] = [];
  let patches = '';
  for (const file of listed.slice(0, REPORT_FILES_MAX)) {
    const { added = '0', removed = '0' } = counts.get(file.path) ?? {};
    if (added === '-') {
      changes.push({ ...file, binary: true });
      continue;
    }
    const paths = [...(file.oldPath ? [file.oldPath] : []), file.path].map((p) => `:(literal)${p}`);
    const patch =
      Number(added) + Number(removed) > PATCH_MAX_LINES
        ? null
        : await diff('--src-prefix=a/', '--dst-prefix=b/', ...range, '--', ...paths);
    if (
      patch === null ||
      patch.length > REPORT_PATCH_MAX_CHARS ||
      patches.length + patch.length > REPORT_PATCHES_MAX_CHARS
    ) {
      const lines = { additions: Number(added), deletions: Number(removed) };
      changes.push({ ...file, truncated: true, ...lines });
      continue;
    }
    patches += patch;
    changes.push(file);
  }
  return { changes, diff: patches, files: listed.length };
}

/**
 * Admits a write turn to its folder and takes the first snapshot. A checkpoint is never a reason
 * for a turn to fail: whatever git refuses, the turn runs and keeps none.
 */
export async function beginTurnCheckpoint(input: BeginTurnInput): Promise<TurnCheckpoint> {
  const log = input.log ?? (() => undefined);
  const registry = input.registry ?? checkouts;
  const lease = await registry.admitTurn(input.cwd);
  const nothing: TurnCheckpoint = {
    finish: async () => {
      lease.release();
      return null;
    },
  };
  const { conversationId, agentId } = input;
  if (!input.record || conversationId === undefined) return nothing;

  const id = randomUUID();
  let checkout: Checkout;
  let before: string;
  let branch: string;
  try {
    const opened = await openCheckout(input.cwd);
    if (!opened) return nothing;
    checkout = opened;
    branch = (await readHead(checkout)).branch;
    before = await snapshot(checkout, () => 'gemies checkpoint: before a turn');
    await git(checkout.cwd, ['update-ref', checkpointRef(agentId, id, 'before'), before]);
  } catch (err) {
    log(`no checkpoint for this turn: ${reason(err)}`);
    return nothing;
  }

  return {
    async finish() {
      try {
        let shared = false;
        const after = await snapshot(checkout, () => {
          shared = lease.shared();
          return `gemies checkpoint: after a turn\n\n${formatTrailers({
            conversationId,
            branch,
            shared,
            rewindable: input.rewindable,
          })}`;
        });
        const described = await describeChanges(checkout, before, after);
        if (described.files === 0) {
          await git(checkout.cwd, ['update-ref', '-d', checkpointRef(agentId, id, 'before')]);
          return null;
        }
        await git(checkout.cwd, ['update-ref', checkpointRef(agentId, id, 'after'), after]);
        await pruneCheckpoints(checkout, agentId).catch((err: unknown) =>
          log(`could not prune old checkpoints: ${reason(err)}`),
        );
        return { id, ...described, shared, rewindable: input.rewindable };
      } catch (err) {
        log(`could not take the checkpoint of this turn: ${reason(err)}`);
        return null;
      } finally {
        lease.release();
      }
    },
  };
}
