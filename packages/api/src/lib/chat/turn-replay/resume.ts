/**
 * `GET /v1/chat/turns/:turnId/stream`: pick a dropped chat stream up where it was cut.
 *
 * The client sends the number of the last frame it applied (the SSE `Last-Event-ID` header the
 * platform reconnect sends, or `?cursor=`) and the conversation and reply it was streaming
 * (`?conversationId=`, `?assistantMessageId=`). The answer is the same SSE stream the turn wrote:
 *
 *  - The turn is running and the frames after the cursor are buffered: those, then the live ones.
 *  - The turn is running and the cursor is older than the buffer: one `alia.snapshot` of the turn's
 *    state, the buffered frames after it, then the live ones.
 *  - The turn finished: the stored message as one `alia.snapshot`, then the terminator. A turn that
 *    failed or was stopped ends with its typed error instead, as the original stream did.
 *
 * ## Who may resume
 *
 * Exactly who may stop the turn (`turnIdentity`): the same person, from the same surface, for the
 * same conversation. A turn that is not theirs is `turn_not_found`, the answer for one that does
 * not exist, and the buffer's own record of whose turn it is must agree.
 *
 * ## Across instances
 *
 * The instance running the turn writes the buffer to a shared store and publishes each frame; this
 * one subscribes BEFORE it reads, so a frame written between the two is delivered once by the
 * subscription and skipped by number if the read had it too. Pub/sub is at-most-once, so a frame
 * that does not follow the last one sent is read from the store instead, and a periodic check does
 * the same for a lost end-of-turn.
 */

import type { Request, Response } from 'express';
import { getDb } from '../../../db';
import { findClientMessageRow } from '../../../db/chat/messageRepository.js';
import type { TurnIdentity } from '../../../db/chat/turnControlRepository.js';
import type { ChatTurnState } from '../../../domain/chat-turn-control.js';
import {
  TURN_RESUME_OWNER_CHECK_MS,
  TURN_RESUME_RATE_PER_MINUTE,
  TURN_SNAPSHOT_EVENT,
  type TurnReplayMeta,
  type TurnSnapshot,
} from '../../../domain/chat-turn-replay.js';
import { log } from '../../logger.js';
import { checkWindowLimit } from '../../sliding-window-limiter.js';
import { toClientMessage } from '../client-message.js';
import { SSEWriter } from '../sse-writer.js';
import { guardSlowConsumer } from '../stream-delivery/subscriber-outbox.js';
import { answerTurnControlError, chatTurnControl, turnIdentity } from '../turn-control.js';
import {
  getTurnReplayStore,
  type LiveEvent,
  type ReplayRead,
  type TurnReplayStore,
} from './store.js';

const DONE_FRAME = 'data: [DONE]\n\n';

/** The cursor of the request: `?cursor=` wins over the header; absent is the start of the turn. */
export function resumeCursor(req: Request): number {
  const raw = typeof req.query.cursor === 'string' ? req.query.cursor : req.get('last-event-id');
  if (raw === undefined || raw === '') return 0;
  if (!/^\d{1,15}$/.test(raw)) throw new TypeError('Invalid cursor');
  return Number(raw);
}

/** A snapshot as a frame; its `id:` is the number its state runs through, when it has one. */
export function snapshotFrame(snapshot: TurnSnapshot): string {
  const id = snapshot.seq === undefined ? '' : `id: ${snapshot.seq}\n`;
  return `${id}event: ${TURN_SNAPSHOT_EVENT}\ndata: ${JSON.stringify(snapshot)}\n\n`;
}

/** How a turn that did not complete ends its stream when the buffer recorded no error of its own. */
function endedError(status: 'failed' | 'cancelled'): Record<string, unknown> {
  return status === 'cancelled'
    ? { code: 'turn_cancelled', message: 'Generation stopped', type: 'cancelled', retryable: false }
    : {
        code: 'turn_interrupted',
        message: 'The turn did not finish.',
        type: 'server_error',
        retryable: true,
      };
}

function plainText(content: string | readonly { type: string; text?: unknown }[]): string {
  if (typeof content === 'string') return content;
  return content
    .map((part) => (part.type === 'text' && typeof part.text === 'string' ? part.text : ''))
    .join('');
}

/**
 * The stored reply of a turn that completed, as a snapshot: what the thread shows after a reload.
 * Read scoped to the requester's own conversation, so it can only return their own message.
 */
