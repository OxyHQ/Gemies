import { once } from 'node:events';
import { createServer, type Server, type Socket } from 'node:net';
import Redis from 'ioredis';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

/**
 * What our Redis users do when ioredis 6 rejects a command because the connection dropped.
 *
 * ioredis 6 rejects commands a reconnect drops (a transaction or pipeline cut mid-reply) with an
 * `AbortError`, where 5 could leave them unsettled, and still rejects a command that outlives
 * `maxRetriesPerRequest` reconnects. Each case below runs the real ioredis client, built from
 * `redisClientOptions`, against a scripted RESP server on a local socket, and checks the rejection is
 * retried, falls back or surfaces: never a silent drop, and never mistaken for a user's cancellation.
 */

const logs = vi.hoisted(() => ({ warn: vi.fn(), error: vi.fn() }));
vi.mock('../logger.js', () => {
  const channel = () => ({ error: logs.error, info: vi.fn(), warn: logs.warn, debug: vi.fn() });
  return { log: new Proxy({}, { get: channel }) };
});

const { getRedisConnection, redisClientOptions, REDIS_PROTOCOL } = await import('../redis.js');
const { isAbortError, isRedisCommandAborted } = await import('../error-classification.js');
const { createRedisTurnReplayStore } = await import('../chat/turn-replay/store.js');
const { createRedisRoomBus } = await import('../chat/room/bus.js');
const { createRedisRoomLock } = await import('../chat/room/lock.js');

// --- A scripted RESP2 server ---------------------------------------------------------------------

type Reply = string | number | null | Reply[] | { error: string } | { status: string };

function encode(reply: Reply): string {
  if (reply === null) return '$-1\r\n';
  if (typeof reply === 'number') return `:${reply}\r\n`;
  if (typeof reply === 'string') return `$${Buffer.byteLength(reply)}\r\n${reply}\r\n`;
  if (Array.isArray(reply)) return `*${reply.length}\r\n${reply.map(encode).join('')}`;
  if ('error' in reply) return `-${reply.error}\r\n`;
  return `+${reply.status}\r\n`;
}

/** Splits a client's bytes into commands (arrays of bulk strings), keeping any partial tail. */
function parseCommands(buffer: string): { commands: string[][]; rest: string } {
  const commands: string[][] = [];
  let at = 0;
  outer: while (at < buffer.length) {
    if (buffer[at] !== '*') throw new Error(`unexpected RESP from client: ${buffer.slice(at)}`);
    let eol = buffer.indexOf('\r\n', at);
    if (eol === -1) break;
    const count = Number(buffer.slice(at + 1, eol));
    let cursor = eol + 2;
    const args: string[] = [];
    for (let i = 0; i < count; i++) {
      eol = buffer.indexOf('\r\n', cursor);
      if (eol === -1) break outer;
      const length = Number(buffer.slice(cursor + 1, eol));
      const start = eol + 2;
      if (buffer.length < start + length + 2) break outer;
      args.push(buffer.slice(start, start + length));
      cursor = start + length + 2;
    }
    commands.push(args);
    at = cursor;
  }
  return { commands, rest: buffer.slice(at) };
}

const OK = { status: 'OK' };

/** The reply a healthy server gives; enough of Redis for these clients. */
function healthyReply(name: string, args: string[]): Reply {
  switch (name) {
    case 'info':
      return '# Server\r\nredis_version:7.2.4\r\nloading:0\r\n';
    case 'publish':
      return 1;
    case 'subscribe':
      return ['subscribe', args[0] ?? '', 1];
    case 'unsubscribe':
      return ['unsubscribe', args[0] ?? '', 0];
    case 'eval':
    case 'zadd':
    case 'expire':
    case 'del':
      return 1;
    case 'get':
      return null;
    default:
      return OK;
  }
}

interface FakeRedis {
  port: number;
  /** Lower-cased command names, in arrival order, across every connection. */
  seen: string[];
  /** Return `'drop'` to destroy the connection instead of answering this command. */
  intercept: (name: string, args: string[]) => 'drop' | undefined;
  /** Stops listening and destroys every connection: Redis is gone. */
  kill(): Promise<void>;
}

async function fakeRedis(): Promise<FakeRedis & { server: Server }> {
  const sockets = new Set<Socket>();
  const fake = {
    port: 0,
    seen: [] as string[],
    intercept: (() => undefined) as FakeRedis['intercept'],
    server: createServer((socket) => {
      sockets.add(socket);
      socket.on('close', () => sockets.delete(socket));
      socket.on('error', () => undefined);
      let pending = '';
      let queued: Array<[string, string[]]> | null = null;
      socket.on('data', (chunk) => {
        const { commands, rest } = parseCommands(pending + chunk.toString('utf8'));
        pending = rest;
        for (const [rawName, ...args] of commands) {
          const name = (rawName ?? '').toLowerCase();
          fake.seen.push(name);
          if (fake.intercept(name, args) === 'drop') {
            socket.destroy();
            return;
          }
          if (name === 'multi') {
            queued = [];
            socket.write(encode(OK));
          } else if (name === 'exec') {
            const replies = (queued ?? []).map(([n, a]) => healthyReply(n, a));
            queued = null;
            socket.write(encode(replies));
          } else if (queued) {
            queued.push([name, args]);
            socket.write(encode({ status: 'QUEUED' }));
          } else {
            socket.write(encode(healthyReply(name, args)));
          }
        }
      });
    }),
    async kill() {
      for (const socket of sockets) socket.destroy();
      await new Promise<void>((resolve) => fake.server.close(() => resolve()));
    },
  };
  fake.server.listen(0, '127.0.0.1');
  await once(fake.server, 'listening');
  fake.port = (fake.server.address() as { port: number }).port;
  return fake;
}

