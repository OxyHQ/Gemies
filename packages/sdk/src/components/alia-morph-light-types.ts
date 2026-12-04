import type { SharedValue } from 'react-native-reanimated';
import type { AliaMorphBounds } from './alia-morph-geometry';
import type { aliaVoicePalette } from './alia-voice-palette';

export interface AliaMorphLightProps {
  geometry: Pick<SharedValue<AliaMorphBounds>, 'value' | 'addListener' | 'removeListener'>;
  originHeight: number;
  spectrumFrame?: number;
  variant?: 'spectrum' | 'aqua';
  isDark?: boolean;
  voicePalette?: ReturnType<typeof aliaVoicePalette>;
}
