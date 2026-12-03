import { describe, expect, it, vi } from 'vitest';
import AudioBufferQueueSourceNode from 'react-native-audio-api/src/core/AudioBufferQueueSourceNode';

function queuePlayer() {
  // Exercise the same TS wrapper Metro loads, up to the native JSI boundary.
  const parameter = {
    value: 0,
    checkCurveExclusion: () => ({ status: 'ok' }),
    setValueAtTime() {},
  };
  const native = { start: vi.fn(), pause: vi.fn(), playbackRate: parameter, detune: parameter };
  const player = new AudioBufferQueueSourceNode({
    currentTime: 0,
    context: { createBufferQueueSource: () => native },
  });
  return { player, native };
}

describe('native voice playback queue', () => {
  it('starts on the first reply and resumes a paused queue at its playhead', () => {
    const { player, native } = queuePlayer();
    player.start();
    player.pause();
    player.start(1);
    expect(native.pause).toHaveBeenCalledOnce();
    expect(native.start.mock.calls).toEqual([
      [0, -1],
      [1, -1],
    ]);
  });

  it('sends an explicit seek, including the beginning of the buffer', () => {
    const { player, native } = queuePlayer();
    player.start(0, 0);
    player.start(2, 0.25);
    expect(native.start.mock.calls).toEqual([
      [0, 0],
      [2, 0.25],
    ]);
  });

  it.each([-1, -0.5, Number.NaN, Number.POSITIVE_INFINITY])(
    'rejects an invalid explicit offset %s before native playback',
    (offset) => {
      const { player, native } = queuePlayer();
      expect(() => player.start(0, offset)).toThrow('offset must be a finite non-negative number');
      expect(native.start).not.toHaveBeenCalled();
    },
  );
});