// --- Clients built the way production builds them ----------------------------------------------

const clients: Redis[] = [];
let server: Awaited<ReturnType<typeof fakeRedis>>;

/** The production options; only the reconnect delay is shortened so a test waits ms, not seconds. */
function client(): Redis {
  const redis = new Redis({
    ...redisClientOptions({ host: '127.0.0.1', port: server.port }, 'test'),
    retryStrategy: (times) => (times > 10 ? null : 20),
  });
  redis.on('error', () => undefined);
  clients.push(redis);
  return redis;
}

async function ready(redis: Redis): Promise<void> {
  if (redis.status !== 'ready') await once(redis, 'ready');
}

beforeEach(async () => {
  logs.warn.mockClear();
  logs.error.mockClear();
  server = await fakeRedis();
});

afterEach(async () => {
  for (const redis of clients.splice(0)) redis.disconnect();
  await server.kill().catch(() => undefined);
});

describe('the connection every Redis user gets', () => {
  it('speaks RESP2, for the client, the subscriber and BullMQ alike', () => {
    expect(REDIS_PROTOCOL).toBe(2);
    expect(redisClientOptions({ host: 'h', port: 1 }, 'x').protocol).toBe(2);
    const saved = process.env.REDIS_URL;
    process.env.REDIS_URL = 'redis://127.0.0.1:6379';
    try {
      expect(getRedisConnection()).toMatchObject({ protocol: 2, maxRetriesPerRequest: null });
    } finally {
      if (saved === undefined) delete process.env.REDIS_URL;
      else process.env.REDIS_URL = saved;
    }
  });

  it('rejects a transaction the connection dropped mid-reply with a Redis abort, not a hang', async () => {
    const redis = client();
    await ready(redis);
    server.intercept = (name) => (name === 'zadd' ? 'drop' : undefined);

    const error = await redis
      .multi()
      .zadd('k', 1, 'm')
      .expire('k', 10)
      .exec()
      .then(
        () => null,
        (err: unknown) => err,
      );

    expect(error).toBeInstanceOf(Error);
    expect(isRedisCommandAborted(error)).toBe(true);
  });
});

describe('a dropped command is never taken for a cancellation', () => {
  it('tells a Redis abort from a user abort', async () => {
    const redis = client();
    await ready(redis);
    server.intercept = (name) => (name === 'zadd' ? 'drop' : undefined);
    const dropped = await redis
      .multi()
      .zadd('k', 1, 'm')
      .exec()
      .catch((err: unknown) => err);

    expect(isRedisCommandAborted(dropped)).toBe(true);
    // The process's unhandled-rejection handler suppresses `isAbortError`: a dropped command must
    // never be one of those.
    expect(isAbortError(dropped)).toBe(false);

    const controller = new AbortController();
    controller.abort();
    expect(isAbortError(controller.signal.reason)).toBe(true);
    expect(isRedisCommandAborted(controller.signal.reason)).toBe(false);
  });
});

describe('turn replay store (cache) on a dropped connection', () => {
  it('surfaces a cut append as a rejection, then writes again once reconnected', async () => {
    const publisher = client();
    const store = createRedisTurnReplayStore(publisher, client());
    await ready(publisher);
    const meta = { authorityKey: 'a', status: 'running' as const, lastSeq: 1 };
    const append = () => store.append('turn-1', { frame: { seq: 1, frame: 'id: 1\n' }, meta });

    let drops = 1;
    server.intercept = (name) => (name === 'zadd' && drops-- > 0 ? 'drop' : undefined);

    const error = await append().catch((err: unknown) => err);
    expect(isRedisCommandAborted(error)).toBe(true);

    await ready(publisher);
    await expect(append()).resolves.toBeUndefined();
  });
});

describe('room bus (pub/sub) when Redis is gone', () => {
  it('rejects the publish after maxRetriesPerRequest, logs it and delivers locally', async () => {
    const publisher = client();
    const subscriber = client();
    await Promise.all([ready(publisher), ready(subscriber)]);
    const bus = createRedisRoomBus(publisher, subscriber);
    const handler = vi.fn();
    bus.subscribe('u1', 'c1', handler);

    await server.kill();
    const event = {
      userId: 'u1',
      conversationId: 'c1',
      chainId: 'm1',
      event: 'typing',
      data: {},
    } as never;
    await bus.publish(event);

    expect(handler).toHaveBeenCalledWith(event);
    expect(logs.warn).toHaveBeenCalledWith(
      expect.objectContaining({ err: expect.any(Error) }),
      'Could not publish a room event; delivering locally',
    );
  });
});

describe('room lock (queue steps) when Redis is gone', () => {
  it('fails the step instead of running it unlocked, so BullMQ retries the job', async () => {
    const redis = client();
    await ready(redis);
    const lock = createRedisRoomLock(redis);
    await server.kill();

    const step = vi.fn(async () => 'ran');
    await expect(lock.run('u1:c1', step)).rejects.toBeInstanceOf(Error);
    expect(step).not.toHaveBeenCalled();
  });
});
