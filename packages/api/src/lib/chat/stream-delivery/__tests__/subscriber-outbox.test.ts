import { once } from 'node:events';
import { createServer, type ServerResponse } from 'node:http';
import { type AddressInfo, connect, type Socket } from 'node:net';
import type { Request, Response } from 'express';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

/** One connection's budget (ADR 0050): what is held for a reader that stopped reading. */

const world = vi.hoisted(() => ({ store: undefined as unknown, warnings: [] as unknown[] }));

vi.mock('../../../logger.js', () => {
  const channel = () => ({
    error: vi.fn(),
    info: vi.fn(),
    warn: (fields: unknown) => world.warnings.push(fields),
    debug: vi.fn(),
  });
  return { log: new Proxy({}, { get: channel }) };
});
vi.mock('../../../../db', () => ({ getDb: () => ({}) }));
vi.mock('../../../../db/chat/messageRepository.js', () => ({ findClientMessageRow: vi.fn() }));
vi.mock('../../../sliding-window-limiter.js', () => ({
  checkWindowLimit: vi.fn(async () => ({ allowed: true })),
}));
vi.mock('../../turn-replay/store.js', async () => {
  const actual = await vi.importActual<typeof import('../../turn-replay/store.js')>(
    '../../turn-replay/store.js',
  );
  return { ...actual, getTurnReplayStore: () => world.store };
});
vi.mock('../../turn-control.js', async () => {
  const actual =
    await vi.importActual<typeof import('../../turn-control.js')>('../../turn-control.js');
  return {
    ...actual,
    turnIdentity: async (_req: unknown, id: string) => ({
      id,
      authorityKey: 'person-a',
      conversationId: 'conv-1',
    }),
    chatTurnControl: () => ({ repository: { describe: async () => 'running' } }),
  };
});

import {
  TURN_REPLAY_MAX_BYTES,
  TURN_REPLAY_MAX_EVENTS,
} from '../../../../domain/chat-turn-replay.js';
import {
  DONE,
  idOf,
  KEEPALIVE,
  reasoningFrame,
  responseDouble,
  textFrame,
  titleFrame,
} from '../../turn-replay/__tests__/helpers.js';
import { TurnEventLog } from '../../turn-replay/log.js';
import { resumeChatTurn } from '../../turn-replay/resume.js';
import { createInMemoryTurnReplayStore } from '../../turn-replay/store.js';
import { SUBSCRIBER_STALL_TIMEOUT_MS } from '../config.js';
import { guardSlowConsumer, type SubscriberLimits } from '../subscriber-outbox.js';

const TURN = '6f1c2d3e-4b5a-4c6d-8e7f-001122334455';
const wordsOf = (frame: string) => /"content":"([^"]*)"/.exec(frame)?.[1];
const framesOf = (written: string[]) => written.filter((chunk) => !chunk.startsWith(':'));

/**
 * A response whose socket can stop accepting: a refused `write` still takes its chunk, as Node's
 * does, and `drain` says it has room again.
 */
function socketDouble(limits?: SubscriberLimits, { finishes = true, guarded = true } = {}) {
  const double = responseDouble();
  const { written } = double;
  // As the plain `Response` it stands for: the double's own types would refuse the replacements.
  const res: Response = double.res;
  let stuck = false;
  let destroyed = false;
  /** Accept this many more writes, the last of them refusing further ones. */
  let room: number | undefined;
  Object.defineProperty(res, 'destroyed', { get: () => destroyed });
  res.write = ((chunk: string) => {
    written.push(chunk);
    if (room !== undefined && --room === 0) stuck = true;
    return !stuck;
  }) as Response['write'];
  // A response whose reader takes nothing is ended but never finished.
  if (!finishes) {
    res.end = (() => {
      double.res.writableEnded = true;
      return res;
    }) as Response['end'];
  }
  res.destroy = (() => {
    destroyed = true;
    res.emit('close');
    return res;
  }) as Response['destroy'];
  if (guarded) guardSlowConsumer(res, limits);
  return {
    res,
    written,
    stop: () => {
      stuck = true;
    },
    drain: (takes?: number) => {
      stuck = false;
      room = takes;
      res.emit('drain');
    },
  };
}

