import type { Request } from 'express';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

/**
 * `GET /v1/chat/turns/:turnId/stream`. The owner is a real `TurnEventLog` writing to the same
 * in-memory store the handler reads, so what is replayed is what a turn really wrote.
 */

const TURN = '6f1c2d3e-4b5a-4c6d-8e7f-001122334455';
const MINE = { authorityKey: 'person-a', conversationId: 'conv-1' };

const world = vi.hoisted(() => ({
  state: 'running' as string,
  describeError: undefined as Error | undefined,
  identity: { authorityKey: 'person-a', conversationId: 'conv-1' },
  limiterAllowed: true,
  row: undefined as unknown,
  lookups: [] as unknown[][],
  store: undefined as unknown,
}));

vi.mock('../../../../db', () => ({ getDb: () => ({}) }));
vi.mock('../../../../db/chat/messageRepository.js', () => ({
  findClientMessageRow: vi.fn(async (...args: unknown[]) => {
    world.lookups.push(args.slice(1));
    return world.row;
  }),
}));
vi.mock('../../../sliding-window-limiter.js', () => ({
  checkWindowLimit: vi.fn(async () => ({ allowed: world.limiterAllowed, resetInSeconds: 30 })),
}));
vi.mock('../../../logger.js', () => {
  const channel = () => ({ error: vi.fn(), info: vi.fn(), warn: vi.fn(), debug: vi.fn() });
  return { log: new Proxy({}, { get: channel }) };
});
vi.mock('../store.js', async () => {
  const actual = await vi.importActual<typeof import('../store.js')>('../store.js');
  return { ...actual, getTurnReplayStore: () => world.store };
});
vi.mock('../../turn-control.js', async () => {
  const actual =
    await vi.importActual<typeof import('../../turn-control.js')>('../../turn-control.js');
  return {
    ...actual,
    turnIdentity: async (_req: unknown, id: string) => {
      if (id.length !== 36) throw new TypeError('turnId must be a UUID v4');
      return { id, ...world.identity };
    },
    chatTurnControl: () => ({
      repository: {
        describe: async () => {
          if (world.describeError) throw world.describeError;
          return world.state;
        },
      },
    }),
  };
});

import type { LiveEvent } from '../store.js';

const { resumeChatTurn, resumeCursor } = await import('../resume.js');
const { createInMemoryTurnReplayStore } = await import('../store.js');
const { TurnEventLog } = await import('../log.js');
const { TurnControlError } = await import('../../turn-control.js');
const { DONE, idOf, responseDouble, textFrame, titleFrame, toolCallFrame, toolResultFrame } =
  await import('./helpers.js');

function request(
  over: {
    cursor?: string;
    lastEventId?: string;
    query?: Record<string, string>;
    user?: { id: string } | null;
  } = {},
) {
  const query: Record<string, string> = {
    conversationId: 'conv-1',
    assistantMessageId: 'reply-1',
    ...over.query,
  };
  if (over.cursor !== undefined) query.cursor = over.cursor;
  return {
    params: { turnId: TURN },
    query,
    user: over.user === null ? undefined : (over.user ?? { id: 'user-1' }),
    get: (name: string) => (name.toLowerCase() === 'last-event-id' ? over.lastEventId : undefined),
  } as unknown as Request;
}

/** An owner running the turn: frames written to its response are recorded and published. */
function owner(options?: ConstructorParameters<typeof TurnEventLog>[3]) {
  const { res } = responseDouble();
  const log = new TurnEventLog(world.store as never, TURN, 'person-a', options);
  log.attach(res);
  return { res, log };
}

const flush = () => new Promise((resolve) => setTimeout(resolve, 0));

async function resume(req: Request) {
  const client = responseDouble();
  await resumeChatTurn(req, client.res);
  await flush();
  return client;
}

const framesOf = (written: string[]) => written.filter((chunk) => !chunk.startsWith(':'));
const textOf = (frame: string) => /"content":"([^"]*)"/.exec(frame)?.[1];

beforeEach(() => {
  world.store = createInMemoryTurnReplayStore();
  world.state = 'running';
  world.describeError = undefined;
  world.identity = { ...MINE };
  world.limiterAllowed = true;
  world.row = undefined;
  world.lookups = [];
});
afterEach(() => vi.useRealTimers());

describe('the cursor', () => {
  it('reads Last-Event-ID, lets ?cursor= win, and starts from 0 without either', () => {
    expect(resumeCursor(request({ lastEventId: '7' }))).toBe(7);
    expect(resumeCursor(request({ lastEventId: '7', cursor: '9' }))).toBe(9);
    expect(resumeCursor(request())).toBe(0);
  });

  it.each(['-1', 'abc', '1.5', '99999999999999999999'])('refuses %s', async (cursor) => {
    expect(() => resumeCursor(request({ cursor }))).toThrow(TypeError);
    const { res } = await resume(request({ cursor }));
    expect(res.statusCode).toBe(400);
  });
});

