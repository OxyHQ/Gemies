import { describe, expect, it, vi } from 'vitest';

import {
  createResumableFrameSource,
  resumeDelayMs,
  TURN_RESET_EVENT,
} from '../../src/runtime/resumable-stream';
import type { SseFrame } from '../../src/runtime/sse-frame-reader';

/**
 * The seam across a dropped connection: what the reader above it is promised however the stream is
 * cut, replayed, or cannot be picked up.
 */

const encoder = new TextEncoder();
const word = (seq: number | null, content: string) =>
  `${seq === null ? '' : `id: ${seq}\n`}data: ${JSON.stringify({ choices: [{ index: 0, delta: { content }, finish_reason: null }] })}\n\n`;
const named = (seq: number | null, event: string, payload: unknown) =>
  `${seq === null ? '' : `id: ${seq}\n`}event: ${event}\ndata: ${JSON.stringify(payload)}\n\n`;
const DONE = (seq: number | null) => `${seq === null ? '' : `id: ${seq}\n`}data: [DONE]\n\n`;

/** A response whose body delivers `chunks`, then ends, or fails when `fail` is set. */
function responseOf(chunks: string[], options: { fail?: Error; status?: number } = {}): Response {
  const pending = [...chunks];
  // One chunk per pull, so a failure arrives AFTER the chunks before it were read, as on a real link.
  const body = new ReadableStream<Uint8Array>({
    pull(controller) {
      const chunk = pending.shift();
      if (chunk !== undefined) controller.enqueue(encoder.encode(chunk));
      else if (options.fail) controller.error(options.fail);
      else controller.close();
    },
  });
  return new Response(options.status && options.status >= 400 ? null : body, {
    status: options.status ?? 200,
  });
}

/** Everything the source hands up, until the stream is over or it throws. */
async function readAll(source: ReturnType<typeof createResumableFrameSource>) {
  const frames: SseFrame[] = [];
  while (true) {
    const next = await source.read();
    if (next.done) return frames;
    frames.push(...next.frames);
  }
}

const noSleep = async () => undefined;
const contents = (frames: SseFrame[]) =>
  frames.flatMap((frame) => {
    try {
      const content = JSON.parse(frame.data)?.choices?.[0]?.delta?.content;
      return typeof content === 'string' ? [content] : [];
    } catch {
      return [];
    }
  });

function source(
  first: Response,
  reconnects: Array<Response | Error>,
  extra: Partial<Parameters<typeof createResumableFrameSource>[0]> = {},
) {
  const cursors: number[] = [];
  const queue = [...reconnects];
  const created = createResumableFrameSource({
    response: first,
    signal: new AbortController().signal,
    sleep: noSleep,
    random: () => 0.5,
    reconnect: async (cursor) => {
      cursors.push(cursor);
      const next = queue.shift();
      if (next === undefined) throw new Error('no more reconnects scripted');
      if (next instanceof Error) throw next;
      return next;
    },
    ...extra,
  });
  return { source: created, cursors };
}

describe('a stream that ends as it should', () => {
  it('passes every frame through and never reconnects', async () => {
    const { source: s, cursors } = source(responseOf([word(1, 'Hel'), word(2, 'lo'), DONE(3)]), []);
    const frames = await readAll(s);
    expect(contents(frames)).toEqual(['Hel', 'lo']);
    expect(frames.at(-1)?.data).toBe('[DONE]');
    expect(cursors).toEqual([]);
  });

  it('reads a server that numbers nothing exactly as before: all of it, no dedupe', async () => {
    const { source: s } = source(responseOf([word(null, 'a'), word(null, 'a'), DONE(null)]), []);
    expect(contents(await readAll(s))).toEqual(['a', 'a']);
  });
});

