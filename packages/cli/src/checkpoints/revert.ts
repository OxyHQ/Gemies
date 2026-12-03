/**
 * Putting a folder back to how it was before a turn (Gemies ADR 0052 §4). Only the files the
 * reverted turns changed are written, only while nothing else has changed them since, and what they
 * held is kept under a `replaced` ref first. The person's branch, index and commits are never moved.
 */
import type { Stats } from 'node:fs';
import { lstat, readdir, rm, rmdir } from 'node:fs/promises';
import { basename, dirname, join } from 'node:path';
import { checkouts, type CheckoutRegistry } from './checkouts.js';
import {
  changedPaths,
  type Checkout,
  git,
  gitOrNull,
  openCheckout,
  readHead,
  snapshot,
} from './git.js';
import { checkpointRef, type CheckpointTrailers, parseTrailers } from './refs.js';
import type { RevertRefusal, RevertResult } from './types.js';

export interface RevertInput {
  readonly agentId: string;
  readonly requestId: string;
  readonly cwd: string;
  readonly conversationId: string;
  /** The turn to go back to before, then every later one, oldest first. */
  readonly checkpointIds: readonly string[];
  readonly log?: (message: string) => void;
  readonly registry?: CheckoutRegistry;
}

interface Stored extends CheckpointTrailers {
  readonly before: string;
  readonly after: string;
}

/** How many paths one git command is asked about, well inside the system's argument limit. */
const PATHS_PER_COMMAND = 200;

const refused = (reason: RevertRefusal, paths?: readonly string[]): RevertResult => ({
  ok: false,
  reason,
  ...(paths ? { paths: paths.slice(0, 20) } : {}),
});

async function load(checkout: Checkout, agentId: string, id: string): Promise<Stored | null> {
  const commit = (name: 'before' | 'after') =>
    gitOrNull(checkout.cwd, [
      'rev-parse',
      '--verify',
      '--quiet',
      `${checkpointRef(agentId, id, name)}^{commit}`,
    ]);
  const [before, after] = await Promise.all([commit('before'), commit('after')]);
  if (!before || !after) return null;
  const message = await git(checkout.cwd, [
    'log',
    '-1',
    '--no-show-signature',
    '--format=%B',
    after,
  ]);
  return { before, after, ...parseTrailers(message) };
}

const stat = (path: string): Promise<Stats | null> => lstat(path).catch(() => null);

/** The files among `paths` that a snapshot holds. */
async function heldBy(checkout: Checkout, commit: string, paths: readonly string[]) {
  const wanted = new Set(paths);
  const held = new Set<string>();
  for (let at = 0; at < paths.length; at += PATHS_PER_COMMAND) {
    const listed = await git(checkout.top, [
      'ls-tree',
      '-r',
      '-z',
      '--name-only',
      commit,
      '--',
      ...paths.slice(at, at + PATHS_PER_COMMAND),
    ]);
    // A path that was a folder then lists what it held: only the paths asked about count.
    for (const path of listed.split('\0')) if (wanted.has(path)) held.add(path);
  }
  return held;
}

const parentsOf = (path: string): string[] => {
  const parents: string[] = [];
  for (let at = dirname(path); at !== '.'; at = dirname(at)) parents.unshift(at);
  return parents;
};

/** Whether the folder already is how the target snapshot had it, ignored files included. */
async function alreadyThere(
  checkout: Checkout,
  target: string,
  now: string,
  touched: ReadonlySet<string>,
  held: ReadonlySet<string>,
): Promise<boolean> {
  const differs = await changedPaths(checkout, target, now);
  if (differs.some((change) => touched.has(change.path))) return false;
  for (const path of touched) {
    if (held.has(path)) continue;
    const found = await stat(join(checkout.top, path));
    if (found && !found.isDirectory()) return false;
  }
  return true;
}

/**
 * Whether writing or deleting `path` would take something the snapshots do not account for: a
 * folder replaced by a link (which could lead out of the checkout), or ignored files where a file
 * has to go.
 */
async function blocked(
  checkout: Checkout,
  path: string,
  touched: ReadonlySet<string>,
  existsAfter: boolean,
  existsBefore: boolean,
): Promise<boolean> {
  for (const parent of parentsOf(path)) {
    const found = await stat(join(checkout.top, parent));
    if (!found) break;
    if (found.isSymbolicLink()) return true;
    if (!found.isDirectory()) return !touched.has(parent);
  }
  const found = await stat(join(checkout.top, path));
  if (!found) return false;
  if (found.isDirectory()) {
    if (!existsBefore) return false;
    const inside = await readdir(join(checkout.top, path), {
      recursive: true,
      withFileTypes: true,
    });
    return inside.some(
      (entry) =>
        !entry.isDirectory() &&
        !touched.has(
          join(entry.parentPath, entry.name)
            .slice(checkout.top.length + 1)
            .replaceAll('\\', '/'),
        ),
    );
  }
  // A file where the last turn left none: someone made it since, and it may be ignored.
  return !existsAfter;
}