describe('a running turn', () => {
  it('replays what follows the cursor, then the live frames, then ends with the terminator', async () => {
    const { res: ownerRes, log } = owner();
    ownerRes.write(textFrame('a'));
    ownerRes.write(textFrame('b'));
    ownerRes.write(textFrame('c'));
    await flush();

    const client = await resume(request({ lastEventId: '1' }));
    expect(framesOf(client.written).map(idOf)).toEqual([2, 3]);

    ownerRes.write(textFrame('d'));
    ownerRes.write(DONE);
    await log.close(true);
    await flush();

    const frames = framesOf(client.written);
    expect(frames.map(idOf)).toEqual([2, 3, 4, 5]);
    expect(frames.slice(0, 3).map(textOf)).toEqual(['b', 'c', 'd']);
    expect(client.res.writableEnded).toBe(true);
  });

  it('delivers a frame once when the store read and the live subscription both carry it', async () => {
    const { res: ownerRes, log } = owner();
    ownerRes.write(textFrame('a'));
    await flush();
    const client = responseDouble();
    const pending = resumeChatTurn(request({ cursor: '0' }), client.res);
    // Written while the handler is between subscribing and reading.
    ownerRes.write(textFrame('b'));
    await pending;
    ownerRes.write(DONE);
    await log.close(true);
    await flush();
    expect(framesOf(client.written).map(idOf)).toEqual([1, 2, 3]);
  });

  it('reads a frame whose live message was lost from the store', async () => {
    const lossy = createInMemoryTurnReplayStore();
    const lost = new Set<number>();
    world.store = {
      ...lossy,
      subscribe: (turnId: string, handler: (event: LiveEvent) => void) =>
        lossy.subscribe(turnId, (event) => {
          if (!(event.kind === 'frame' && lost.has(event.frame.seq))) handler(event);
        }),
    };
    const { res: ownerRes, log } = owner();
    ownerRes.write(textFrame('a'));
    await flush();
    const client = await resume(request({ cursor: '1' }));

    lost.add(2); // pub/sub is at-most-once: frame 2 never reaches this connection
    ownerRes.write(textFrame('b'));
    ownerRes.write(textFrame('c'));
    await flush();
    expect(framesOf(client.written).map(idOf)).toEqual([2, 3]);

    ownerRes.write(DONE);
    await log.close(true);
    await flush();
    expect(framesOf(client.written).map(idOf)).toEqual([2, 3, 4]);
  });

  it('sends a snapshot, then the frames after it, when the cursor was evicted', async () => {
    const { res: ownerRes, log } = owner({ maxEvents: 8 });
    ownerRes.write(titleFrame('Trip plan'));
    for (let i = 1; i <= 12; i++) ownerRes.write(textFrame(`w${i} `));
    await flush();

    const client = await resume(request({ cursor: '1' }));
    const [snapshot, ...rest] = framesOf(client.written);
    // 13 frames through a buffer of 8: the last eviction ran at frame 12, folding frames 1..12.
    expect(idOf(snapshot)).toBe(12);
    expect(snapshot).toContain('event: alia.snapshot');
    const body = JSON.parse(/data: (.*)\n/.exec(snapshot)?.[1] ?? '{}');
    expect(body).toMatchObject({
      eventVersion: 1,
      turnId: TURN,
      seq: 12,
      content: Array.from({ length: 11 }, (_, i) => `w${i + 1} `).join(''),
    });
    expect(body.frames).toEqual([
      {
        seq: 1,
        event: 'alia.title',
        data: JSON.stringify({ eventVersion: 1, title: 'Trip plan' }),
      },
    ]);
    // Only what the snapshot does not cover follows it: frame 13.
    expect(rest.map(idOf)).toEqual([13]);

    ownerRes.write(textFrame('tail'));
    ownerRes.write(DONE);
    await log.close(true);
    await flush();
    expect(framesOf(client.written).slice(1).map(idOf)).toEqual([13, 14, 15]);
  });

  it('does not repeat a snapshot or frames a client that is only slightly behind already has', async () => {
    const { res: ownerRes, log } = owner({ maxEvents: 8 });
    for (let i = 1; i <= 12; i++) ownerRes.write(textFrame(`w${i} `));
    await flush();
    const client = await resume(request({ cursor: '12' }));
    expect(framesOf(client.written)).toEqual([]);
    ownerRes.write(DONE);
    await log.close(true);
    await flush();
    expect(framesOf(client.written).map(idOf)).toEqual([13]);
  });

  it('is answered 404 when no buffer exists for the turn (a group room, the flag off)', async () => {
    const client = await resume(request());
    expect(client.res.statusCode).toBe(404);
    expect(client.res.body).toMatchObject({ error: { code: 'turn_replay_unavailable' } });
    expect(client.written).toEqual([]);
  });

  it('ends a turn whose owner closed without a terminator with a typed error, not silence', async () => {
    const { res: ownerRes, log } = owner();
    ownerRes.write(textFrame('a'));
    await log.close(false);
    const client = await resume(request({ cursor: '1' }));
    const [errorFrame] = framesOf(client.written);
    expect(errorFrame).toContain('turn_interrupted');
    expect(client.res.writableEnded).toBe(true);
  });

  it('notices an owner that is gone: the control row ends while the buffer still says running', async () => {
    vi.useFakeTimers({ toFake: ['setInterval', 'clearInterval'] });
    const { res: ownerRes } = owner();
    ownerRes.write(textFrame('partial'));
    await flush();
    world.row = { id: 'reply-1' };
    const client = await resume(request({ cursor: '1' }));
    world.state = 'failed';
    await vi.advanceTimersByTimeAsync(5_000);
    await flush();
    expect(framesOf(client.written).join('')).toContain('turn_interrupted');
    expect(client.res.writableEnded).toBe(true);
  });
});