describe('a dropped connection', () => {
  it('reconnects after the last frame it passed on and carries on, once each', async () => {
    const { source: s, cursors } = source(responseOf([word(1, 'Hel'), word(2, 'lo ')]), [
      responseOf([word(3, 'wor'), word(4, 'ld'), DONE(5)]),
    ]);
    expect(contents(await readAll(s))).toEqual(['Hel', 'lo ', 'wor', 'ld']);
    expect(cursors).toEqual([2]);
  });

  it('drops frames the new connection replays that the reader already has', async () => {
    const { source: s } = source(responseOf([word(1, 'a'), word(2, 'b'), word(3, 'c')]), [
      // A server replaying from further back than the cursor, as at-least-once delivery may.
      responseOf([word(2, 'b'), word(3, 'c'), word(4, 'd'), DONE(5)]),
    ]);
    expect(contents(await readAll(s))).toEqual(['a', 'b', 'c', 'd']);
  });

  it('drops a frame repeated on one connection', async () => {
    const { source: s } = source(
      responseOf([word(1, 'a'), word(1, 'a'), word(2, 'b'), DONE(3)]),
      [],
    );
    expect(contents(await readAll(s))).toEqual(['a', 'b']);
  });

  it('resumes from the start when the connection dropped before any frame', async () => {
    const { source: s, cursors } = source(responseOf([': keep-alive\n\n']), [
      responseOf([word(1, 'a'), DONE(2)]),
    ]);
    expect(contents(await readAll(s))).toEqual(['a']);
    expect(cursors).toEqual([0]);
  });

  it('resumes when the read itself fails (a network error), not only when the stream ends', async () => {
    const { source: s, cursors } = source(
      responseOf([word(1, 'a')], { fail: new TypeError('network error') }),
      [responseOf([word(2, 'b'), DONE(3)])],
    );
    expect(contents(await readAll(s))).toEqual(['a', 'b']);
    expect(cursors).toEqual([1]);
  });

  it('resumes across several drops, each from where the last left off', async () => {
    const { source: s, cursors } = source(responseOf([word(1, 'a')]), [
      responseOf([word(2, 'b')]),
      responseOf([word(3, 'c'), DONE(4)]),
    ]);
    expect(contents(await readAll(s))).toEqual(['a', 'b', 'c']);
    expect(cursors).toEqual([1, 2]);
  });

  it('a frame split across two reads, and across a reconnect, is read whole', async () => {
    const { source: s } = source(responseOf([word(1, 'a'), 'id: 2\ndata: {"choices":[{"del']), [
      responseOf([word(2, 'whole'), DONE(3)]),
    ]);
    expect(contents(await readAll(s))).toEqual(['a', 'whole']);
  });

  it('keeps retrying a refused reconnect with backoff, then succeeds', async () => {
    const sleeps: number[] = [];
    const { source: s, cursors } = source(
      responseOf([word(1, 'a')]),
      [
        new TypeError('offline'),
        responseOf([], { status: 503 }),
        responseOf([word(2, 'b'), DONE(3)]),
      ],
      { sleep: async (ms) => void sleeps.push(ms) },
    );
    expect(contents(await readAll(s))).toEqual(['a', 'b']);
    expect(cursors).toEqual([1, 1, 1]);
    // Exponential, and never the same wait twice.
    expect(sleeps).toEqual([
      resumeDelayMs(0, () => 0.5),
      resumeDelayMs(1, () => 0.5),
      resumeDelayMs(2, () => 0.5),
    ]);
    expect(sleeps[1]).toBeGreaterThan(sleeps[0]);
    expect(sleeps[2]).toBeGreaterThan(sleeps[1]);
  });

  it('retries a 429 too', async () => {
    const { source: s } = source(responseOf([word(1, 'a')]), [
      responseOf([], { status: 429 }),
      responseOf([word(2, 'b'), DONE(3)]),
    ]);
    expect(contents(await readAll(s))).toEqual(['a', 'b']);
  });
});

