import { DataProvider, Store } from '@oxy.so/bloom-data';
import { act, create, type ReactTestRenderer } from 'react-test-renderer';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

/**
 * A turn whose connection drops mid-stream, through the hook.
 *
 * The first connection is held open so the test can push frames and then cut it; every reconnect
 * (`GET /v1/chat/turns/:turnId/stream`) is answered from a script. What the person sees is the
 * message the hook builds, and what the turn ends as is its outcome.
 */

const harness = vi.hoisted(() => ({
  controller: null as ReadableStreamDefaultController<Uint8Array> | null,
  /** The reconnects, in order: a response, or an error for a request that never got there. */
  resumes: [] as Array<{ status: number; frames: string[] } | Error>,
  /** Every request the hook made after the first, as the URL it asked for. */
  resumeUrls: [] as string[],
}));

vi.mock('@oxy.so/services/ui/client', async () => ({
  ...(await import('../support/app-assertion-host')).hostWithoutAppAssertion,
  useOxy: () => ({
    user: null,
    oxyServices: {
      createLinkedClient: () => ({
        client: {
          getSessionEpoch: () => 0,
          addTokenChangeListener: () => () => {},
          requestAuthenticatedResponse: async (config: { url: string; signal?: AbortSignal }) => {
            if (config.url.endsWith('/cancel')) return Response.json({ state: 'cancelled' });
            if (config.url.includes('/stream?')) {
              harness.resumeUrls.push(config.url);
              const next = harness.resumes.shift();
              if (next === undefined) throw new Error('no resume scripted');
              if (next instanceof Error) throw next;
              const encoder = new TextEncoder();
              return new Response(
                next.status >= 400
                  ? null
                  : new Blob(next.frames.map((f) => encoder.encode(f))).stream(),
                { status: next.status },
              );
            }
            return {
              ok: true,
              status: 200,
              headers: new Headers(),
              body: new ReadableStream<Uint8Array>({
                start(controller) {
                  harness.controller = controller;
                  // A real fetch's body fails with AbortError when its signal fires; so does this.
                  config.signal?.addEventListener('abort', () => {
                    try {
                      controller.error(Object.assign(new Error('aborted'), { name: 'AbortError' }));
                    } catch {
                      /* already closed */
                    }
                  });
                },
              }),
            };
          },
        },
        dispose: () => {},
      }),
    },
  }),
}));
vi.mock('@oxy.so/bloom/toast', () => ({
  toast: { error: vi.fn(), success: vi.fn(), info: vi.fn() },
}));

import { GemieRuntimeProvider, type GemieRuntimeHost } from '../../src/runtime/config';
import { useConversationStream } from '../../src/runtime/use-conversation-stream';

Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });

const onToolResult = vi.fn();
const host: GemieRuntimeHost = { onToolResult };
let api: ReturnType<typeof useConversationStream>;
let renderer: ReactTestRenderer | null = null;

function Probe() {
  api = useConversationStream({ conversationId: 'c1' });
  return null;
}

async function mount() {
  const client = new Store();
  await act(async () => {
    renderer = create(
      <DataProvider store={client}>
        <GemieRuntimeProvider apiUrl="http://test.invalid" host={host}>
          <Probe />
        </GemieRuntimeProvider>
      </DataProvider>,
    );
  });
}

const encoder = new TextEncoder();
const delta = (seq: number, content: string) =>
  `id: ${seq}\ndata: ${JSON.stringify({ choices: [{ index: 0, delta: { content }, finish_reason: null }] })}\n\n`;
const named = (seq: number, event: string, payload: unknown) =>
  `id: ${seq}\nevent: ${event}\ndata: ${JSON.stringify(payload)}\n\n`;
const DONE = (seq: number) => `id: ${seq}\ndata: [DONE]\n\n`;

async function deliver(...frames: string[]) {
  await act(async () => {
    for (const frame of frames) harness.controller?.enqueue(encoder.encode(frame));
    await new Promise((resolve) => setTimeout(resolve, 80));
  });
}

/** The connection is cut with no terminator, and the reconnect gets its backoff (jitter pinned low). */
async function drop() {
  await act(async () => {
    harness.controller?.close();
    await new Promise((resolve) => setTimeout(resolve, 400));
  });
}

async function begin(): Promise<{ outcome: Promise<string> }> {
  let outcome!: Promise<string>;
  act(() => {
    outcome = api.append({ role: 'user', content: 'hello?' });
  });
  await act(async () => {
    await new Promise((resolve) => setTimeout(resolve, 20));
  });
  return { outcome };
}

/** Wait for the turn to end inside `act`, so what it rendered is committed. */
async function settle(outcome: Promise<string>): Promise<string> {
  let result = '';
  await act(async () => {
    result = await outcome;
  });
  return result;
}

const reply = () => api.messages[api.messages.length - 1];

beforeEach(() => {
  harness.controller = null;
  harness.resumes = [];
  harness.resumeUrls = [];
  vi.spyOn(Math, 'random').mockReturnValue(0);
  onToolResult.mockClear();
});

afterEach(async () => {
  vi.restoreAllMocks();
  if (renderer !== null) {
    await act(async () => renderer?.unmount());
    renderer = null;
  }
});

