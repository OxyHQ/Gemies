/**
 * What an external agent's command printed, as the server holds and forwards it. The rules under
 * test: a step keeps the TAIL of its output within its cap and says when it dropped the start; the
 * turn's budget is spent as steps settle; live frames are coalesced, whole-tail, and repeat for a
 * quiet running step so a late follower is not left waiting; nothing is sent after the turn ends.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  STEP_OUTPUT_FLUSH_MS,
  STEP_OUTPUT_KEYFRAME_MS,
  StepOutputs,
  outputTail,
} from '../step-output.js';

beforeEach(() => {
  vi.useFakeTimers();
});
afterEach(() => {
  vi.useRealTimers();
});

describe('outputTail', () => {
  it('keeps the end and says it cut', () => {
    expect(outputTail('abcdef', 3)).toEqual({ text: 'def', cut: true });
    expect(outputTail('abc', 3)).toEqual({ text: 'abc', cut: false });
    expect(outputTail('abc', 0)).toEqual({ text: '', cut: true });
  });

  it('never starts inside a surrogate pair', () => {
    // "a😀b": the cut would land between the emoji's two units.
    expect(outputTail('a😀b', 2)).toEqual({ text: 'b', cut: true });
  });
});

describe('StepOutputs: what a step keeps', () => {
  it('keeps the tail of a step within its cap and remembers that the start was dropped', () => {
    const outputs = new StepOutputs({ stepChars: 10 });
    outputs.append('a', '0123456789');
    expect(outputs.settle('a')).toEqual({ text: '0123456789', truncated: false });
    outputs.append('b', '0123456789');
    outputs.append('b', 'ABC');
    expect(outputs.settle('b')).toEqual({ text: '3456789ABC', truncated: true });
  });

  it('lets a whole output replace what streamed', () => {
    const outputs = new StepOutputs();
    outputs.append('a', 'partial');
    outputs.replace('a', 'the whole');
    expect(outputs.settle('a')?.text).toBe('the whole');
  });

  it('settles a step that printed nothing as nothing, once', () => {
    const outputs = new StepOutputs();
    expect(outputs.settle('a')).toBeUndefined();
    outputs.append('a', 'x');
    expect(outputs.settle('a')?.text).toBe('x');
    expect(outputs.settle('a')).toBeUndefined();
  });

  it('spends the turn budget as steps settle, so later steps are cut and say so', () => {
    const outputs = new StepOutputs({ stepChars: 10, turnChars: 15 });
    outputs.append('a', 'aaaaaaaaaa');
    outputs.append('b', 'bbbbbbbbbb');
    outputs.append('c', 'cccccccccc');
    expect(outputs.settle('a')).toEqual({ text: 'aaaaaaaaaa', truncated: false });
    expect(outputs.settle('b')).toEqual({ text: 'bbbbb', truncated: true });
    expect(outputs.settle('c')).toEqual({ text: '', truncated: true });
  });
});

describe('StepOutputs: live frames', () => {
  const live = () => {
    const publish = vi.fn();
    return { publish, outputs: new StepOutputs({ publish }) };
  };

  it('coalesces a burst into one frame carrying the whole tail', () => {
    const { publish, outputs } = live();
    for (const line of ['1\n', '2\n', '3\n']) outputs.append('a', line);
    expect(publish).not.toHaveBeenCalled();
    vi.advanceTimersByTime(STEP_OUTPUT_FLUSH_MS);
    expect(publish).toHaveBeenCalledTimes(1);
    expect(publish).toHaveBeenCalledWith('a', { text: '1\n2\n3\n', truncated: false });
  });

  it('sends nothing for a step that has not changed, until the keyframe repeats it', () => {
    const { publish, outputs } = live();
    outputs.append('a', 'hi');
    vi.advanceTimersByTime(STEP_OUTPUT_FLUSH_MS);
    publish.mockClear();
    vi.advanceTimersByTime(STEP_OUTPUT_KEYFRAME_MS - STEP_OUTPUT_FLUSH_MS - 1);
    expect(publish).not.toHaveBeenCalled();
    vi.advanceTimersByTime(1);
    expect(publish).toHaveBeenCalledWith('a', { text: 'hi', truncated: false });
  });

  it('caps a frame at the live tail and says earlier output is not in it', () => {
    const publish = vi.fn();
    const outputs = new StepOutputs({ publish, stepChars: 100, liveChars: 4 });
    outputs.append('a', 'abcdefgh');
    vi.advanceTimersByTime(STEP_OUTPUT_FLUSH_MS);
    expect(publish).toHaveBeenCalledWith('a', { text: 'efgh', truncated: true });
  });

  it('stops publishing a step once it settles', () => {
    const { publish, outputs } = live();
    outputs.append('a', 'hi');
    outputs.settle('a');
    vi.advanceTimersByTime(STEP_OUTPUT_KEYFRAME_MS * 2);
    expect(publish).not.toHaveBeenCalled();
  });

  it('sends what is pending when the turn ends, then nothing more', () => {
    const { publish, outputs } = live();
    outputs.append('a', 'last words');
    outputs.close();
    expect(publish).toHaveBeenCalledWith('a', { text: 'last words', truncated: false });
    publish.mockClear();
    outputs.append('a', 'ignored');
    vi.advanceTimersByTime(STEP_OUTPUT_KEYFRAME_MS * 2);
    expect(publish).not.toHaveBeenCalled();
    expect(vi.getTimerCount()).toBe(0);
  });

  it('keeps without timers when nobody can follow', () => {
    const outputs = new StepOutputs();
    outputs.append('a', 'quiet');
    expect(vi.getTimerCount()).toBe(0);
    expect(outputs.settle('a')?.text).toBe('quiet');
  });
});