describe('a resumed connection leaves nothing behind', () => {
  /** The shared store, counting the subscriptions still held. */
  function counted() {
    const store = createInMemoryTurnReplayStore();
    const held = { count: 0 };
    world.store = {
      ...store,
      subscribe: async (turnId: string, handler: (event: LiveEvent) => void) => {
        const off = await store.subscribe(turnId, handler);
        held.count++;
        return () => {
          held.count--;
          off();
        };
      },
    };
    return held;
  }

  it('holds no subscription or timer for a client that left while it was being set up', async () => {
    const held = counted();
    const { res: ownerRes } = owner();
    ownerRes.write(textFrame('a'));
    await flush();
    vi.useFakeTimers({ toFake: ['setInterval', 'clearInterval'] });
    const client = responseDouble();
    client.res.destroyed = true;
    await resumeChatTurn(request(), client.res);
    await flush();
    expect(held.count).toBe(0);
    expect(vi.getTimerCount()).toBe(0);
    expect(client.written).toEqual([]);
  });

  it('starts no owner check for a turn that had already ended when it was read', async () => {
    const held = counted();
    const { res: ownerRes, log } = owner();
    ownerRes.write(textFrame('a'));
    ownerRes.write(DONE);
    await log.close(true);
    world.state = 'finishing';
    vi.useFakeTimers({ toFake: ['setInterval', 'clearInterval'] });
    const client = responseDouble();
    // A real response emits `close` later, not inside `end()`: nothing may depend on it.
    client.res.end = (() => {
      client.res.writableEnded = true;
      return client.res;
    }) as typeof client.res.end;
    await resumeChatTurn(request(), client.res);
    await flush();
    expect(client.res.writableEnded).toBe(true);
    expect(held.count).toBe(0);
    expect(vi.getTimerCount()).toBe(0);
  });
});

