/**
 * A coding agent's per-turn checkpoints (Gemies ADR 0052): the shapes the host reads from Gemies
 * and the pure reading of what a conversation stored.
 */
import type { ToolInvocation } from '../types';
import { type CallFileChange, fileChangesFrom, isCheckpointCall } from './file-changes';

/** Why going back to before a turn is refused. `offline`: the computer could not be asked. */
export const TURN_REVERT_REFUSALS = [
  'busy',
  'conflict',
  'head_moved',
  'ignore_rules_changed',
  'session_not_rewindable',
  'shared_checkout',
  'missing',
  'unsupported',
  'folder',
  'failed',
  'already_reverted',
  'offline',
] as const;
export type TurnRevertRefusal = (typeof TURN_REVERT_REFUSALS)[number];

/** One turn's checkpoint, as `GET /agents/external/:agentId/checkpoints` answers it. */
export interface TurnCheckpoint {
  readonly id: string;
  readonly createdAt: string;
  readonly revertedAt: string | null;
  /** How many files the turn changed; `changes` may list fewer. */
  readonly files: number;
  /** The server's file changes, read with `checkpointChanges`. */
  readonly changes: unknown;
  readonly blocked: TurnRevertRefusal | null;
}

export interface TurnCheckpointList {
  /** Whether this Gemies reverts turns at all; the diffs are shown either way. */
  readonly revertAvailable: boolean;
  /** Oldest first. */
  readonly checkpoints: readonly TurnCheckpoint[];
}

export type TurnRevertAnswer =
  | { readonly ok: true; readonly paths: readonly string[] }
  | { readonly ok: false; readonly reason: TurnRevertRefusal };

/** The checkpoint a stored turn names. */
export interface MessageCheckpoint {
  readonly checkpointId: string;
  readonly agentId: string;
  /** How many files the turn changed. */
  readonly files: number;
}

/** A refusal in words the app has; one it does not know is a failure. */
export function turnRevertRefusalOf(reason: unknown): TurnRevertRefusal {
  return (TURN_REVERT_REFUSALS as readonly unknown[]).includes(reason)
    ? (reason as TurnRevertRefusal)
    : 'failed';
}

export function messageCheckpoint(calls: readonly ToolInvocation[]): MessageCheckpoint | null {
  const call = calls.filter(isCheckpointCall).at(-1);
  if (call?.state !== 'result') return null;
  const result = call.result as Record<string, unknown> | undefined;
  const { checkpointId, agentId, files } = result ?? {};
  if (typeof checkpointId !== 'string' || typeof agentId !== 'string') return null;
  return { checkpointId, agentId, files: typeof files === 'number' ? files : 0 };
}

export function checkpointChanges(checkpoint: TurnCheckpoint): CallFileChange[] {
  return fileChangesFrom(checkpoint.changes, checkpoint.id);
}

/** What the conversation's turns still change, turn by turn: reverted ones are left out. */
export function conversationFileChanges(checkpoints: readonly TurnCheckpoint[]): CallFileChange[] {
  return checkpoints.filter((c) => c.revertedAt === null).flatMap(checkpointChanges);
}
