/**
 * One connection's budget (ADR 0050): what a reader that stopped reading may keep in this process.
 *
 * `res.write` never refuses: past the socket's high-water mark it keeps buffering for as long as the
 * turn produces. This waits for `drain` instead, holding the frames itself, merging the deltas among
 * them so a backlog of tokens is a few frames and not thousands. A connection whose backlog passes
 * its budget, or that accepts nothing for {@link SUBSCRIBER_STALL_TIMEOUT_MS}, is cut.
 *
 * Cut, never thinned. Dropping some frames and sending later ones would move the reader's cursor
 * past what it never got. Cutting drops everything unsent, so the cursor stays at the last frame the
 * reader has, and `GET /v1/chat/turns/:turnId/stream` gives it the rest (or a snapshot of it). The
 * turn itself is not this connection: it runs on and is stored. Nothing here waits, so one stuck
 * reader delays no other.
 *
 * It must be attached INSIDE the replay log and the coalescer (nearest the socket): the log records
 * every frame of the turn, whatever this connection manages to receive.
 */

import type { Response } from 'express';
import { log } from '../../logger.js';
import {
  SUBSCRIBER_MAX_PENDING_BYTES,
  SUBSCRIBER_MAX_PENDING_FRAMES,
  SUBSCRIBER_STALL_TIMEOUT_MS,
  streamProtectionEnabled,
} from './config.js';
import { MergedDelta, parseDeltaFrame } from './delta-frames.js';

export interface SubscriberLimits {
  readonly maxFrames?: number;
  readonly maxBytes?: number;
  readonly stallTimeoutMs?: number;
}

/** A write waiting for the socket: deltas merged so far, or a call to `write` as it was made. */
interface Pending {
  readonly chunk: MergedDelta | { readonly args: unknown[] };
  bytes: number;
}

const argsOf = ({ chunk }: Pending): unknown[] =>
  chunk instanceof MergedDelta ? [chunk.frame()] : chunk.args;

export function guardSlowConsumer(res: Response, limits: SubscriberLimits = {}): void {
  if (!streamProtectionEnabled()) return;

  const maxFrames = limits.maxFrames ?? SUBSCRIBER_MAX_PENDING_FRAMES;
  const maxBytes = limits.maxBytes ?? SUBSCRIBER_MAX_PENDING_BYTES;
  const stallTimeoutMs = limits.stallTimeoutMs ?? SUBSCRIBER_STALL_TIMEOUT_MS;
  const write = res.write.bind(res) as (...args: unknown[]) => boolean;
  const end = res.end.bind(res) as (...args: unknown[]) => Response;

  let queue: Pending[] = [];
  let queuedBytes = 0;
  /** The socket refused a write and has not drained since. */
  let blocked = false;
  /** `end` was called, or the connection is gone: nothing more is held. */
  let ended = false;
  let watching = false;
  let stall: ReturnType<typeof setTimeout> | undefined;

  const disarmStall = (): void => {
    clearTimeout(stall);
    stall = undefined;
  };

  const release = (): void => {
    queue = [];
    queuedBytes = 0;
    disarmStall();
  };

  const cut = (reason: 'budget' | 'stalled'): void => {
    log.v1.warn(
      { reason, pendingFrames: queue.length, pendingBytes: queuedBytes },
      'Cutting a stream its reader is not keeping up with',
    );
    ended = true;
    release();
    res.destroy();
  };

  const armStall = (): void => {
    disarmStall();
    stall = setTimeout(() => cut('stalled'), stallTimeoutMs);
    stall.unref?.();
  };

  /** From the first refused write on, a closed connection drops what is held for it. */
  const watchClose = (): void => {
    if (watching) return;
    watching = true;
    res.once('close', () => {
      ended = true;
      release();
    });
  };

  const send = (args: unknown[]): boolean => {
    const accepted = write(...args);
    if (accepted === false && !blocked) {
      blocked = true;
      watchClose();
      armStall();
      res.once('drain', onDrain);
    }
    return accepted;
  };

  function onDrain(): void {
    blocked = false;
    disarmStall();
    while (!blocked) {
      const next = queue.shift();
      if (!next) return;
      queuedBytes -= next.bytes;
      send(argsOf(next));
    }
  }

  /** Hold a write until the socket drains; past the budget, cut the connection instead. */
  const hold = (args: unknown[]): void => {
    const [chunk] = args;
    const delta = typeof chunk === 'string' && args.length === 1 ? parseDeltaFrame(chunk) : null;
    const tail = queue.at(-1);
    const merged = delta !== null && tail?.chunk instanceof MergedDelta && tail.chunk.append(delta);
    const bytes = merged
      ? Buffer.byteLength(delta.text)
      : typeof chunk === 'string' || chunk instanceof Uint8Array
        ? Buffer.byteLength(chunk)
        : 0;
    // One frame is never refused, however large: only a backlog is.
    const overBytes = queuedBytes + bytes > maxBytes;
    const overFrames = !merged && queue.length >= maxFrames;
    if (queue.length > 0 && (overBytes || overFrames)) {
      cut('budget');
      return;
    }
    queuedBytes += bytes;
    if (merged && tail) tail.bytes += bytes;
    else queue.push({ chunk: delta === null ? { args } : new MergedDelta(delta), bytes });
  };

  res.write = ((chunk: unknown, ...rest: unknown[]): boolean => {
    // Nobody is left to read it. The turn goes on writing; this connection keeps none of it.
    if (res.destroyed) return false;
    if (ended) return write(chunk, ...rest);
    if (!blocked) return send([chunk, ...rest]);
    // A keep-alive comment behind a backlog keeps nothing alive.
    if (!(typeof chunk === 'string' && chunk.startsWith(':'))) hold([chunk, ...rest]);
    return false;
  }) as Response['write'];

  res.end = ((...args: unknown[]): Response => {
    const backlog = !ended && blocked;
    ended = true;
    if (!backlog) return end(...args);
    // The backlog is within budget, so hand it all to the socket and let the response end as
    // usual; a reader that never takes it is cut by the same deadline.
    for (const pending of queue) write(...argsOf(pending));
    release();
    res.off('drain', onDrain);
    armStall();
    res.once('finish', disarmStall);
    return end(...args);
  }) as Response['end'];
}