/** A socket that has refused one frame, so that what follows is held. */
function stuckSocket(limits?: SubscriberLimits, options?: { finishes?: boolean }) {
  const socket = socketDouble(limits, options);
  socket.stop();
  socket.res.write(titleFrame('first'));
  return socket;
}

beforeEach(() => {
  world.store = createInMemoryTurnReplayStore();
  world.warnings = [];
});
afterEach(() => vi.useRealTimers());

describe('a reader that keeps up', () => {
  it('gets every write as it is made', () => {
    const { res, written } = socketDouble();
    for (const word of ['a', 'b', 'c']) expect(res.write(textFrame(word))).toBe(true);
    res.end();
    expect(written).toEqual([textFrame('a'), textFrame('b'), textFrame('c')]);
    expect(res.writableEnded).toBe(true);
  });
});

describe('a reader that stops', () => {
  it('is written nothing more until it drains, then gets the backlog with its deltas merged', () => {
    const { res, written, drain } = stuckSocket();
    res.write(`id: 1\n${textFrame('a')}`);
    res.write(KEEPALIVE);
    res.write(`id: 2\n${textFrame('b')}`);
    res.write(`id: 3\n${reasoningFrame('why')}`);
    res.write(`id: 4\n${reasoningFrame(' so')}`);
    res.write(`id: 5\n${titleFrame('T')}`);
    expect(written).toHaveLength(1);

    drain();

    const sent = written.slice(1);
    // A merged frame carries the newest number it covers: a reader holding it has all of them.
    expect(sent.map(idOf)).toEqual([2, 4, 5]);
    expect(sent.map(wordsOf)).toEqual(['ab', 'why so', undefined]);
  });

  it('keeps the backlog’s order when the socket stops again part-way through it', () => {
    const { res, written, drain } = stuckSocket();
    for (const title of ['1', '2', '3']) res.write(titleFrame(title));
    drain(2); // takes two of the three, then refuses again
    expect(written.slice(1)).toEqual(['1', '2'].map(titleFrame));
    res.write(titleFrame('4'));

    drain();

    expect(written.slice(1)).toEqual(['1', '2', '3', '4'].map(titleFrame));
  });

  it('is cut past the frame cap, and nothing held is written', () => {
    const { res, written } = stuckSocket({ maxFrames: 3 });
    for (const title of ['1', '2', '3']) res.write(titleFrame(title));
    expect(res.destroyed).toBe(false);

    res.write(titleFrame('4'));

    expect(res.destroyed).toBe(true);
    expect(written).toHaveLength(1);
    expect(world.warnings).toEqual([expect.objectContaining({ reason: 'budget' })]);
    expect(res.write(titleFrame('5'))).toBe(false);
    expect(written).toHaveLength(1);
  });

  it('does not count a delta merged into the one before it as another frame', () => {
    const { res } = stuckSocket({ maxFrames: 1 });
    for (let i = 0; i < 100; i++) res.write(textFrame('x'));
    expect(res.destroyed).toBe(false);
  });

  it('is cut past the byte budget, merged deltas included', () => {
    const { res } = stuckSocket({ maxBytes: 2_000 });
    res.write(textFrame('x'));
    for (let i = 0; i < 40; i++) res.write(textFrame('y'.repeat(40)));
    expect(res.destroyed).toBe(false);

    for (let i = 0; i < 40; i++) res.write(textFrame('y'.repeat(40)));
    expect(res.destroyed).toBe(true);
  });

  it('is never refused a single frame for its size', () => {
    const { res, written, drain } = stuckSocket({ maxBytes: 10 });
    res.write(titleFrame('a very long title'));
    drain();
    expect(written.at(-1)).toBe(titleFrame('a very long title'));
  });

  it('is cut when it accepts nothing for the stall timeout, and not while it keeps draining', () => {
    vi.useFakeTimers();
    const { res, stop, drain } = stuckSocket();
    vi.advanceTimersByTime(SUBSCRIBER_STALL_TIMEOUT_MS - 1);
    drain();
    stop();
    res.write(titleFrame('again'));
    vi.advanceTimersByTime(SUBSCRIBER_STALL_TIMEOUT_MS - 1);
    expect(res.destroyed).toBe(false);

    vi.advanceTimersByTime(1);

    expect(res.destroyed).toBe(true);
    expect(world.warnings).toEqual([expect.objectContaining({ reason: 'stalled' })]);
  });

  it('gets the whole backlog when the response ends', () => {
    vi.useFakeTimers();
    const { res, written } = stuckSocket();
    res.write(textFrame('a'));
    res.write(DONE);
    res.end();
    expect(res.writableEnded).toBe(true);
    expect(written.slice(1)).toEqual([textFrame('a'), DONE]);

    // The double's `end` emits `close`, as a finished response does: the deadline goes with it.
    vi.advanceTimersByTime(SUBSCRIBER_STALL_TIMEOUT_MS);
    expect(res.destroyed).toBe(false);
  });

  it('is cut when it never takes the end of an ended response', () => {
    vi.useFakeTimers();
    const { res } = stuckSocket(undefined, { finishes: false });
    res.write(textFrame('a'));
    res.end();

    vi.advanceTimersByTime(SUBSCRIBER_STALL_TIMEOUT_MS);

    expect(res.destroyed).toBe(true);
  });

  it('delays no other reader', () => {
    const slow = stuckSocket({ maxFrames: 2 });
    const fast = socketDouble({ maxFrames: 2 });
    for (let i = 0; i < 10; i++) {
      slow.res.write(titleFrame(`${i}`));
      fast.res.write(titleFrame(`${i}`));
    }
    expect(slow.res.destroyed).toBe(true);
    expect(fast.res.destroyed).toBe(false);
    expect(fast.written).toEqual(Array.from({ length: 10 }, (_, i) => titleFrame(`${i}`)));
  });
});

