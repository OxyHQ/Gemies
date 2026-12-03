/**
 * Git, as checkpoints use it (Gemies ADR 0052): run without a shell on the person's own repository,
 * with their repository's hooks and file-system monitor off, so taking a checkpoint never runs a
 * program the agent could have just written into `.git`.
 *
 * The capture and restore steps follow T3 Code's `CheckpointStore` (MIT, see
 * THIRD_PARTY_NOTICES.md): a copy of the index takes the snapshot, so the person's index, branch
 * and working files are never touched by a capture.
 */
import { spawn } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { constants } from 'node:fs';
import { copyFile, lstat, rm, stat, utimes } from 'node:fs/promises';
import { devNull } from 'node:os';
import { join, resolve } from 'node:path';

/** The longest one git command may run before the checkpoint is given up on. */
const GIT_TIMEOUT_MS = 60_000;
/** The most output read from one command; more fails it rather than filling memory. */
const GIT_OUTPUT_MAX_BYTES = 16 * 1024 * 1024;
/**
 * The most bytes of new and modified files one snapshot writes into the repository. A folder with
 * more (a dataset nobody ignored) gets no checkpoint rather than a copy of it in `.git`.
 */
export const SNAPSHOT_MAX_BYTES = 256 * 1024 * 1024;

/** Variables that would point git at a repository, index or object store other than the folder's. */
const INHERITED = [
  'GIT_DIR',
  'GIT_WORK_TREE',
  'GIT_INDEX_FILE',
  'GIT_COMMON_DIR',
  'GIT_OBJECT_DIRECTORY',
  'GIT_ALTERNATE_OBJECT_DIRECTORIES',
  'GIT_NAMESPACE',
  'GIT_EXTERNAL_DIFF',
];

const IDENTITY = {
  GIT_AUTHOR_NAME: 'Gemies',
  GIT_AUTHOR_EMAIL: 'checkpoints@gemies.ai',
  GIT_COMMITTER_NAME: 'Gemies',
  GIT_COMMITTER_EMAIL: 'checkpoints@gemies.ai',
};

const CONFIG = [
  '-c',
  `core.hooksPath=${devNull}`,
  '-c',
  'core.fsmonitor=false',
  '-c',
  'core.quotePath=false',
  // A scratch index must not expire the shared index files the person's own index still uses.
  '-c',
  'core.splitIndex=false',
  '-c',
  'splitIndex.sharedIndexExpire=never',
];

export class GitError extends Error {
  constructor(args: readonly string[], detail: string) {
    super(`git ${args[0] ?? ''} failed: ${detail.trim().slice(-300)}`);
    this.name = 'GitError';
  }
}

export function git(
  cwd: string,
  args: readonly string[],
  options: { env?: Record<string, string>; stdin?: string } = {},
): Promise<string> {
  const env: NodeJS.ProcessEnv = { ...process.env };
  for (const name of INHERITED) delete env[name];
  Object.assign(env, IDENTITY, {
    GIT_OPTIONAL_LOCKS: '0',
    GIT_TERMINAL_PROMPT: '0',
    LC_ALL: 'C',
    ...options.env,
  });
  return new Promise((done, reject) => {
    const child = spawn('git', [...CONFIG, ...args], {
      cwd,
      env,
      stdio: ['pipe', 'pipe', 'pipe'],
      timeout: GIT_TIMEOUT_MS,
      killSignal: 'SIGKILL',
    });
    const out: Buffer[] = [];
    let size = 0;
    let stderr = '';
    child.stdout.on('data', (chunk: Buffer) => {
      size += chunk.length;
      if (size > GIT_OUTPUT_MAX_BYTES) {
        child.kill('SIGKILL');
        return;
      }
      out.push(chunk);
    });
    child.stderr.on('data', (chunk: Buffer) => {
      stderr = (stderr + chunk.toString()).slice(-2000);
    });
    child.on('error', (err) => reject(new GitError(args, err.message)));
    child.on('close', (code) => {
      if (size > GIT_OUTPUT_MAX_BYTES) reject(new GitError(args, 'too much output'));
      else if (code !== 0) reject(new GitError(args, stderr || `exit ${code}`));
      else done(Buffer.concat(out).toString('utf8'));
    });
    child.stdin.on('error', () => undefined);
    child.stdin.end(options.stdin ?? '');
  });
}

/** A `git` that answers null where the command's failure is an answer (no HEAD, no ref). */
export async function gitOrNull(cwd: string, args: readonly string[]): Promise<string | null> {
  try {
    return (await git(cwd, args)).trim();
  } catch {
    return null;
  }
}

export interface Checkout {
  /** The folder the agent works in: what a checkpoint's diff and revert are limited to. */
  readonly cwd: string;
  /** The root of its work tree. */
  readonly top: string;
}

