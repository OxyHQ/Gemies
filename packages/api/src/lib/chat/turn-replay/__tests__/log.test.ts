import { describe, expect, it, vi } from 'vitest';

vi.mock('../../../logger.js', () => {
  const channel = () => ({ error: vi.fn(), info: vi.fn(), warn: vi.fn(), debug: vi.fn() });
  return { log: new Proxy({}, { get: channel }) };
});

const { TurnEventLog } = await import('../log.js');
const { createInMemoryTurnReplayStore } = await import('../store.js');
const {
  DONE,
  KEEPALIVE,
  idOf,
  reasoningFrame,
  responseDouble,
  textFrame,
  titleFrame,
  toolCallFrame,
  toolResultFrame,
} = await import('./helpers.js');

function turn(options?: ConstructorParameters<typeof TurnEventLog>[3]) {
  const store = createInMemoryTurnReplayStore();
  const { res, written } = responseDouble();
  const log = new TurnEventLog(store, 'turn-1', 'person-a', options);
  log.attach(res);
  return { store, res, written, log };
}

describe('TurnEventLog sequence numbers', () => {
  it('numbers every frame 1, 2, 3… as its SSE id, in the order written', () => {
    const { res, written } = turn();
    res.write(textFrame('a'));
    res.write(toolResultFrame('c1', 'search', { ok: true }));
    res.write(textFrame('b'));
    expect(written.map(idOf)).toEqual([1, 2, 3]);
    // The frame itself follows its id line, untouched.
    expect(written[1]).toBe(`id: 2\n${toolResultFrame('c1', 'search', { ok: true })}`);
  });

  it('leaves SSE comments un-numbered, so keep-alives are not events', () => {
    const { res, written } = turn();
    res.write(KEEPALIVE);
    res.write(textFrame('a'));
    res.write(KEEPALIVE);
    res.write(textFrame('b'));
    expect(written.map(idOf)).toEqual([null, 1, null, 2]);
    expect(written[0]).toBe(KEEPALIVE);
  });

  it('numbers the terminator too, so a resume after it has nothing to replay', () => {
    const { res, written } = turn();
    res.write(textFrame('a'));
    res.write(DONE);
    expect(idOf(written[1])).toBe(2);
  });

  it('records each frame in the store, in order, and publishes it live', async () => {
    const { store, res, log } = turn();
    const live: number[] = [];
    await store.subscribe(
      'turn-1',
      (event) => event.kind === 'frame' && live.push(event.frame.seq),
    );
    res.write(textFrame('a'));
    res.write(textFrame('b'));
    await log.close(true);
    const read = await store.read('turn-1', 0);
    expect(read.frames.map((frame) => frame.seq)).toEqual([1, 2]);
    expect(live).toEqual([1, 2]);
    expect(read.meta).toMatchObject({ authorityKey: 'person-a', lastSeq: 2 });
  });
});