async function storedSnapshot(
  req: Request,
  turn: TurnIdentity,
  seq: number | undefined,
): Promise<TurnSnapshot | null> {
  const messageId = req.query.assistantMessageId;
  const ownerId = req.user?.id ?? req.supportPrincipal?.id;
  if (!ownerId || turn.conversationId === null || typeof messageId !== 'string') return null;
  const row = await findClientMessageRow(getDb(), ownerId, turn.conversationId, messageId);
  const message = row ? toClientMessage(row) : null;
  if (message?.role !== 'assistant') return null;
  return {
    eventVersion: 1,
    turnId: turn.id,
    ...(seq === undefined ? {} : { seq }),
    content: plainText(message.content),
    toolInvocations: (message.toolInvocations ?? []).map((call) => ({
      toolCallId: call.toolCallId,
      toolName: call.toolName,
      state: call.state === 'result' ? 'result' : 'call',
      arguments: JSON.stringify(call.args ?? {}),
      ...(call.result === undefined ? {} : { result: call.result }),
    })),
    frames: [],
  };
}

/** End a stream for a turn that is over: its stored reply and the terminator, or its typed error. */
async function endFinished(
  req: Request,
  sse: SSEWriter,
  res: Response,
  turn: TurnIdentity,
  state: ChatTurnState,
  meta: TurnReplayMeta | null,
): Promise<void> {
  sse.stopKeepAlive();
  if (state === 'completed') {
    const snapshot = await storedSnapshot(req, turn, meta?.lastSeq);
    if (snapshot === null) {
      sse.writeError({
        code: 'turn_replay_unavailable',
        message: 'The reply of this turn could not be found.',
        type: 'invalid_request_error',
        retryable: false,
      });
      return;
    }
    res.write(snapshotFrame(snapshot));
    sse.done();
    return;
  }
  sse.writeError(meta?.error ?? endedError(state === 'cancelled' ? 'cancelled' : 'failed'));
}

/** One resumed connection to a running turn. */
class ResumedStream {
  /** The number of the newest frame this connection has written. */
  private sent: number;
  private sawDone = false;
  private over = false;
  private timer: ReturnType<typeof setInterval> | undefined;
  private unsubscribe: (() => void) | undefined;
  /** Everything that writes runs on this chain, so frames cannot interleave. */
  private serial: Promise<void> = Promise.resolve();

  constructor(
    private readonly req: Request,
    private readonly res: Response,
    private readonly sse: SSEWriter,
    private readonly store: TurnReplayStore,
    private readonly turn: TurnIdentity,
    cursor: number,
  ) {
    this.sent = cursor;
  }

  /** Whether the buffer holds a turn of this person's to follow; false writes nothing. */
  async open(): Promise<boolean> {
    this.unsubscribe = await this.store.subscribe(this.turn.id, (event) => this.onLive(event));
    const read = await this.store.read(this.turn.id, this.sent);
    if (!this.owns(read.meta)) {
      this.leave();
      return false;
    }
    // The client left while this was being set up: its `close` has fired and will not again.
    if (this.res.destroyed) {
      this.leave();
      return true;
    }
    this.sse.openEarly();
    this.sse.startKeepAlive();
    this.res.on('close', () => this.leave());
    this.run(() => this.advance(read));
    return true;
  }

  private owns(meta: TurnReplayMeta | null): meta is TurnReplayMeta {
    return meta !== null && meta.authorityKey === this.turn.authorityKey;
  }

  /** Watch whether the turn still has an owner: the one thing a lost message could hide. */
  watch(describe: () => Promise<ChatTurnState>): void {
    // Already ended (the turn was over when it was read) or left: there is nothing to watch.
    if (this.over) return;
    this.timer = setInterval(() => {
      this.run(async () => {
        await this.advance();
        if (this.over) return;
        const state = await describe();
        if (state === 'running' || state === 'finishing') return;
        // The control row says the turn is over and the buffer never said so: the owner is gone,
        // or its last message was lost. The stored turn is the record.
        this.over = true;
        await endFinished(this.req, this.sse, this.res, this.turn, state, null);
        this.leave();
      });
    }, TURN_RESUME_OWNER_CHECK_MS);
    this.timer.unref();
  }

  /** The connection is done: nothing more is written, and nothing of it stays behind. */
  private leave(): void {
    this.over = true;
    clearInterval(this.timer);
    this.timer = undefined;
    this.unsubscribe?.();
    this.unsubscribe = undefined;
    this.sse.stopKeepAlive();
  }

