import type { AliaButtonSuggestion } from '../hooks/useAliaSuggestions';
import type { Button } from '@oxy.so/bloom/button';
import type { ComponentProps, ComponentRef, RefObject } from 'react';
import type { LayoutChangeEvent, LayoutRectangle } from 'react-native';
import type Animated from 'react-native-reanimated';
import type { AquaSignal, AliaVoiceActivity } from './AliaAquaVoice';
import type { CaptionProps } from './AliaButtonCaption.shared';
import type { SpectrumClock } from './alia-spectrum-geometry';

export interface ComposeButtonProps extends CaptionProps {
  host: RefObject<ComponentRef<typeof Button> | null>;
  clock: SpectrumClock;
  signalRef: RefObject<(() => AquaSignal) | null>;
  colors: { background: string; foreground: string };
  palette?: { primary: string; shade: string; highlight: string };
  activity?: AliaVoiceActivity;
  action: string;
  hint?: string;
  testID?: string;
  style?: ComponentProps<typeof Animated.View>['style'];
  covered: boolean;
  visible: boolean;
  disabled: boolean;
  dark: boolean;
  contextKey?: string;
  suggestion?: AliaButtonSuggestion;
  onPress: (frame: LayoutRectangle | undefined, suggestion: AliaButtonSuggestion | null) => void;
  onLayout: (e: LayoutChangeEvent) => void;
}
