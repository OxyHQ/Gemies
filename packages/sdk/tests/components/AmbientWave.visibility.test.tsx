import { createElement, useRef } from 'react';
import { act, create, type ReactTestRenderer } from 'react-test-renderer';
import { expect, it, vi } from 'vitest';
import type { SharedValue } from 'react-native-reanimated';
import { useAmbientWave } from '../../src/hooks/useAmbientWave';

const env = vi.hoisted(() => ({ foreground: true, loops: 0, meteringReads: 0 }));
vi.mock('@oxy.so/bloom/hooks', () => ({ useAppForeground: () => env.foreground }));
vi.mock('../../src/hooks/useDictation', () => ({
  useDictationStore: (select: (state: { isRecording: boolean; metering: number }) => unknown) =>
    select({
      isRecording: false,
      get metering() {
        env.meteringReads++;
        return 0;
      },
    }),
}));
vi.mock('react-native-reanimated', () => ({
  useSharedValue: (value: number) => useRef({ value }).current,
  useDerivedValue: (read: () => number) => ({ value: read() }),
  useAnimatedReaction: (read: () => unknown, react: (value: unknown, prev: unknown) => void) => {
    const previous = useRef<unknown>(null);
    const value = read();
    if (value !== previous.current) react(value, previous.current);
    previous.current = value;
  },
  cancelAnimation: vi.fn(),
  withRepeat: () => {
    env.loops++;
    return 0.06;
  },
  withSequence: () => 0,
  withTiming: (value: number) => value,
  Easing: { inOut: vi.fn(), bezier: vi.fn(), sin: vi.fn() },
}));

it('only reads audio levels and runs decorative clocks while the chat can draw them', async () => {
  let audioReads = 0;
  const audio = {
    get value() {
      audioReads++;
      return 0.7;
    },
  } as SharedValue<number>;
  let amplitude = 0;
  function Chat({ paused }: { paused: boolean }) {
    amplitude = useAmbientWave({
      isGenerating: true,
      ttsWaveAmplitude: audio,
      isTTSPlaying: true,
      paused,
    }).waveAmplitude.value;
    return null;
  }
  let tree!: ReactTestRenderer;
  act(() => {
    tree = create(createElement(Chat, { paused: true }));
  });
  const draw = (paused: boolean) => act(() => tree.update(createElement(Chat, { paused })));
  expect([env.loops, env.meteringReads, audioReads, amplitude]).toEqual([0, 0, 0, 0]);
  draw(false);
  expect([env.loops, env.meteringReads, audioReads, amplitude]).toEqual([2, 1, 1, 0.7]);
  const { cancelAnimation } = await import('react-native-reanimated');
  vi.mocked(cancelAnimation).mockClear();
  env.foreground = false;
  draw(false);
  expect([env.loops, env.meteringReads, audioReads, amplitude]).toEqual([2, 1, 1, 0]);
  expect(cancelAnimation).toHaveBeenCalledTimes(2);
  env.foreground = true;
  draw(false);
  expect([env.loops, env.meteringReads, audioReads, amplitude]).toEqual([4, 2, 2, 0.7]);
  act(() => tree.unmount());
});