describe('a turn that cannot be resumed', () => {
  it.each([404, 403, 401, 409, 400])(
    'ends the stream at once on %i, with the frames it had',
    async (status) => {
      const { source: s, cursors } = source(responseOf([word(1, 'a')]), [
        responseOf([], { status }),
      ]);
      const frames = await readAll(s);
      expect(contents(frames)).toEqual(['a']);
      expect(frames.some((frame) => frame.data === '[DONE]')).toBe(false);
      expect(cursors).toEqual([1]);
    },
  );

  it('gives up after every attempt is spent, and says the stream ended without its terminator', async () => {
    const { source: s, cursors } = source(
      responseOf([word(1, 'a')]),
      Array.from({ length: 3 }, () => responseOf([], { status: 503 })),
      { maxAttempts: 3 },
    );
    const frames = await readAll(s);
    expect(contents(frames)).toEqual(['a']);
    expect(cursors).toHaveLength(3);
  });

  it('throws the original failure when the last connection died of an error and nothing resumed', async () => {
    const { source: s } = source(
      responseOf([word(1, 'a')], { fail: new TypeError('network error') }),
      [new TypeError('offline'), new TypeError('offline')],
      { maxAttempts: 2 },
    );
    await expect(readAll(s)).rejects.toThrow('network error');
  });

  it('counts a connection that opens and drops with nothing against the same budget', async () => {
    const { source: s, cursors } = source(
      responseOf([word(1, 'a')]),
      Array.from({ length: 10 }, () => responseOf([': keep-alive\n\n'])),
      { maxAttempts: 4 },
    );
    expect(contents(await readAll(s))).toEqual(['a']);
    expect(cursors).toHaveLength(4);
  });

  it('gives the budget back once a connection delivers frames', async () => {
    const { source: s } = source(
      responseOf([word(1, 'a')]),
      [
        responseOf([': hi\n\n']),
        responseOf([word(2, 'b')]),
        responseOf([': hi\n\n']),
        responseOf([word(3, 'c'), DONE(4)]),
      ],
      { maxAttempts: 3 },
    );
    expect(contents(await readAll(s))).toEqual(['a', 'b', 'c']);
  });
});

describe('a Stop or a detach', () => {
  it("is never resumed: the turn's own abort passes straight through", async () => {
    const controller = new AbortController();
    const reconnect = vi.fn();
    const body = new ReadableStream<Uint8Array>({
      start(stream) {
        stream.enqueue(encoder.encode(word(1, 'a')));
        controller.signal.addEventListener('abort', () =>
          stream.error(Object.assign(new Error('aborted'), { name: 'AbortError' })),
        );
      },
    });
    const s = createResumableFrameSource({
      response: new Response(body),
      signal: controller.signal,
      reconnect,
      sleep: noSleep,
    });
    expect((await s.read()).done).toBe(false);
    const pending = s.read();
    controller.abort();
    await expect(pending).rejects.toThrow('aborted');
    expect(reconnect).not.toHaveBeenCalled();
  });

  it('stops waiting to reconnect when the turn is aborted during the backoff', async () => {
    const controller = new AbortController();
    const reconnect = vi.fn();
    const s = createResumableFrameSource({
      response: responseOf([word(1, 'a')]),
      signal: controller.signal,
      reconnect,
      baseDelayMs: 60_000,
      maxDelayMs: 60_000,
    });
    await s.read();
    const pending = s.read();
    await new Promise((resolve) => setTimeout(resolve, 5));
    controller.abort(new Error('stopped'));
    await expect(pending).rejects.toThrow('stopped');
    expect(reconnect).not.toHaveBeenCalled();
  });

  it("passes the turn's signal to the reconnect, so a Stop cancels it in flight", async () => {
    const controller = new AbortController();
    let received: AbortSignal | undefined;
    const s = createResumableFrameSource({
      response: responseOf([word(1, 'a')]),
      signal: controller.signal,
      reconnect: async (_cursor, signal) => {
        received = signal;
        return responseOf([DONE(2)]);
      },
      sleep: noSleep,
    });
    await readAll(s);
    controller.abort();
    expect(received?.aborted).toBe(true);
  });
});

describe('on a runtime with a thinner AbortSignal', () => {
  it('reads and resumes without AbortSignal.any, which not every React Native has', async () => {
    const any = vi.spyOn(AbortSignal, 'any').mockImplementation(() => {
      throw new TypeError('AbortSignal.any is not a function');
    });
    const { source: s } = source(responseOf([word(1, 'a')]), [responseOf([word(2, 'b'), DONE(3)])]);
    expect(contents(await readAll(s))).toEqual(['a', 'b']);
    expect(any).not.toHaveBeenCalled();
    any.mockRestore();
  });

  it('reads an abort that carries no reason as an AbortError, so a Stop stays a Stop', async () => {
    const signal = Object.assign(new EventTarget(), { aborted: false, reason: undefined });
    const s = createResumableFrameSource({
      response: responseOf([word(1, 'a')]),
      signal: signal as unknown as AbortSignal,
      reconnect: vi.fn(),
      baseDelayMs: 60_000,
      maxDelayMs: 60_000,
    });
    await s.read();
    const pending = s.read();
    await new Promise((resolve) => setTimeout(resolve, 5));
    signal.aborted = true;
    signal.dispatchEvent(new Event('abort'));
    await expect(pending).rejects.toMatchObject({ name: 'AbortError' });
  });
});