async function restore(
  checkout: Checkout,
  source: string,
  paths: readonly string[],
  held: ReadonlySet<string>,
): Promise<void> {
  // Deletions first, so a file can take the place of a folder and a folder the place of a file.
  for (const path of paths.filter((p) => !held.has(p))) {
    await rm(join(checkout.top, path), { force: true });
    for (const parent of parentsOf(path).reverse()) {
      const removed = await rmdir(join(checkout.top, parent)).then(
        () => true,
        () => false,
      );
      if (!removed) break;
    }
  }
  const written = paths.filter((p) => held.has(p));
  if (written.length === 0) return;
  // The work tree only: what the person has staged stays staged.
  await git(
    checkout.top,
    [
      'restore',
      `--source=${source}`,
      '--worktree',
      '--pathspec-from-file=-',
      '--pathspec-file-nul',
    ],
    { stdin: written.map((path) => `:(top,literal)${path}\0`).join('') },
  );
}

async function revertIn(checkout: Checkout, input: RevertInput): Promise<RevertResult> {
  const stored: Stored[] = [];
  for (const id of input.checkpointIds) {
    const checkpoint = await load(checkout, input.agentId, id);
    if (!checkpoint || checkpoint.conversationId !== input.conversationId)
      return refused('missing');
    stored.push(checkpoint);
  }
  const first = stored[0];
  const last = stored.at(-1);
  if (!first || !last) return refused('missing');
  // The CLI's conversation first: nothing is touched when it cannot be taken back too.
  if (stored.some((c) => !c.rewindable)) return refused('session_not_rewindable');
  if (stored.some((c) => c.shared)) return refused('shared_checkout');

  const head = await readHead(checkout);
  const base = await gitOrNull(checkout.cwd, [
    'rev-parse',
    '--verify',
    '--quiet',
    `${first.before}^`,
  ]);
  if (head.commit !== base || head.branch !== first.branch) return refused('head_moved');

  const touched = new Set<string>();
  for (const checkpoint of stored) {
    for (const change of await changedPaths(checkout, checkpoint.before, checkpoint.after)) {
      if (change.gitlink) return refused('unsupported', [change.path]);
      touched.add(change.path);
    }
  }
  const paths = [...touched];
  // Which files are ignored decides what a snapshot holds: with that changed, it cannot be trusted.
  const rules = paths.filter((path) => basename(path) === '.gitignore');
  if (rules.length > 0) return refused('ignore_rules_changed', rules);
  if (paths.length === 0) return { ok: true, paths: [] };

  const now = await snapshot(checkout, () => 'gemies checkpoint: replaced by a revert');
  const heldBefore = await heldBy(checkout, first.before, paths);
  // Asked again after the answer was lost on the way: it is done, and nothing is left to write.
  if (await alreadyThere(checkout, first.before, now, touched, heldBefore)) {
    return { ok: true, paths };
  }
  // Whatever changed outside the reverted turns: between one and the next, and since the last.
  const elsewhere = new Set<string>();
  for (const [index, checkpoint] of stored.entries()) {
    const next = stored[index + 1]?.before ?? now;
    for (const change of await changedPaths(checkout, checkpoint.after, next)) {
      elsewhere.add(change.path);
    }
  }
  const heldAfter = await heldBy(checkout, last.after, paths);
  const conflicts: string[] = [];
  for (const path of paths) {
    if (
      elsewhere.has(path) ||
      (await blocked(checkout, path, touched, heldAfter.has(path), heldBefore.has(path)))
    ) {
      conflicts.push(path);
    }
  }
  if (conflicts.length > 0) return refused('conflict', conflicts);

  await git(checkout.cwd, [
    'update-ref',
    checkpointRef(input.agentId, input.requestId, 'replaced'),
    now,
  ]);
  await restore(checkout, first.before, paths, heldBefore);
  return { ok: true, paths };
}

/** Git names files from the work tree's root; the answer names them as the turn's changes do. */
async function relativeToFolder(checkout: Checkout, result: RevertResult): Promise<RevertResult> {
  const prefix = (await git(checkout.cwd, ['rev-parse', '--show-prefix'])).trim();
  if (!result.paths || prefix === '') return result;
  const relative = (path: string) => (path.startsWith(prefix) ? path.slice(prefix.length) : path);
  return { ...result, paths: result.paths.map(relative) };
}

export async function revertCheckpoints(input: RevertInput): Promise<RevertResult> {
  const registry = input.registry ?? checkouts;
  try {
    const result = await registry.exclusively(input.cwd, async () => {
      const checkout = await openCheckout(input.cwd);
      if (!checkout) return refused('missing');
      return relativeToFolder(checkout, await revertIn(checkout, input));
    });
    return result ?? refused('busy');
  } catch (err) {
    input.log?.(`revert failed: ${err instanceof Error ? err.message : String(err)}`);
    return refused('failed');
  }
}