describe('resume after a cut', () => {
  const resumeRequest = (cursor: number) =>
    ({
      params: { turnId: TURN },
      query: { conversationId: 'conv-1', cursor: String(cursor) },
      user: { id: 'user-1' },
      get: () => undefined,
    }) as unknown as Request;
  const flush = () => new Promise((resolve) => setTimeout(resolve, 0));

  /** A turn writing to `socket`, attached as the route attaches it: budget inside the log. */
  function turnOn(socket: ReturnType<typeof socketDouble>) {
    const log = new TurnEventLog(world.store as never, TURN, 'person-a');
    log.attach(socket.res);
    return log;
  }

  it('gives everything after the last frame the reader took, once', async () => {
    const socket = socketDouble({ maxFrames: 2 });
    const log = turnOn(socket);
    socket.res.write(textFrame('a'));
    socket.res.write(textFrame('b'));
    socket.stop();
    socket.res.write(textFrame('c')); // taken by the socket, which then refuses more
    for (let i = 0; i < 4; i++) socket.res.write(titleFrame(`${i}`));
    expect(socket.res.destroyed).toBe(true);
    // The turn goes on writing to the cut connection, and every frame is still recorded.
    socket.res.write(textFrame('d'));
    await flush();

    const cursor = idOf(socket.written.at(-1) ?? '') ?? 0;
    expect(cursor).toBe(3);

    const client = responseDouble();
    await resumeChatTurn(resumeRequest(cursor), client.res);
    await flush();
    socket.res.write(DONE);
    await log.close(true);
    await flush();

    const replayed = framesOf(client.written);
    expect(replayed.map(idOf)).toEqual([4, 5, 6, 7, 8, 9]);
    expect(replayed.map(wordsOf)).toEqual([
      undefined,
      undefined,
      undefined,
      undefined,
      'd',
      undefined,
    ]);
  });

  it('resumes from the number of a merged frame without repeating or skipping words', async () => {
    const socket = socketDouble();
    const log = turnOn(socket);
    socket.stop();
    for (const word of ['a', 'b', 'c']) socket.res.write(textFrame(word));
    socket.drain();
    const merged = socket.written.at(-1) ?? '';
    expect([idOf(merged), wordsOf(merged)]).toEqual([3, 'bc']);
    socket.res.write(textFrame('d'));
    socket.res.write(DONE);
    await log.close(true);

    const client = responseDouble();
    await resumeChatTurn(resumeRequest(3), client.res);
    await flush();

    expect(framesOf(client.written).map(idOf)).toEqual([4, 5]);
  });

  it('holds a full replay buffer written in one go for the resumed connection', async () => {
    const owner = responseDouble();
    const log = new TurnEventLog(world.store as never, TURN, 'person-a');
    log.attach(owner.res);
    const words = 'w'.repeat(Math.floor(TURN_REPLAY_MAX_BYTES / TURN_REPLAY_MAX_EVENTS / 2));
    // Frames that cannot be merged, the most a resume can be handed.
    for (let i = 0; i < TURN_REPLAY_MAX_EVENTS; i++) owner.res.write(titleFrame(words));
    await new Promise((resolve) => setTimeout(resolve, 20));

    // Not guarded here: the resume route attaches the budget itself.
    const client = socketDouble(undefined, { guarded: false });
    client.stop();
    await resumeChatTurn(resumeRequest(0), client.res);
    await flush();
    expect(framesOf(client.written)).toHaveLength(0);
    client.drain();

    expect(client.res.destroyed).toBe(false);
    expect(framesOf(client.written).length).toBeGreaterThan(TURN_REPLAY_MAX_EVENTS / 2);
    await log.close(false);
  });
});