describe('a snapshot', () => {
  const snapshotFrame = (seq: number | null, snapshot: Record<string, unknown>) =>
    named(seq, 'alia.snapshot', {
      eventVersion: 1,
      turnId: 't',
      content: '',
      toolInvocations: [],
      frames: [],
      ...snapshot,
    });

  /** What the reader applies of a stream's frames: its message, built the way the hook builds it. */
  function apply(frames: SseFrame[]) {
    const message = {
      content: '',
      reasoning: '',
      tools: new Map<string, { state: string; result?: unknown }>(),
      other: [] as string[],
    };
    for (const frame of frames) {
      if (frame.event === TURN_RESET_EVENT) {
        message.content = '';
        if (JSON.parse(frame.data).reasoning) message.reasoning = '';
      } else if (frame.event === 'alia.reasoning')
        message.reasoning += JSON.parse(frame.data).content;
      else if (frame.event === 'alia.tool_result') {
        const { tool_call_id, output } = JSON.parse(frame.data);
        message.tools.set(tool_call_id, { state: 'result', result: output });
      } else if (frame.event !== '') message.other.push(frame.event);
      else if (frame.data !== '[DONE]') {
        const delta = JSON.parse(frame.data).choices?.[0]?.delta;
        if (delta?.content) message.content += delta.content;
        for (const call of delta?.tool_calls ?? []) {
          if (!message.tools.has(call.id)) message.tools.set(call.id, { state: 'call' });
        }
      }
    }
    return { ...message, tools: Object.fromEntries(message.tools) };
  }

  it('replaces the words, then carries on with the frames after it', async () => {
    const { source: s } = source(responseOf([word(1, 'Hel'), word(2, 'lo')]), [
      responseOf([
        snapshotFrame(9, { seq: 9, content: 'Hello wide wor', reasoning: '' }),
        word(10, 'ld'),
        DONE(11),
      ]),
    ]);
    const message = apply(await readAll(s));
    expect(message.content).toBe('Hello wide world');
  });

  it('is idempotent: the same snapshot twice leaves the same message', async () => {
    const snapshot = snapshotFrame(9, {
      seq: 9,
      content: 'Hello wide wor',
      reasoning: 'hmm',
      toolInvocations: [
        {
          toolCallId: 'c1',
          toolName: 'search',
          state: 'result',
          arguments: '{}',
          result: { n: 1 },
        },
      ],
    });
    const once = apply(
      await readAll(
        source(responseOf([word(1, 'Hel')]), [responseOf([snapshot, DONE(10)])]).source,
      ),
    );
    // The second connection of a flapping link is handed the same snapshot again.
    const twice = apply(
      await readAll(
        source(responseOf([word(1, 'Hel')]), [
          responseOf([snapshot]),
          responseOf([snapshot, DONE(10)]),
        ]).source,
      ),
    );
    expect(twice).toEqual(once);
    expect(once.content).toBe('Hello wide wor');
  });

  it('leaves the reasoning alone when the snapshot carries none (a stored reply)', async () => {
    const { source: s } = source(
      responseOf([named(1, 'alia.reasoning', { eventVersion: 1, content: 'thinking' })]),
      [responseOf([snapshotFrame(null, { content: 'Final' }), DONE(null)])],
    );
    const message = apply(await readAll(s));
    expect(message.reasoning).toBe('thinking');
    expect(message.content).toBe('Final');
  });

  it('sends the reader only the tool calls and results it lacks', async () => {
    const call = (id: string) =>
      `id: 1\ndata: ${JSON.stringify({ choices: [{ delta: { tool_calls: [{ id, function: { name: 'search', arguments: '{}' } }] } }] })}\n\n`;
    const { source: s } = source(
      responseOf([
        call('c1'),
        named(2, 'alia.tool_result', {
          eventVersion: 1,
          tool_call_id: 'c1',
          name: 'search',
          output: 'one',
        }),
      ]),
      [
        responseOf([
          snapshotFrame(9, {
            seq: 9,
            toolInvocations: [
              {
                toolCallId: 'c1',
                toolName: 'search',
                state: 'result',
                arguments: '{}',
                result: 'one',
              },
              {
                toolCallId: 'c2',
                toolName: 'read',
                state: 'result',
                arguments: '{}',
                result: 'two',
              },
            ],
          }),
          DONE(10),
        ]),
      ],
    );
    const frames = await readAll(s);
    const results = frames
      .filter((frame) => frame.event === 'alia.tool_result')
      .map((f) => JSON.parse(f.data).tool_call_id);
    // c1's result came on the first connection; only c2's is new.
    expect(results).toEqual(['c1', 'c2']);
    expect(
      frames.filter((frame) => frame.data.includes('"c1"') && frame.event === ''),
    ).toHaveLength(1);
  });

  it("applies only the snapshot's other frames the reader has not seen", async () => {
    const { source: s } = source(
      responseOf([named(1, 'alia.title', { eventVersion: 1, title: 'T' })]),
      [
        responseOf([
          snapshotFrame(9, {
            seq: 9,
            frames: [
              { seq: 1, event: 'alia.title', data: '{"eventVersion":1,"title":"T"}' },
              { seq: 5, event: 'alia.context', data: '{"eventVersion":1}' },
            ],
          }),
          DONE(10),
        ]),
      ],
    );
    const frames = await readAll(s);
    expect(frames.filter((frame) => frame.event === 'alia.title')).toHaveLength(1);
    expect(frames.filter((frame) => frame.event === 'alia.context')).toHaveLength(1);
  });

  it('ignores a snapshot the reader is already past (a finished turn it has all of)', async () => {
    const { source: s } = source(responseOf([word(1, 'a'), word(2, 'b')]), [
      responseOf([snapshotFrame(2, { seq: 2, content: 'ab' }), 'data: [DONE]\n\n']),
    ]);
    const frames = await readAll(s);
    expect(frames.some((frame) => frame.event === TURN_RESET_EVENT)).toBe(false);
    expect(contents(frames)).toEqual(['a', 'b']);
  });

  it('moves the cursor to the snapshot, so a later reconnect resumes after it', async () => {
    const { source: s, cursors } = source(responseOf([word(1, 'a')]), [
      responseOf([snapshotFrame(9, { seq: 9, content: 'abcdefghi' })]),
      responseOf([word(10, 'j'), DONE(11)]),
    ]);
    await readAll(s);
    expect(cursors).toEqual([1, 9]);
  });

  it('drops a malformed snapshot rather than half-applying it', async () => {
    const { source: s } = source(responseOf([word(1, 'a')]), [
      responseOf([
        named(2, 'alia.snapshot', { eventVersion: 1, content: 5 }),
        word(3, 'c'),
        DONE(4),
      ]),
    ]);
    expect(contents(await readAll(s))).toEqual(['a', 'c']);
  });
});

describe('resumeDelayMs', () => {
  it('doubles up to the cap, with jitter between half the step and the whole of it', () => {
    expect([0, 1, 2, 3, 4, 5, 6].map((attempt) => resumeDelayMs(attempt, () => 1))).toEqual([
      500, 1_000, 2_000, 4_000, 8_000, 8_000, 8_000,
    ]);
    expect([0, 1, 2, 3, 4, 5, 6].map((attempt) => resumeDelayMs(attempt, () => 0))).toEqual([
      250, 500, 1_000, 2_000, 4_000, 4_000, 4_000,
    ]);
  });

  it('is jittered: clients cut together do not reconnect together', () => {
    const delays = new Set(Array.from({ length: 50 }, () => resumeDelayMs(3)));
    expect(delays.size).toBeGreaterThan(10);
    for (const delay of delays) {
      expect(delay).toBeGreaterThanOrEqual(2_000);
      expect(delay).toBeLessThanOrEqual(4_000);
    }
  });
});