describe('a dropped stream, through the hook', () => {
  it('carries on from the last frame it applied and ends the turn as completed', async () => {
    await mount();
    const { outcome } = await begin();
    await deliver(delta(1, 'Hel'), delta(2, 'lo '));
    harness.resumes.push({ status: 200, frames: [delta(3, 'wor'), delta(4, 'ld'), DONE(5)] });
    await drop();

    expect(await settle(outcome)).toBe('sent');
    expect(reply()).toMatchObject({
      content: 'Hello world',
      turnOutcome: 'completed',
      isStreaming: false,
    });
    expect(api.failedTurn).toBeNull();
    expect(api.error).toBeNull();

    // It asked for the turn's stream after frame 2, naming the conversation and the reply it was drawing.
    const url = new URL(harness.resumeUrls[0], 'http://test.invalid');
    expect(url.pathname).toMatch(/^\/v1\/chat\/turns\/[0-9a-f-]{36}\/stream$/);
    expect(url.searchParams.get('cursor')).toBe('2');
    expect(url.searchParams.get('conversationId')).toBe('c1');
    expect(url.searchParams.get('assistantMessageId')).toBe(reply().id);
  });

  it('applies a delta once when the reconnect replays one it already had', async () => {
    await mount();
    const { outcome } = await begin();
    await deliver(delta(1, 'a'), delta(2, 'b'));
    harness.resumes.push({ status: 200, frames: [delta(2, 'b'), delta(3, 'c'), DONE(4)] });
    await drop();

    await settle(outcome);
    expect(reply().content).toBe('abc');
  });

  it('replaces the words with a snapshot of the turn and goes on from there', async () => {
    await mount();
    const { outcome } = await begin();
    await deliver(
      delta(1, 'Hel'),
      named(2, 'alia.reasoning', { eventVersion: 1, content: 'hmm ' }),
    );
    harness.resumes.push({
      status: 200,
      frames: [
        named(40, 'alia.snapshot', {
          eventVersion: 1,
          turnId: 't',
          seq: 40,
          content: 'Hello there, how ',
          reasoning: 'hmm so ',
          toolInvocations: [
            {
              toolCallId: 'c1',
              toolName: 'search',
              state: 'result',
              arguments: '{"q":"x"}',
              result: { n: 2 },
            },
          ],
          frames: [],
        }),
        delta(41, 'are you'),
        DONE(42),
      ],
    });
    await drop();

    expect(await settle(outcome)).toBe('sent');
    expect(reply()).toMatchObject({
      content: 'Hello there, how are you',
      thinking: 'hmm so ',
      turnOutcome: 'completed',
    });
    expect(reply().toolInvocations).toEqual([
      { toolCallId: 'c1', toolName: 'search', state: 'result', args: { q: 'x' }, result: { n: 2 } },
    ]);
    expect(onToolResult).toHaveBeenCalledTimes(1);
  });

  it('settles a turn that finished while it was away with the stored reply', async () => {
    await mount();
    const { outcome } = await begin();
    await deliver(delta(1, 'The an'));
    harness.resumes.push({
      status: 200,
      frames: [
        `event: alia.snapshot\ndata: ${JSON.stringify({ eventVersion: 1, turnId: 't', content: 'The answer.', toolInvocations: [], frames: [] })}\n\n`,
        'data: [DONE]\n\n',
      ],
    });
    await drop();

    expect(await settle(outcome)).toBe('sent');
    expect(reply()).toMatchObject({ content: 'The answer.', turnOutcome: 'completed' });
  });

  it('reads a Stop that landed while it was away as the person stopping', async () => {
    await mount();
    const { outcome } = await begin();
    await deliver(delta(1, 'Half'));
    harness.resumes.push({
      status: 200,
      frames: [
        `data: ${JSON.stringify({ error: { code: 'turn_cancelled', message: 'Generation stopped', type: 'cancelled' } })}\n\n`,
        'data: [DONE]\n\n',
      ],
    });
    await drop();

    expect(await settle(outcome)).toBe('aborted');
    expect(reply()).toMatchObject({ content: 'Half', turnOutcome: 'cancelled' });
  });

  it('keeps retrying through a refused reconnect, then completes', async () => {
    await mount();
    const { outcome } = await begin();
    await deliver(delta(1, 'a'));
    harness.resumes.push(
      new TypeError('offline'),
      { status: 503, frames: [] },
      { status: 200, frames: [delta(2, 'b'), DONE(3)] },
    );
    await act(async () => {
      harness.controller?.close();
      await new Promise((resolve) => setTimeout(resolve, 1_200));
    });

    expect(await settle(outcome)).toBe('sent');
    expect(reply().content).toBe('ab');
    expect(harness.resumeUrls).toHaveLength(3);
  });
});

describe('a stream that cannot be resumed', () => {
  it('fails the turn only once the resume is refused, keeping what arrived and a retry', async () => {
    await mount();
    const { outcome } = await begin();
    await deliver(delta(1, 'Half an answ'));
    harness.resumes.push({ status: 404, frames: [] });
    await drop();

    expect(await settle(outcome)).toBe('sent');
    expect(reply()).toMatchObject({ content: 'Half an answ', turnOutcome: 'failed' });
    expect(api.failedTurn).toMatchObject({ partial: true, retryable: true });
    expect(api.composerPhase).toBe('error');
    expect(harness.resumeUrls).toHaveLength(1);
  });

  it('does not count a resumed turn that delivered nothing usable as an answer', async () => {
    await mount();
    const { outcome } = await begin();
    await deliver(named(1, 'alia.reasoning', { eventVersion: 1, content: 'thinking' }));
    harness.resumes.push({ status: 404, frames: [] });
    await drop();

    expect(await settle(outcome)).toBe('errored');
    expect(api.failedTurn).toMatchObject({ partial: false, retryable: true });
  });

  it('is never resumed once the person has stopped it', async () => {
    await mount();
    const { outcome } = await begin();
    await deliver(delta(1, 'Half'));
    await act(async () => {
      await api.stop();
      await new Promise((resolve) => setTimeout(resolve, 80));
    });

    expect(await settle(outcome)).toBe('aborted');
    expect(harness.resumeUrls).toEqual([]);
  });
});