describe('over real sockets', () => {
  const sockets: Socket[] = [];
  afterEach(() => {
    for (const socket of sockets.splice(0)) socket.destroy();
  });

  it('cuts the reader that stops without delaying the one that reads', async () => {
    const responses = new Map<string, ServerResponse>();
    const server = createServer((req, res) => {
      guardSlowConsumer(res as unknown as Response, { maxBytes: 256 * 1024 });
      res.setHeader('Content-Type', 'text/event-stream');
      res.flushHeaders();
      responses.set(req.url ?? '', res);
    });
    server.listen(0);
    await once(server, 'listening');
    const { port } = server.address() as AddressInfo;
    const open = async (path: string) => {
      const socket = connect(port, '127.0.0.1');
      sockets.push(socket);
      await once(socket, 'connect');
      socket.write(`GET ${path} HTTP/1.1\r\nHost: x\r\nConnection: close\r\n\r\n`);
      await vi.waitFor(() => expect(responses.has(path)).toBe(true));
      return socket;
    };

    const stuck = await open('/stuck');
    stuck.pause();
    const reading = await open('/reading');
    let received = '';
    reading.on('data', (data) => {
      received += data;
    });

    const slow = responses.get('/stuck') as ServerResponse;
    const fast = responses.get('/reading') as ServerResponse;
    const frame = textFrame('z'.repeat(16 * 1024));
    for (let i = 0; i < 2_000 && !slow.destroyed; i++) {
      slow.write(frame);
      fast.write(textFrame(`n${i};`));
      await new Promise((resolve) => setImmediate(resolve));
    }

    expect(slow.destroyed).toBe(true);
    fast.write(DONE);
    fast.end();
    await once(reading, 'end');
    expect(received).toContain('data: [DONE]');
    expect(received).toContain('n0;');
    server.closeAllConnections();
    server.close();
  });
});