/** The checkout `cwd` is in, or null when it is not in a git work tree (or git is not installed). */
export async function openCheckout(cwd: string): Promise<Checkout | null> {
  const answer = await gitOrNull(cwd, ['rev-parse', '--is-inside-work-tree', '--show-toplevel']);
  if (answer === null) return null;
  const [inside, top] = answer.split('\n');
  return inside === 'true' && top ? { cwd, top: resolve(top) } : null;
}

export interface Head {
  /** Null on a branch with no commit yet. */
  readonly commit: string | null;
  /** The branch, or empty when HEAD is detached. */
  readonly branch: string;
}

export async function readHead(checkout: Checkout): Promise<Head> {
  return {
    commit: await gitOrNull(checkout.cwd, ['rev-parse', '--verify', '--quiet', 'HEAD']),
    branch: (await gitOrNull(checkout.cwd, ['symbolic-ref', '--quiet', 'HEAD'])) ?? '',
  };
}

const nul = (output: string): string[] => output.split('\0').filter((entry) => entry !== '');

/** Bytes of the folder's new and modified files: what a snapshot would write. */
async function pendingBytes(checkout: Checkout): Promise<number> {
  const listed = await git(checkout.cwd, [
    'ls-files',
    '--others',
    '--modified',
    '--exclude-standard',
    '--full-name',
    '-z',
    '--',
    '.',
  ]);
  let total = 0;
  for (const path of new Set(nul(listed))) {
    total += (await lstat(join(checkout.top, path)).catch(() => null))?.size ?? 0;
    if (total > SNAPSHOT_MAX_BYTES) break;
  }
  return total;
}

/**
 * Starts the scratch index from the person's, so only what changed since is read again. The copy
 * keeps the original's modification time, rounded down: git re-reads a file whose own time is not
 * older than its index's, and a newer copy would pass off a same-size edit as unchanged.
 */
async function seedIndex(index: string, scratch: string): Promise<void> {
  try {
    const { atime, mtimeMs } = await stat(index);
    await copyFile(index, scratch, constants.COPYFILE_EXCL);
    await utimes(scratch, atime, Math.floor(mtimeMs / 1000));
  } catch (err) {
    // A repository with nothing added yet has no index.
    if ((err as NodeJS.ErrnoException).code !== 'ENOENT') throw err;
  }
}

/**
 * The folder's files as they are now (tracked and untracked, ignored ones left out), as a commit on
 * no branch. Outside the folder the tree holds what the person's index holds.
 */
export async function snapshot(checkout: Checkout, message: () => string): Promise<string> {
  if ((await pendingBytes(checkout)) > SNAPSHOT_MAX_BYTES) {
    throw new GitError(['add'], 'too many bytes of new files for a checkpoint');
  }
  const gitDir = (await git(checkout.cwd, ['rev-parse', '--absolute-git-dir'])).trim();
  const indexPath = resolve(
    checkout.cwd,
    (await git(checkout.cwd, ['rev-parse', '--git-path', 'index'])).trim(),
  );
  const scratch = join(gitDir, `gemies-index-${randomUUID()}`);
  const env = { GIT_INDEX_FILE: scratch };
  try {
    await seedIndex(indexPath, scratch);
    await git(checkout.cwd, ['add', '--all', '--', '.'], { env });
    const tree = (await git(checkout.cwd, ['write-tree'], { env })).trim();
    const { commit: head } = await readHead(checkout);
    return (
      await git(checkout.cwd, ['commit-tree', tree, ...(head ? ['-p', head] : []), '-m', message()])
    ).trim();
  } finally {
    await rm(scratch, { force: true });
    await rm(`${scratch}.lock`, { force: true });
  }
}

export interface RawChange {
  /** From the work tree's root. */
  readonly path: string;
  readonly status: 'A' | 'D' | 'M' | 'T';
  /** A submodule or nested repository: its files are not in the snapshot. */
  readonly gitlink: boolean;
}

/** What differs under the folder between two snapshots, a rename as a delete and an add. */
export async function changedPaths(
  checkout: Checkout,
  from: string,
  to: string,
): Promise<RawChange[]> {
  const parts = nul(
    // `--no-relative`: paths from the root, whatever the person's `diff.relative` says.
    await git(checkout.cwd, [
      'diff',
      '--raw',
      '-z',
      '--no-renames',
      '--no-relative',
      from,
      to,
      '--',
      '.',
    ]),
  );
  const out: RawChange[] = [];
  for (let i = 0; i + 1 < parts.length; i += 2) {
    const [oldMode = '', newMode = '', , , status = 'M'] = (parts[i] as string).slice(1).split(' ');
    out.push({
      path: parts[i + 1] as string,
      status: status[0] as RawChange['status'],
      gitlink: oldMode === '160000' || newMode === '160000',
    });
  }
  return out;
}
