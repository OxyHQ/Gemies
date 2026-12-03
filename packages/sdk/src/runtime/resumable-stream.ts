/**
 * The frames of a chat turn's stream, kept whole across a dropped connection.
 *
 * A mobile network switch, a sleeping tab or a proxy that closed an idle socket cuts the stream
 * while the turn runs on in the server. The turn is not lost: the server numbers every frame it
 * writes (the SSE `id:`) and keeps the newest ones (`docs/chat-runtime.mdx`, "Resuming a stream").
 * This module is the client's half. It reads the stream's frames, remembers the number of the last
 * one it passed on, and when the connection ends WITHOUT the terminator, or fails mid-read, opens
 * `GET /v1/chat/turns/:turnId/stream` from that number, with exponential backoff and jitter, and
 * carries on. The reader above it never sees the seam:
 *
 *  - A frame it already has (a replay that overlaps, the same frame on two connections) is dropped
 *    by its number, so a delta is applied once.
 *  - A `alia.snapshot` (the cursor was older than the server's buffer, or the turn finished while
 *    the client was away) is turned into the frames the reader already understands: a reset of the
 *    words and the reasoning, then the words, the reasoning, each tool call and result the reader
 *    does not have yet, and the turn's other frames newer than its cursor. Applying one twice
 *    leaves the same message.
 *  - A turn that cannot be resumed (another person's, one the server no longer knows, a server
 *    that does not number its frames) is a stream that ended early, exactly as before: the reader
 *    decides what that means. A turn is only given up on once every attempt is spent.
 *
 * A server that does not number frames is read as before: nothing to dedupe, and a drop is the
 * same failure it always was after one refused reconnect.
 */

import { createSseFrameReader, type SseFrame } from './sse-frame-reader';
import { parseTurnSnapshot, TURN_SNAPSHOT_EVENT, type TurnSnapshot } from './stream-events';

/** The frame that tells the reader to empty the reply's words (and reasoning) before a snapshot's. */
export const TURN_RESET_EVENT = 'alia.turn_reset';

const DEFAULT_MAX_ATTEMPTS = 6;
const DEFAULT_BASE_DELAY_MS = 500;
const DEFAULT_MAX_DELAY_MS = 8_000;

/** A status that will not change by asking again: the turn is not this person's, or is gone. */
const isFinalStatus = (status: number): boolean =>
  status >= 400 && status < 500 && status !== 408 && status !== 429;

/**
 * Exponential backoff with equal jitter: half the step is kept, half is random, so reconnecting
 * clients that were cut together do not return together.
 */
export function resumeDelayMs(
  attempt: number,
  random: () => number = Math.random,
  baseMs: number = DEFAULT_BASE_DELAY_MS,
  maxMs: number = DEFAULT_MAX_DELAY_MS,
): number {
  const step = Math.min(maxMs, baseMs * 2 ** attempt);
  return Math.round(step / 2 + (random() * step) / 2);
}

/** What an aborted wait rejects with: the signal's reason, or an `AbortError` where it carries none. */
const abortReason = (signal: AbortSignal): unknown =>
  signal.reason ?? Object.assign(new Error('The stream was aborted'), { name: 'AbortError' });

function sleepUnlessAborted(ms: number, signal: AbortSignal): Promise<void> {
  return new Promise((resolve, reject) => {
    if (signal.aborted) return reject(abortReason(signal));
    const timer = setTimeout(() => {
      signal.removeEventListener('abort', onAbort);
      resolve();
    }, ms);
    const onAbort = () => {
      clearTimeout(timer);
      reject(abortReason(signal));
    };
    signal.addEventListener('abort', onAbort, { once: true });
  });
}

export interface ResumableFrameSourceOptions {
  /**
   * The turn's first response, already known to be `ok` with a body; or null when the server said it
   * already has this turn (ADR 0049) and there is no first stream: reading starts by resuming it
   * from its first frame.
   */
  response: Response | null;
  /** Open the turn's stream again, after the frame numbered `cursor`. */
  reconnect(cursor: number, signal: AbortSignal): Promise<Response>;
  /** The turn's own signal: a Stop or a detach ends the stream, never a resume. */
  signal: AbortSignal;
  maxAttempts?: number;
  baseDelayMs?: number;
  maxDelayMs?: number;
  random?: () => number;
  sleep?: (ms: number, signal: AbortSignal) => Promise<void>;
}

export type FrameRead = { done: true } | { done: false; frames: SseFrame[] };

export interface ResumableFrameSource {
  /** The frames of the next chunk, deduped and snapshots expanded; `done` once the turn's stream is over. */
  read(): Promise<FrameRead>;
  /** Stop reading: the reader above has what it needed (an error frame, a refusal). */
  cancel(): void;
}

const text = (data: unknown): SseFrame => ({ event: '', data: JSON.stringify(data) });

/** The frames a snapshot stands for, given what the reader already has. */
function expandSnapshot(
  snapshot: TurnSnapshot,
  cursor: number,
  seen: { calls: Set<string>; results: Set<string> },
): SseFrame[] {
  const frames: SseFrame[] = [
    {
      event: TURN_RESET_EVENT,
      data: JSON.stringify({ eventVersion: 1, reasoning: snapshot.reasoning !== undefined }),
    },
  ];
  if (snapshot.content !== '') {
    frames.push(
      text({ choices: [{ index: 0, delta: { content: snapshot.content }, finish_reason: null }] }),
    );
  }
  if (snapshot.reasoning) {
    frames.push({
      event: 'alia.reasoning',
      data: JSON.stringify({ eventVersion: 1, content: snapshot.reasoning }),
    });
  }
  snapshot.toolInvocations.forEach((call, index) => {
    if (!seen.calls.has(call.toolCallId)) {
      seen.calls.add(call.toolCallId);
      frames.push(
        text({
          choices: [
            {
              index: 0,
              delta: {
                tool_calls: [
                  {
                    index,
                    id: call.toolCallId,
                    type: 'function',
                    function: { name: call.toolName, arguments: call.arguments },
                  },
                ],
              },
              finish_reason: null,
            },
          ],
        }),
      );
    }
    if (call.state === 'result' && !seen.results.has(call.toolCallId)) {
      seen.results.add(call.toolCallId);
      frames.push({
        event: 'alia.tool_result',
        data: JSON.stringify({
          eventVersion: 1,
          tool_call_id: call.toolCallId,
          name: call.toolName,
          output: call.result,
        }),
      });
    }
  });
  for (const frame of snapshot.frames) {
    if (frame.seq > cursor) frames.push({ event: frame.event, data: frame.data });
  }
  return frames;
}