describe('a finished turn', () => {
  const stored = (over: Record<string, unknown> = {}) => ({
    id: 'row-1',
    conversationId: 'conv-1',
    oxyUserId: 'user-1',
    clientMessageId: 'reply-1',
    role: 'assistant',
    content: 'The whole answer.',
    reactions: null,
    toolInvocations: [
      {
        toolCallId: 'c1',
        toolName: 'search',
        state: 'result',
        args: { q: 'x' },
        result: { hits: 2 },
      },
    ],
    agentInfoId: null,
    seq: 4,
    createdAt: new Date('2026-12-03T00:00:00Z'),
    ...over,
  });

  it('answers a completed turn with its stored reply as one snapshot and the terminator', async () => {
    world.state = 'completed';
    world.row = stored();
    const client = await resume(request({ cursor: '3' }));
    const frames = framesOf(client.written);
    expect(frames).toHaveLength(2);
    expect(frames[0]).toContain('event: alia.snapshot');
    expect(JSON.parse(/data: (.*)\n/.exec(frames[0])?.[1] ?? '{}')).toEqual({
      eventVersion: 1,
      turnId: TURN,
      content: 'The whole answer.',
      toolInvocations: [
        {
          toolCallId: 'c1',
          toolName: 'search',
          state: 'result',
          arguments: '{"q":"x"}',
          result: { hits: 2 },
        },
      ],
      frames: [],
    });
    expect(frames[1]).toBe(DONE);
    expect(client.res.writableEnded).toBe(true);
  });

  it('runs the snapshot through the seq of the buffer while it still exists, so ids stay monotonic', async () => {
    const { res: ownerRes, log } = owner();
    ownerRes.write(textFrame('a'));
    ownerRes.write(DONE);
    await log.close(true);
    world.state = 'completed';
    world.row = stored();
    const client = await resume(request({ cursor: '1' }));
    expect(idOf(framesOf(client.written)[0])).toBe(2);
  });

  it("reads the reply only from the requester's own conversation", async () => {
    world.state = 'completed';
    world.row = stored();
    await resume(request({ user: { id: 'user-9' }, query: { assistantMessageId: 'reply-7' } }));
    expect(world.lookups).toEqual([['user-9', 'conv-1', 'reply-7']]);
  });

  it('is a typed error, not an empty success, when the stored reply cannot be found', async () => {
    world.state = 'completed';
    const client = await resume(request());
    expect(framesOf(client.written).join('')).toContain('turn_replay_unavailable');
    expect(framesOf(client.written).join('')).not.toContain('alia.snapshot');
  });

  it('refuses to hand over a message that is not an assistant reply', async () => {
    world.state = 'completed';
    world.row = stored({ role: 'user' });
    const client = await resume(request());
    expect(framesOf(client.written).join('')).toContain('turn_replay_unavailable');
  });

  it('ends a failed turn with the typed error it ended with', async () => {
    const { res: ownerRes, log } = owner();
    ownerRes.write(
      `data: ${JSON.stringify({ error: { code: 'TIMEOUT', message: 'Too slow', retryable: true } })}\n\n`,
    );
    ownerRes.write(DONE);
    await log.close(false);
    world.state = 'failed';
    const client = await resume(request({ cursor: '2' }));
    const body = framesOf(client.written).join('');
    expect(body).toContain('"code":"TIMEOUT"');
    expect(body).toContain('data: [DONE]');
  });

  it('ends a stopped turn as turn_cancelled, which the client reads as a Stop', async () => {
    world.state = 'cancelled';
    const client = await resume(request());
    expect(framesOf(client.written).join('')).toContain('"code":"turn_cancelled"');
  });

  it('reports a failed turn with no recorded error as retryable', async () => {
    world.state = 'failed';
    const client = await resume(request());
    expect(framesOf(client.written).join('')).toMatch(
      /"code":"turn_interrupted".*"retryable":true/,
    );
  });
});

describe('who may resume', () => {
  it('answers a turn that is not theirs exactly as one that does not exist, and writes nothing', async () => {
    world.describeError = new TurnControlError('turn_not_found');
    const client = await resume(request());
    expect(client.res.statusCode).toBe(404);
    expect(client.res.body).toMatchObject({ error: { code: 'turn_not_found' } });
    expect(client.written).toEqual([]);
  });

  it('refuses frames recorded under another person even if the control row agreed', async () => {
    const store = world.store as ReturnType<typeof createInMemoryTurnReplayStore>;
    await store.append(TURN, {
      frame: { seq: 1, frame: `id: 1\n${textFrame('secret')}` },
      meta: { authorityKey: 'someone-else', status: 'running', lastSeq: 1 },
    });
    const client = await resume(request());
    expect(client.res.statusCode).toBe(404);
    expect(client.written.join('')).not.toContain('secret');
  });

  it("does not read another person's finished buffer for its error either", async () => {
    const store = world.store as ReturnType<typeof createInMemoryTurnReplayStore>;
    await store.end(TURN, {
      authorityKey: 'someone-else',
      status: 'failed',
      lastSeq: 3,
      error: { code: 'LEAK', message: 'secret' },
    });
    world.state = 'failed';
    const client = await resume(request());
    expect(client.written.join('')).not.toContain('LEAK');
    expect(client.written.join('')).toContain('turn_interrupted');
  });

  it("requires a person's session: a service or channel caller is refused like a Stop", async () => {
    world.describeError = new TurnControlError('turn_control_unsupported');
    const client = await resume(request());
    expect(client.res.statusCode).toBe(403);
  });

  it('is rate limited per person', async () => {
    world.limiterAllowed = false;
    const client = await resume(request());
    expect(client.res.statusCode).toBe(429);
    expect(client.res.get('retry-after')).toBe('30');
  });

  it('refuses a malformed turn id', async () => {
    const req = request();
    (req.params as Record<string, string>).turnId = 'nope';
    const { res } = responseDouble();
    await resumeChatTurn(req, res);
    expect(res.statusCode).toBe(400);
  });
});

describe('a tool turn through a resume', () => {
  it('replays the call and its result in order', async () => {
    const { res: ownerRes, log } = owner();
    ownerRes.write(textFrame('Let me look. '));
    ownerRes.write(toolCallFrame('c1', 'search', { q: 'x' }));
    ownerRes.write(toolResultFrame('c1', 'search', { hits: 2 }));
    ownerRes.write(textFrame('Found two.'));
    ownerRes.write(DONE);
    await log.close(true);
    world.state = 'finishing';
    const client = await resume(request({ cursor: '1' }));
    expect(framesOf(client.written).map(idOf)).toEqual([2, 3, 4, 5]);
  });
});
