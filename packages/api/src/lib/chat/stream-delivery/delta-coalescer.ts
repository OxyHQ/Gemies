/**
 * Writes a burst of deltas as one frame (ADR 0050).
 *
 * A model streams a token at a time, and each one used to be a frame: numbered, buffered, published
 * and pushed down the socket. The first delta after a quiet moment still goes out at once; the ones
 * that follow within the window are held and written together when it closes. Any other frame writes
 * what is held first, so the stream's order is never changed.
 *
 * It wraps the response's `write` and `end`, the one place every writer of a turn goes through, and
 * is attached OUTSIDE the replay log (`turn-replay/log.ts`): what gets a number, is recorded and is
 * published is the merged frame, so a resume cursor means the same thing everywhere.
 */

import type { Response } from 'express';
import { STREAM_COALESCE_WINDOW_MS, streamProtectionEnabled } from './config.js';
import { type DeltaFrame, MergedDelta, parseDeltaFrame } from './delta-frames.js';

export interface DeltaCoalescer {
  /** Write what is held now; a turn that ends without ending its response calls it. */
  flush(): void;
}

export function coalesceDeltas(res: Response): DeltaCoalescer {
  if (!streamProtectionEnabled()) return { flush: () => undefined };

  const write = res.write.bind(res) as (...args: unknown[]) => boolean;
  const end = res.end.bind(res) as (...args: unknown[]) => Response;
  let held: MergedDelta | undefined;
  /** Open while deltas are arriving closer together than the window. */
  let window: ReturnType<typeof setTimeout> | undefined;

  const flush = (): void => {
    if (held === undefined) return;
    const frame = held.frame();
    held = undefined;
    write(frame);
  };

  const openWindow = (): void => {
    window = setTimeout(() => {
      window = undefined;
      if (held === undefined) return;
      flush();
      openWindow();
    }, STREAM_COALESCE_WINDOW_MS);
    window.unref?.();
  };

  const take = (delta: DeltaFrame): boolean => {
    if (window === undefined) {
      openWindow();
      return write(delta.frame);
    }
    if (held?.append(delta)) return true;
    flush();
    held = new MergedDelta(delta);
    return true;
  };

  res.write = ((chunk: unknown, ...rest: unknown[]): boolean => {
    // A comment (`: keepalive`) is not an event: it has no place in the order to keep.
    if (typeof chunk === 'string' && chunk.startsWith(':')) return write(chunk, ...rest);
    const delta = typeof chunk === 'string' ? parseDeltaFrame(chunk) : null;
    if (delta !== null && rest.length === 0) return take(delta);
    flush();
    return write(chunk, ...rest);
  }) as Response['write'];

  res.end = ((...args: unknown[]): Response => {
    flush();
    clearTimeout(window);
    window = undefined;
    return end(...args);
  }) as Response['end'];

  return { flush };
}