export function createResumableFrameSource(
  options: ResumableFrameSourceOptions,
): ResumableFrameSource {
  const maxAttempts = options.maxAttempts ?? DEFAULT_MAX_ATTEMPTS;
  const random = options.random ?? Math.random;
  const sleep = options.sleep ?? sleepUnlessAborted;
  // Ends with the turn's own signal or with `cancel()`. Linked by hand: this runs on every turn,
  // and `AbortSignal.any` is not in every React Native this package supports.
  const lifetime = new AbortController();
  const followTurn = () => lifetime.abort(options.signal.reason);
  if (options.signal.aborted) followTurn();
  else options.signal.addEventListener('abort', followTurn, { once: true });
  const { signal } = lifetime;

  let reader = options.response?.body?.getReader();
  let decoder = new TextDecoder();
  let frames = createSseFrameReader();
  /** The number of the newest frame passed on. */
  let cursor = 0;
  let sawTerminal = false;
  /**
   * Reconnects spent since the stream last delivered a frame. A connection that opens and drops
   * again without one counts against the same budget, so a flapping link ends instead of looping.
   */
  let attempts = 0;
  const seen = { calls: new Set<string>(), results: new Set<string>() };

  /** Remember which tool calls and results the reader has, so a snapshot sends only what it lacks. */
  const observe = (frame: SseFrame): void => {
    if (frame.event === 'alia.tool_result') {
      try {
        const id = (JSON.parse(frame.data) as { tool_call_id?: unknown }).tool_call_id;
        if (typeof id === 'string') {
          seen.calls.add(id);
          seen.results.add(id);
        }
      } catch {
        // Not a frame the reader will apply either.
      }
    } else if (frame.event === '' && frame.data.includes('"tool_calls"')) {
      try {
        const parsed = JSON.parse(frame.data) as {
          choices?: Array<{ delta?: { tool_calls?: Array<{ id?: unknown }> } }>;
        };
        for (const call of parsed.choices?.[0]?.delta?.tool_calls ?? []) {
          if (typeof call.id === 'string') seen.calls.add(call.id);
        }
      } catch {
        // Likewise.
      }
    }
  };

  /** Dedupe by number, expand snapshots, and note the terminator. */
  const accept = (incoming: SseFrame[]): SseFrame[] => {
    const out: SseFrame[] = [];
    for (const frame of incoming) {
      if (frame.id !== undefined) {
        if (frame.id <= cursor) continue;
        const before = cursor;
        cursor = frame.id;
        if (frame.event === TURN_SNAPSHOT_EVENT) {
          const snapshot = parseSnapshot(frame.data);
          if (snapshot) out.push(...expandSnapshot(snapshot, before, seen));
          continue;
        }
      } else if (frame.event === TURN_SNAPSHOT_EVENT) {
        // A stored reply with no number (the buffer is gone): applies whatever the cursor.
        const snapshot = parseSnapshot(frame.data);
        if (snapshot) out.push(...expandSnapshot(snapshot, cursor, seen));
        continue;
      }
      if (frame.data === '[DONE]') sawTerminal = true;
      observe(frame);
      out.push(frame);
    }
    return out;
  };

  const parseSnapshot = (data: string): TurnSnapshot | null => {
    try {
      return parseTurnSnapshot(JSON.parse(data));
    } catch {
      return null;
    }
  };

  /** Open the stream again; true once a connection is open, false when resuming is given up. */
  const resume = async (): Promise<boolean> => {
    while (attempts < maxAttempts) {
      await sleep(resumeDelayMs(attempts, random, options.baseDelayMs, options.maxDelayMs), signal);
      attempts++;
      try {
        const response = await options.reconnect(cursor, signal);
        if (response.ok && response.body) {
          reader = response.body.getReader();
          decoder = new TextDecoder();
          frames = createSseFrameReader();
          return true;
        }
        await response.body?.cancel().catch(() => undefined);
        if (isFinalStatus(response.status)) return false;
      } catch (error) {
        if (signal.aborted) throw error;
      }
    }
    return false;
  };

  return {
    async read(): Promise<FrameRead> {
      let failure: unknown;
      while (true) {
        failure = undefined;
        try {
          if (reader) {
            const { done, value } = await reader.read();
            if (!done) {
              const accepted = accept(frames.push(decoder.decode(value, { stream: true })));
              if (accepted.length > 0) {
                attempts = 0;
                return { done: false, frames: accepted };
              }
              continue;
            }
            if (sawTerminal) return { done: true };
          } else if (options.response !== null) {
            return { done: true };
          }
        } catch (error) {
          if (signal.aborted) throw error;
          failure = error;
        }
        // The connection ended without the terminator, or broke: the turn may still be running.
        if (await resume()) continue;
        if (failure !== undefined) throw failure;
        return { done: true };
      }
    },
    cancel() {
      lifetime.abort();
      reader?.cancel().catch(() => undefined);
    },
  };
}
