import { describe, expect, it, vi } from 'vitest';
import type { TurnReplayMeta } from '../../../../domain/chat-turn-replay.js';

vi.mock('../../../logger.js', () => {
  const channel = () => ({ error: vi.fn(), info: vi.fn(), warn: vi.fn(), debug: vi.fn() });
  return { log: new Proxy({}, { get: channel }) };
});

const { createInMemoryTurnReplayStore, createRedisTurnReplayStore } = await import('../store.js');
const { fakeRedisServer } = await import('./fake-redis.js');
const { TurnEventLog } = await import('../log.js');
const { DONE, responseDouble, textFrame } = await import('./helpers.js');

type Store = ReturnType<typeof createInMemoryTurnReplayStore>;

const meta = (over: Partial<TurnReplayMeta> = {}): TurnReplayMeta => ({
  authorityKey: 'person-a',
  status: 'running',
  lastSeq: 0,
  ...over,
});
const frame = (seq: number) => ({ seq, frame: `id: ${seq}\n${textFrame(`w${seq}`)}` });

function redisInstance(server = fakeRedisServer()): {
  store: Store;
  server: ReturnType<typeof fakeRedisServer>;
} {
  return { store: createRedisTurnReplayStore(server.connect(), server.connect()), server };
}

const stores: Array<[string, () => Store]> = [
  ['in-memory', () => createInMemoryTurnReplayStore()],
  ['redis', () => redisInstance().store],
];

describe.each(stores)('%s store contract', (_name, make) => {
  it('reads the frames after a cursor, oldest first', async () => {
    const store = make();
    await store.begin('t', meta());
    for (const seq of [1, 2, 3, 4])
      await store.append('t', { frame: frame(seq), meta: meta({ lastSeq: seq }) });
    const read = await store.read('t', 2);
    expect(read.frames.map((f) => f.seq)).toEqual([3, 4]);
    expect(read.meta?.lastSeq).toBe(4);
  });

  it('keeps two equal frames apart (two identical deltas are two events)', async () => {
    const store = make();
    const same = (seq: number) => ({ seq, frame: 'data: {"same":true}\n\n' });
    await store.append('t', { frame: same(1), meta: meta({ lastSeq: 1 }) });
    await store.append('t', { frame: same(2), meta: meta({ lastSeq: 2 }) });
    expect((await store.read('t', 0)).frames.map((f) => f.seq)).toEqual([1, 2]);
  });

  it('an eviction drops frames through its number and stores the checkpoint with it', async () => {
    const store = make();
    for (const seq of [1, 2, 3])
      await store.append('t', { frame: frame(seq), meta: meta({ lastSeq: seq }) });
    const checkpoint = {
      eventVersion: 1 as const,
      turnId: 't',
      seq: 3,
      content: 'abc',
      toolInvocations: [],
      frames: [],
    };
    await store.append('t', {
      frame: frame(4),
      meta: meta({ lastSeq: 4 }),
      evictThrough: 3,
      checkpoint,
    });
    const read = await store.read('t', 0);
    expect(read.frames.map((f) => f.seq)).toEqual([4]);
    expect(read.checkpoint).toEqual(checkpoint);
  });

  it('knows nothing of a turn it never saw', async () => {
    expect(await make().read('nope', 0)).toEqual({ frames: [], meta: null, checkpoint: null });
  });

  it('tells subscribers of each frame and of the end, until they unsubscribe', async () => {
    const store = make();
    const heard: string[] = [];
    const off = await store.subscribe('t', (event) =>
      heard.push(event.kind === 'frame' ? `frame ${event.frame.seq}` : `end ${event.status}`),
    );
    await store.append('t', { frame: frame(1), meta: meta({ lastSeq: 1 }) });
    await store.end('t', meta({ status: 'completed', lastSeq: 1 }));
    expect((await store.read('t', 0)).meta?.status).toBe('completed');
    off();
    await store.append('t', { frame: frame(2), meta: meta({ lastSeq: 2 }) });
    expect(heard).toEqual(['frame 1', 'end completed']);
  });
});

describe('redis store across instances', () => {
  it('a resume on one instance reads and follows a turn another instance runs', async () => {
    const server = fakeRedisServer();
    const owner = redisInstance(server).store;
    const other = redisInstance(server).store;

    const { res } = responseDouble();
    const log = new TurnEventLog(owner, 'turn-1', 'person-a');
    log.attach(res);
    res.write(textFrame('a'));
    res.write(textFrame('b'));
    await log.close(false);

    // Two more frames on a second turn, followed live from the other instance.
    const { res: res2 } = responseDouble();
    const log2 = new TurnEventLog(owner, 'turn-2', 'person-a');
    log2.attach(res2);
    res2.write(textFrame('1'));
    await new Promise((resolve) => setTimeout(resolve, 0)); // the log records on its own chain
    const heard: number[] = [];
    const ended: string[] = [];
    await other.subscribe('turn-2', (event) => {
      if (event.kind === 'frame') heard.push(event.frame.seq);
      else ended.push(event.status);
    });
    res2.write(textFrame('2'));
    res2.write(DONE);
    await log2.close(true);

    expect((await other.read('turn-1', 1)).frames.map((f) => f.seq)).toEqual([2]);
    expect(heard).toEqual([2, 3]);
    expect(ended).toEqual(['completed']);
    expect((await other.read('turn-2', 0)).meta).toMatchObject({ status: 'completed', lastSeq: 3 });
  });

  it('gives a finished turn a short life, a running one a long one', async () => {
    const server = fakeRedisServer();
    const { store } = redisInstance(server);
    await store.append('t', { frame: frame(1), meta: meta({ lastSeq: 1 }) });
    const active = server.ttls.get('alia:turn-replay:t:meta');
    await store.end('t', meta({ status: 'completed', lastSeq: 1 }));
    expect(server.ttls.get('alia:turn-replay:t:meta')).toBeLessThan(active ?? 0);
    expect(server.ttls.get('alia:turn-replay:t:frames')).toBe(
      server.ttls.get('alia:turn-replay:t:meta'),
    );
  });

  it('delivers to its own subscribers when Redis cannot publish', async () => {
    const server = fakeRedisServer();
    const { store } = redisInstance(server);
    const heard: number[] = [];
    await store.subscribe('t', (event) => event.kind === 'frame' && heard.push(event.frame.seq));
    server.server.failPublish = true;
    await store.append('t', { frame: frame(1), meta: meta({ lastSeq: 1 }) });
    expect(heard).toEqual([1]);
  });

  it('two subscribers to one turn share one Redis subscription', async () => {
    const server = fakeRedisServer();
    const { store } = redisInstance(server);
    const a: number[] = [];
    const b: number[] = [];
    const [offA] = await Promise.all([
      store.subscribe('t', (e) => e.kind === 'frame' && a.push(e.frame.seq)),
      store.subscribe('t', (e) => e.kind === 'frame' && b.push(e.frame.seq)),
    ]);
    offA();
    await store.append('t', { frame: frame(1), meta: meta({ lastSeq: 1 }) });
    expect(a).toEqual([]);
    expect(b).toEqual([1]);
  });
});
