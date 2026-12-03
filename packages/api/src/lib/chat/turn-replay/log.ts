/**
 * The owner's side of a resumable turn: numbers every frame the turn writes and keeps the newest
 * ones where a resume on any instance can read them.
 *
 * ## One place, at the response
 *
 * Frames are written all over the turn (the stream runner, the provider loop, tools through the SSE
 * emitter, the group-room forwarder), every one with `res.write`. Numbering them where they are
 * written would mean threading a counter through each of those; numbering them where they leave the
 * process cannot miss one. {@link TurnEventLog.attach} wraps the response's `write` once: a frame
 * (anything that is not an SSE comment) gets the next number as its `id:` line, goes to the client,
 * and is recorded. Comments (`: keepalive`) are not events and pass through untouched.
 *
 * ## Never in the turn's way
 *
 * The turn is the record and the buffer an optimisation of it. Recording is asynchronous and
 * ordered on one chain, a failed write is logged and dropped, and nothing here throws into `write`.
 * A resume that finds the buffer short answers with the stored message instead.
 */

import type { Response } from 'express';
import {
  TURN_REPLAY_EVICT_TO,
  TURN_REPLAY_MAX_BYTES,
  TURN_REPLAY_MAX_EVENTS,
  type TurnReplayMeta,
  type TurnReplayStatus,
} from '../../../domain/chat-turn-replay.js';
import { log } from '../../logger.js';
import { parseFrame, TurnStateFold } from './fold.js';
import type { TurnReplayStore } from './store.js';

export interface TurnEventLogOptions {
  readonly maxEvents?: number;
  readonly maxBytes?: number;
}

export class TurnEventLog {
  private seq = 0;
  private readonly fold = new TurnStateFold();
  /** What the buffer holds, oldest first, with each frame's size: the owner knows what to evict. */
  private readonly window: Array<{ seq: number; bytes: number }> = [];
  private windowBytes = 0;
  private chain: Promise<void> = Promise.resolve();
  private ended: TurnReplayStatus | undefined;
  private readonly maxEvents: number;
  private readonly maxBytes: number;

  constructor(
    private readonly store: TurnReplayStore,
    private readonly turnId: string,
    private readonly authorityKey: string,
    options: TurnEventLogOptions = {},
  ) {
    this.maxEvents = options.maxEvents ?? TURN_REPLAY_MAX_EVENTS;
    this.maxBytes = options.maxBytes ?? TURN_REPLAY_MAX_BYTES;
  }

  /** The number of the newest frame written. */
  get lastSeq(): number {
    return this.seq;
  }

  private meta(status: TurnReplayStatus, error?: Record<string, unknown>): TurnReplayMeta {
    return {
      authorityKey: this.authorityKey,
      status,
      lastSeq: this.seq,
      ...(error === undefined ? {} : { error }),
    };
  }

  /** Run a store write after the earlier ones; a failure is logged and the turn goes on. */
  private enqueue(write: () => Promise<void>): void {
    this.chain = this.chain.then(write).catch((err: unknown) => {
      log.v1.warn({ err, turnId: this.turnId }, 'Could not record a turn replay frame');
    });
  }

  /** Start numbering what `res` writes. Called once, before the turn's first frame. */
  attach(res: Response): void {
    const write = res.write.bind(res) as (chunk: unknown, ...rest: unknown[]) => boolean;
    this.enqueue(() => this.store.begin(this.turnId, this.meta('running')));
    res.write = ((chunk: unknown, ...rest: unknown[]): boolean => {
      if (typeof chunk !== 'string' || chunk.startsWith(':')) return write(chunk, ...rest);
      const frame = `id: ${++this.seq}\n${chunk}`;
      this.record(this.seq, frame);
      return write(frame, ...rest);
    }) as Response['write'];
  }

  private record(seq: number, frame: string): void {
    const parsed = parseFrame(frame);
    if (parsed) this.fold.apply(seq, parsed);
    const bytes = Buffer.byteLength(frame);
    this.window.push({ seq, bytes });
    this.windowBytes += bytes;

    const evicted = this.evict();
    const meta = this.meta('running');
    const checkpoint = evicted === undefined ? undefined : this.fold.snapshot(this.turnId, seq);
    this.enqueue(() =>
      this.store.append(this.turnId, {
        frame: { seq, frame },
        meta,
        ...(evicted === undefined ? {} : { evictThrough: evicted, checkpoint }),
      }),
    );
    if (parsed?.data === '[DONE]') this.end();
  }

  /**
   * Past either bound, drop the oldest frames down to a share of both, in one batch: the checkpoint
   * that covers them is written with the eviction, so it costs one write per batch, not per frame.
   * Returns the newest frame dropped. The newest frame is never dropped, however large.
   */
  private evict(): number | undefined {
    if (this.window.length <= this.maxEvents && this.windowBytes <= this.maxBytes) return undefined;
    const targetEvents = Math.floor(this.maxEvents * TURN_REPLAY_EVICT_TO);
    const targetBytes = Math.floor(this.maxBytes * TURN_REPLAY_EVICT_TO);
    let evictedThrough: number | undefined;
    while (
      this.window.length > 1 &&
      (this.window.length > targetEvents || this.windowBytes > targetBytes)
    ) {
      const dropped = this.window.shift();
      if (!dropped) break;
      this.windowBytes -= dropped.bytes;
      evictedThrough = dropped.seq;
    }
    return evictedThrough;
  }

  /**
   * The stream's terminator went out: the turn is over for anyone following it. How it ended is
   * what the stream said: an error frame is a failure (a Stop is its own kind of one), else it
   * completed.
   */
  private end(): void {
    const error = this.fold.error;
    const status: TurnReplayStatus =
      error === undefined ? 'completed' : error.code === 'turn_cancelled' ? 'cancelled' : 'failed';
    this.finish(status, error);
  }

  private finish(status: TurnReplayStatus, error?: Record<string, unknown>): void {
    if (this.ended !== undefined) return;
    this.ended = status;
    const meta = this.meta(status, error);
    this.enqueue(() => this.store.end(this.turnId, meta));
  }

  /**
   * The request is done. A turn that ended without writing its terminator (a refusal as JSON, an
   * exception before the stream) is ended here, as the route settled it, so nobody follows it
   * forever. Resolves once everything recorded has been written.
   */
  async close(completed: boolean): Promise<void> {
    this.finish(completed ? 'completed' : 'failed');
    await this.chain;
  }
}
