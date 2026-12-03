/**
 * The checkpoint messages between the daemon and Gemies (ADR 0052). Mirrors
 * `packages/api/src/domain/external-checkpoint.ts`.
 */

export type CheckpointOperation = 'add' | 'update' | 'delete' | 'rename';

export interface CheckpointFile {
  /** Relative to the agent's folder. */
  readonly path: string;
  readonly oldPath?: string;
  readonly operation: CheckpointOperation;
  readonly binary?: boolean;
  /** Its patch was too large to send; its lines are counted here instead. */
  readonly truncated?: boolean;
  readonly additions?: number;
  readonly deletions?: number;
}

/** What one write turn changed, and where its two snapshots are kept. */
export interface CheckpointReport {
  readonly id: string;
  readonly changes: readonly CheckpointFile[];
  /** The patches of the listed files, one `diff --git` section each. */
  readonly diff: string;
  /** How many files changed; more than `changes` lists when there were too many to send. */
  readonly files: number;
  /** Another write turn ran in the same folder meanwhile: it cannot be reverted. */
  readonly shared: boolean;
  /** False when the CLI's conversation cannot be started again without this turn. */
  readonly rewindable: boolean;
}

/** Why a revert was refused, before anything was touched; `failed` is the one that was not. */
export type RevertRefusal =
  | 'busy'
  | 'conflict'
  | 'head_moved'
  | 'ignore_rules_changed'
  | 'session_not_rewindable'
  | 'shared_checkout'
  | 'missing'
  | 'unsupported'
  | 'folder'
  | 'failed';

export type RevertResult =
  | { readonly ok: true; readonly paths: readonly string[] }
  | { readonly ok: false; readonly reason: RevertRefusal; readonly paths?: readonly string[] };