  private run(step: () => Promise<void>): void {
    this.serial = this.serial.then(step).catch((err: unknown) => {
      log.v1.warn({ err, turnId: this.turn.id }, 'A resumed turn stream failed');
      if (!this.over) {
        this.over = true;
        this.sse.writeError({
          code: 'turn_interrupted',
          message: 'The turn did not finish.',
          type: 'server_error',
          retryable: true,
        });
      }
      this.leave();
    });
  }

  private onLive(event: LiveEvent): void {
    if (this.over) return;
    if (event.kind === 'frame') {
      const { seq, frame } = event.frame;
      if (seq <= this.sent) return;
      // The next frame in order goes straight out; any other means one was missed in between.
      if (seq === this.sent + 1) this.run(async () => this.write(seq, frame));
      else this.run(() => this.advance());
      return;
    }
    this.run(() => this.advance());
  }

  private write(seq: number, frame: string): void {
    if (this.over || seq <= this.sent) return;
    this.sent = seq;
    this.sawDone = frame.endsWith(DONE_FRAME);
    this.res.write(frame);
  }

  /**
   * Bring the connection up to the buffer: a snapshot first when frames it needs were evicted, then
   * every buffered frame after what it has, and the turn's end when the buffer says it is over.
   */
  private async advance(first?: ReplayRead): Promise<void> {
    if (this.over) return;
    const read = first ?? (await this.store.read(this.turn.id, this.sent));
    const meta = read.meta;
    if (!this.owns(meta)) {
      this.over = true;
      this.sse.writeError(endedError('failed'));
      this.leave();
      return;
    }
    const gap =
      meta.lastSeq > this.sent &&
      (read.frames.length === 0 || read.frames[0].seq !== this.sent + 1);
    if (gap) {
      const checkpoint = read.checkpoint;
      if (checkpoint === null || checkpoint.seq === undefined) {
        this.over = true;
        this.sse.writeError(endedError('failed'));
        this.leave();
        return;
      }
      this.res.write(snapshotFrame(checkpoint));
      this.sent = checkpoint.seq;
    }
    for (const { seq, frame } of read.frames) this.write(seq, frame);
    if (meta.status === 'running') return;

    this.over = true;
    this.leave();
    if (this.sawDone) this.res.end();
    else if (meta.status === 'completed') this.sse.done();
    else this.sse.writeError(meta.error ?? endedError(meta.status));
  }
}

export async function resumeChatTurn(req: Request, res: Response): Promise<void> {
  res.setHeader('Cache-Control', 'no-store');
  const store = getTurnReplayStore();
  try {
    const cursor = resumeCursor(req);
    const turn = await turnIdentity(req, req.params.turnId);
    const limit = await checkWindowLimit(
      `rl:turn-resume:${turn.authorityKey}`,
      TURN_RESUME_RATE_PER_MINUTE,
      { onUnavailable: 'open' }, // authenticated; the control row is the authority
    );
    if (!limit.allowed) {
      res.setHeader('Retry-After', String(limit.resetInSeconds ?? 60));
      res.status(429).json({ error: { code: 'RATE_LIMIT_EXCEEDED' } });
      return;
    }
    const control = chatTurnControl().repository;
    const state = await control.describe(turn);
    guardSlowConsumer(res);
    const sse = new SSEWriter(res);

    if (state !== 'running' && state !== 'finishing') {
      const { meta } = await store.read(turn.id, Number.MAX_SAFE_INTEGER);
      sse.openEarly();
      await endFinished(
        req,
        sse,
        res,
        turn,
        state,
        meta?.authorityKey === turn.authorityKey ? meta : null,
      );
      return;
    }

    const stream = new ResumedStream(req, res, sse, store, turn, cursor);
    if (!(await stream.open())) {
      res.status(404).json({
        error: {
          code: 'turn_replay_unavailable',
          message: 'turn_replay_unavailable',
          type: 'invalid_request_error',
        },
      });
      return;
    }
    stream.watch(async () => {
      try {
        return await control.describe(turn);
      } catch (err: unknown) {
        log.v1.warn({ err, turnId: turn.id }, 'Could not check the owner of a resumed turn');
        return 'running';
      }
    });
  } catch (error) {
    if (res.headersSent) {
      log.v1.warn({ err: error }, 'A resumed turn stream failed');
      if (!res.writableEnded) res.end();
      return;
    }
    answerTurnControlError(res, error);
  }
}
