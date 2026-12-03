/**
 * Resumable chat streams: the vocabulary `lib/chat/turn-replay/` and the SDK share.
 *
 * Every frame a streaming turn writes carries a per-turn sequence number as its SSE `id:`. The
 * turn's owner keeps the most recent frames in a bounded replay buffer; a client whose connection
 * dropped reconnects on `GET /v1/chat/turns/:turnId/stream` with the last number it applied and
 * gets what followed it. A cursor older than the buffer, or a turn that already finished, is
 * answered with one snapshot of the turn's state instead (`docs/chat-runtime.mdx`).
 */

/** The frame events the SDK reads; the snapshot is one more `event:` of the same stream. */
export const TURN_SNAPSHOT_EVENT = 'alia.snapshot';

/**
 * The buffer's bounds. A turn that writes more than this keeps only the newest frames; what was
 * dropped is folded into the snapshot a late cursor receives, so the bound costs a reconnect
 * after a long gap one snapshot rather than the turn.
 */
export const TURN_REPLAY_MAX_EVENTS = 512;
export const TURN_REPLAY_MAX_BYTES = 1_048_576;
/** A full buffer drops down to this share of both bounds, so eviction is a batch, not every frame. */
export const TURN_REPLAY_EVICT_TO = 0.75;

/**
 * The frames a snapshot carries in addition to the folded text and tool calls: the turn's other
 * events (a title, the context card, a pending host action, usage), newest kept.
 */
export const TURN_SNAPSHOT_MAX_FRAMES = 64;
export const TURN_SNAPSHOT_MAX_BYTES = 262_144;

/** How long a running turn's buffer lives after its last frame, and a finished one's. */
export const TURN_REPLAY_ACTIVE_TTL_SECONDS = 300;
export const TURN_REPLAY_FINISHED_TTL_SECONDS = 120;

/** How often a resumed stream checks that the turn it follows still has an owner. */
export const TURN_RESUME_OWNER_CHECK_MS = 5_000;

/** Reconnects one person may make per minute, across turns. */
export const TURN_RESUME_RATE_PER_MINUTE = 60;

export type TurnReplayStatus = 'running' | 'completed' | 'failed' | 'cancelled';

/** One frame of the stream, exactly as written (its `id:` line included). */
export interface ReplayFrame {
  readonly seq: number;
  readonly frame: string;
}

/** A frame of the stream, read back: the shape a snapshot carries its non-text events in. */
export interface SnapshotFrame {
  readonly seq: number;
  readonly event: string;
  readonly data: string;
}

export interface SnapshotToolInvocation {
  readonly toolCallId: string;
  readonly toolName: string;
  readonly state: 'call' | 'result';
  /** The arguments as the wire sends them: a JSON string. */
  readonly arguments: string;
  readonly result?: unknown;
}

/**
 * The turn's state as of `seq`: the words, the reasoning and the tool calls so far, and the other
 * frames that carry state. `seq` is absent when the snapshot is the stored message of a turn whose
 * buffer has expired.
 */
export interface TurnSnapshot {
  readonly eventVersion: 1;
  readonly turnId: string;
  readonly seq?: number;
  readonly content: string;
  /** Absent when the snapshot is a stored reply: reasoning is not stored, so the reader keeps its own. */
  readonly reasoning?: string;
  readonly toolInvocations: readonly SnapshotToolInvocation[];
  readonly frames: readonly SnapshotFrame[];
}

/** What the owner records about a turn, apart from its frames. */
export interface TurnReplayMeta {
  /** Whose turn it is (`TurnIdentity.authorityKey`); a resume of anyone else's is refused. */
  readonly authorityKey: string;
  readonly status: TurnReplayStatus;
  readonly lastSeq: number;
  /** The error envelope the turn ended with, when it ended in one. */
  readonly error?: Record<string, unknown>;
}

/** The kill switch for the whole feature: `CHAT_TURN_REPLAY=off`. On otherwise. */
export function turnReplayEnabled(env: NodeJS.ProcessEnv = process.env): boolean {
  return env.CHAT_TURN_REPLAY?.trim().toLowerCase() !== 'off';
}
