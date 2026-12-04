import { useEffect } from 'react';
import type { VoiceSessionState } from '../types';
import {
  cancelAnimation,
  Easing,
  type SharedValue,
  useDerivedValue,
  useSharedValue,
  withRepeat,
  withTiming,
} from 'react-native-reanimated';

export interface AliaVoiceActivity {
  /** Normalized microphone or playback amplitude. Shared values avoid rendering for audio samples. */
  level?: number | SharedValue<number>;
  speaking?: boolean;
  speaker?: VoiceSessionState['speaker'];
}

export interface AquaSignal {
  breath: number;
  voice: number;
}

/** Mounted only while minimized voice is visible and motion is enabled. */
export function useAquaVoiceSignal({ level, speaking }: AliaVoiceActivity) {
  const cycle = useSharedValue(0);
  useEffect(() => {
    cycle.value = withRepeat(withTiming(1, { duration: 4600, easing: Easing.linear }), -1);
    return () => cancelAnimation(cycle);
  }, [cycle]);

  return useDerivedValue<AquaSignal>(() => {
    const phase = cycle.value * 2 * Math.PI;
    const breath = (1 - Math.cos(phase)) / 2;
    const sample = typeof level === 'number' ? level : level?.value;
    if (sample !== undefined && Number.isFinite(sample)) {
      // The voice session smooths its amplitude with its own attack and release.
      // Read that envelope directly, expanding the low end for quiet speech.
      return { breath, voice: Math.sqrt(Math.max(0, Math.min(sample, 1))) };
    }
    const voice = speaking ? 0.48 + 0.22 * Math.sin(phase * 4) + 0.15 * Math.sin(phase * 7) : 0;
    return { breath, voice };
  }, [level, speaking, cycle]);
}
