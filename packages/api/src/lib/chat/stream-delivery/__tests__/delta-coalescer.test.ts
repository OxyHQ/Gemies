import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

/** The coalescing window (ADR 0050): what of a burst is written, when, and in what order. */

vi.mock('../../../logger.js', () => {
  const channel = () => ({ error: vi.fn(), info: vi.fn(), warn: vi.fn(), debug: vi.fn() });
  return { log: new Proxy({}, { get: channel }) };
});

import { makeChunk } from '../../../streaming-helpers.js';
import {
  DONE,
  idOf,
  KEEPALIVE,
  reasoningFrame,
  responseDouble,
  textFrame,
  titleFrame,
  toolCallFrame,
} from '../../turn-replay/__tests__/helpers.js';
import { TurnEventLog } from '../../turn-replay/log.js';
import { createInMemoryTurnReplayStore } from '../../turn-replay/store.js';
import { STREAM_COALESCE_WINDOW_MS } from '../config.js';
import { coalesceDeltas } from '../delta-coalescer.js';

const agentDelta = (consultId: string, content: string) =>
  `event: alia.agent_delta\ndata: ${JSON.stringify({ eventVersion: 1, consultId, content })}\n\n`;

const chunkFrame = (created: number, delta: Record<string, unknown>, extra = {}) =>
  `data: ${JSON.stringify({
    ...makeChunk('r', 'm', [{ index: 0, delta, finish_reason: null }]),
    created,
    ...extra,
  })}\n\n`;

const wordsOf = (frame: string) => /"content":"([^"]*)"/.exec(frame)?.[1];

function coalesced() {
  const { res, written } = responseDouble();
  const deltas = coalesceDeltas(res);
  return { res, written, deltas };
}

const tick = () => vi.advanceTimersByTime(STREAM_COALESCE_WINDOW_MS);

beforeEach(() => vi.useFakeTimers());
afterEach(() => vi.useRealTimers());

describe('the coalescing window', () => {
  it('writes the first delta at once and the rest of a burst as one frame when it closes', () => {
    const { res, written } = coalesced();
    for (const word of ['a', 'b', 'c', 'd']) res.write(textFrame(word));

    expect(written.map(wordsOf)).toEqual(['a']);
    vi.advanceTimersByTime(STREAM_COALESCE_WINDOW_MS - 1);
    expect(written).toHaveLength(1);
    vi.advanceTimersByTime(1);
    expect(written.map(wordsOf)).toEqual(['a', 'bcd']);
  });

  it('keeps writing once a window while deltas keep arriving, and at once after a quiet one', () => {
    const { res, written } = coalesced();
    res.write(textFrame('a'));
    res.write(textFrame('b'));
    tick();
    res.write(textFrame('c'));
    res.write(textFrame('d'));
    tick();
    tick(); // quiet
    res.write(textFrame('e'));

    expect(written.map(wordsOf)).toEqual(['a', 'b', 'cd', 'e']);
  });

  it('writes what it holds before any other frame, so the order never changes', () => {
    const { res, written } = coalesced();
    res.write(textFrame('a'));
    res.write(textFrame('b'));
    res.write(toolCallFrame('call-1', 'search', {}));
    res.write(textFrame('c'));
    res.write(titleFrame('T'));
    res.write(DONE);

    expect(written.map((frame) => wordsOf(frame) ?? frame.slice(0, 20))).toEqual([
      'a',
      'b',
      toolCallFrame('call-1', 'search', {}).slice(0, 20),
      'c',
      titleFrame('T').slice(0, 20),
      DONE,
    ]);
  });

  it('merges only deltas of one kind and envelope', () => {
    const { res, written } = coalesced();
    res.write(textFrame('first'));
    res.write(reasoningFrame('think '));
    res.write(reasoningFrame('more'));
    res.write(textFrame('say '));
    res.write(textFrame('it'));
    res.write(agentDelta('one', 'x'));
    res.write(agentDelta('one', 'y'));
    res.write(agentDelta('two', 'z'));
    tick();

    expect(written.map(wordsOf)).toEqual(['first', 'think more', 'say it', 'xy', 'z']);
    expect(written[1]).toBe(reasoningFrame('think more'));
  });

  it('merges chunks built in different seconds, keeping the first one’s envelope', () => {
    const { res, written } = coalesced();
    res.write(chunkFrame(1, { content: 'a' }));
    res.write(chunkFrame(1, { content: 'b' }));
    res.write(chunkFrame(2, { content: 'c' }));
    tick();

    expect(written[1]).toBe(chunkFrame(1, { content: 'bc' }));
  });

  it('leaves a frame that says more than words as it is', () => {
    const { res, written } = coalesced();
    const role = chunkFrame(1, { role: 'assistant', content: '' });
    const standIn = chunkFrame(1, { content: 'busy' }, { alia_meta: { synthetic: true } });
    res.write(textFrame('a'));
    res.write(role);
    res.write(standIn);

    expect(written.slice(1)).toEqual([role, standIn]);
  });

  it('passes a keep-alive comment through without cutting the window short', () => {
    const { res, written } = coalesced();
    res.write(textFrame('a'));
    res.write(textFrame('b'));
    res.write(KEEPALIVE);
    res.write(textFrame('c'));
    tick();

    expect(written.map((frame) => wordsOf(frame) ?? frame)).toEqual(['a', KEEPALIVE, 'bc']);
  });

  it('writes what it holds when the response ends, or when asked to', () => {
    const ended = coalesced();
    ended.res.write(textFrame('a'));
    ended.res.write(textFrame('b'));
    ended.res.end();
    expect(ended.written.map(wordsOf)).toEqual(['a', 'b']);
    expect(ended.res.writableEnded).toBe(true);

    const flushed = coalesced();
    flushed.res.write(textFrame('a'));
    flushed.res.write(textFrame('b'));
    flushed.deltas.flush();
    tick();
    expect(flushed.written.map(wordsOf)).toEqual(['a', 'b']);
  });

  it('is numbered and recorded as written: a merged frame is one number of the replay', async () => {
    const store = createInMemoryTurnReplayStore();
    const { res, written } = responseDouble();
    const log = new TurnEventLog(store, 'turn-1', 'person-a');
    log.attach(res);
    coalesceDeltas(res);

    for (const word of ['a', 'b', 'c']) res.write(textFrame(word));
    tick();
    res.write(DONE);
    await log.close(true);

    expect(written.map(idOf)).toEqual([1, 2, 3]);
    const { frames } = await store.read('turn-1', 0);
    expect(frames.map(({ frame }) => frame)).toEqual(written);
    expect(frames.map(({ frame }) => wordsOf(frame))).toEqual(['a', 'bc', undefined]);
  });
});