describe('TurnEventLog replay window', () => {
  it('keeps only the newest frames past the count bound, and checkpoints what it dropped', async () => {
    const { store, res, log } = turn({ maxEvents: 8 });
    for (let i = 1; i <= 9; i++) res.write(textFrame(`w${i} `));
    await log.close(true);
    const read = await store.read('turn-1', 0);
    // 9 > 8 evicts down to 75% of 8 = 6 frames: frames 4..9.
    expect(read.frames.map((frame) => frame.seq)).toEqual([4, 5, 6, 7, 8, 9]);
    expect(read.checkpoint).toMatchObject({ seq: 9, content: 'w1 w2 w3 w4 w5 w6 w7 w8 w9 ' });
  });

  it('keeps only the newest frames past the byte bound', async () => {
    const frame = textFrame('x'.repeat(200));
    const bytes = Buffer.byteLength(`id: 1\n${frame}`);
    const { store, res, log } = turn({ maxBytes: bytes * 4 });
    for (let i = 0; i < 5; i++) res.write(frame);
    await log.close(true);
    const read = await store.read('turn-1', 0);
    expect(read.frames.length).toBeLessThan(5);
    expect(read.frames.reduce((sum, f) => sum + Buffer.byteLength(f.frame), 0)).toBeLessThanOrEqual(
      bytes * 4,
    );
    expect(read.frames.at(-1)?.seq).toBe(5);
    expect(read.checkpoint?.content).toBe('x'.repeat(200 * 5));
  });

  it('never evicts the newest frame, however large', async () => {
    const { store, res, log } = turn({ maxBytes: 100 });
    res.write(textFrame('a'));
    res.write(textFrame('b'.repeat(500)));
    await log.close(true);
    const read = await store.read('turn-1', 0);
    expect(read.frames.map((frame) => frame.seq)).toEqual([2]);
    expect(read.checkpoint).toMatchObject({ seq: 2, content: `a${'b'.repeat(500)}` });
  });

  it('writes no checkpoint while nothing has been evicted', async () => {
    const { store, res, log } = turn();
    res.write(textFrame('a'));
    await log.close(true);
    expect((await store.read('turn-1', 0)).checkpoint).toBeNull();
  });

  it('a checkpoint carries the words, reasoning, tool calls and state frames folded so far', async () => {
    const { store, res, log } = turn({ maxEvents: 4 });
    res.write(reasoningFrame('hmm '));
    res.write(titleFrame('A title'));
    res.write(textFrame('Let me look. '));
    res.write(toolCallFrame('c1', 'search', { q: 'x' }));
    res.write(toolResultFrame('c1', 'search', { hits: 2 }));
    await log.close(true);
    const { checkpoint } = await store.read('turn-1', 0);
    expect(checkpoint).toMatchObject({
      eventVersion: 1,
      turnId: 'turn-1',
      seq: 5,
      content: 'Let me look. ',
      reasoning: 'hmm ',
      toolInvocations: [
        {
          toolCallId: 'c1',
          toolName: 'search',
          state: 'result',
          arguments: '{"q":"x"}',
          result: { hits: 2 },
        },
      ],
    });
    expect(checkpoint?.frames).toEqual([
      { seq: 2, event: 'alia.title', data: JSON.stringify({ eventVersion: 1, title: 'A title' }) },
    ]);
  });
});

describe('TurnEventLog ending', () => {
  it('ends the turn as completed when the terminator goes out', async () => {
    const { store, res, log } = turn();
    const ends: string[] = [];
    await store.subscribe('turn-1', (event) => event.kind === 'end' && ends.push(event.status));
    res.write(textFrame('a'));
    res.write(DONE);
    await log.close(true);
    expect(ends).toEqual(['completed']);
    expect((await store.read('turn-1', 0)).meta?.status).toBe('completed');
  });

  it('ends a turn whose last frame was an error as failed, keeping the error', async () => {
    const { store, res, log } = turn();
    res.write(`data: ${JSON.stringify({ error: { code: 'TIMEOUT', retryable: true } })}\n\n`);
    res.write(DONE);
    await log.close(false);
    expect((await store.read('turn-1', 0)).meta).toMatchObject({
      status: 'failed',
      error: { code: 'TIMEOUT' },
    });
  });

  it('reads a Stop as cancelled', async () => {
    const { store, res, log } = turn();
    res.write(`data: ${JSON.stringify({ error: { code: 'turn_cancelled' } })}\n\n`);
    res.write(DONE);
    await log.close(false);
    expect((await store.read('turn-1', 0)).meta?.status).toBe('cancelled');
  });

  it('ends a turn that never wrote its terminator when the request is done', async () => {
    const { store, log } = turn();
    await log.close(false);
    expect((await store.read('turn-1', 0)).meta?.status).toBe('failed');
  });

  it('ends once: a close after the terminator changes nothing', async () => {
    const { store, res, log } = turn();
    res.write(DONE);
    await log.close(false);
    expect((await store.read('turn-1', 0)).meta?.status).toBe('completed');
  });
});

describe('TurnEventLog failure isolation', () => {
  it('never throws into the turn when the store fails, and the client still gets its frames', async () => {
    const store = createInMemoryTurnReplayStore();
    store.append = async () => {
      throw new Error('redis down');
    };
    const { res, written } = responseDouble();
    const log = new TurnEventLog(store, 'turn-1', 'person-a');
    log.attach(res);
    expect(() => res.write(textFrame('a'))).not.toThrow();
    res.write(textFrame('b'));
    await log.close(true);
    expect(written.map(idOf)).toEqual([1, 2]);
  });
});
