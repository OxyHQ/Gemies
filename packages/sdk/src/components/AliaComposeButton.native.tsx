import * as appearance from '@oxy.so/bloom/appearance';
import { useTheme } from '@oxy.so/bloom/theme';
import { argb, spectralFields } from './alia-native-optics';
import {
  useCallback,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type ComponentRef,
  type Ref,
} from 'react';
import {
  requireNativeComponent,
  UIManager,
  View,
  type NativeSyntheticEvent,
  type ViewProps,
  type LayoutRectangle,
} from 'react-native';
import Animated, { useAnimatedProps } from 'react-native-reanimated';
import {
  captionPhrase,
  completedWords,
  useCaptionHandoff,
  useReportCaptionWidth,
  useVoicePhrases,
  type AliaCaptionSnapshot,
  type AliaButtonLayout,
} from './AliaButtonCaption.shared';
import { pressedSuggestion, suggestionPageID } from './alia-native-caption-action';
import { aliaLauncherHint } from './AliaLauncherView.generated';
import type { ComposeButtonProps } from './AliaComposeButton.types';

type CaptionEvent = { id: string; text: string };
type SizeEvent = CaptionEvent & { natural: number };
type PressEvent = CaptionEvent & {
  bounds?: LayoutRectangle;
  offset: number;
  frame: number;
  opacity: number;
  breath: number;
  voice: number;
};
interface HostProps extends ViewProps {
  content: string;
  spectrum: string;
  level?: number;
  onAliaSize: (e: NativeSyntheticEvent<SizeEvent>) => void;
  onAliaCompactSize: (e: NativeSyntheticEvent<{ compactWidth: number }>) => void;
  onAliaHandoff: (e: NativeSyntheticEvent<CaptionEvent>) => void;
  onAliaRead: (e: NativeSyntheticEvent<CaptionEvent>) => void;
  onAliaPress: (e: NativeSyntheticEvent<PressEvent>) => void;
}
const Host = UIManager.hasViewManagerConfig('GemieAliaLauncher')
  ? Animated.createAnimatedComponent(requireNativeComponent<HostProps>('GemieAliaLauncher'))
  : null;

const heights = { xs: 24, sm: 32, md: 36, lg: 44 };
const compactHeights = { xs: 24, sm: 26, md: 28, lg: 32 };
const useDensity =
  (
    appearance as typeof appearance & {
      useBloomControlDensity?: (value?: AliaButtonLayout['density']) => AliaButtonLayout['density'];
    }
  ).useBloomControlDensity ?? ((d?: AliaButtonLayout['density']) => d);

function ComposeButton(props: ComposeButtonProps) {
  const { size, density, label, voice, activity, maxPhraseWidth, covered, visible, reduced } =
    props;
  const { colors: themeColors } = useTheme();
  const { size: resolvedSize } = appearance.useBloomAppearance(
    { size: typeof size === 'number' ? 'md' : size },
    { size: 'md', tone: 'neutral' },
  );
  const compact = useDensity(density) === 'compact' && typeof size !== 'number';
  const height =
    typeof size === 'number'
      ? size
      : compact
        ? compactHeights[resolvedSize]
        : heights[resolvedSize];
  const bleed = Math.ceil(height * 0.58);
  const [compactWidth, setCompactWidth] = useState(height);
  const { phrase, markRead } = useVoicePhrases({
    ...props,
    caption: visible && voice ? props.caption : undefined,
  });
  const {
    visible: spoken,
    departing,
    finishDeparture,
  } = useCaptionHandoff(phrase, props.onCaptionSpeaker);
  const prompt = visible && !voice ? props.prompt : undefined;
  const words = useMemo(
    () => (reduced && prompt ? completedWords(prompt, {}) : []),
    [prompt, reduced],
  );
  const [page, setPage] = useState({ prompt, start: 0 });
  const start = page.prompt === prompt ? page.start : 0;
  const capacity =
    ((maxPhraseWidth ?? props.width) - 2 * Math.max(6, Math.round(height * 0.22))) /
    Math.max(10, height * 0.35);
  const section = useMemo(
    () => (words.length ? captionPhrase(words, start, capacity) : undefined),
    [words, start, capacity],
  );
  const text = (voice ? spoken?.text : (section?.text ?? prompt)) ?? label;
  const mode = voice ? (spoken ? 'voice' : 'voiceTitle') : prompt ? 'prompt' : 'title';
  const id =
    voice && spoken
      ? JSON.stringify([spoken.turn, spoken.start])
      : prompt && props.suggestion
        ? suggestionPageID(props.contextKey, props.suggestion, start)
        : mode;
  const reportWidth = useReportCaptionWidth(props.onCaptionWidth);
  const localSnapshot = useRef<AliaCaptionSnapshot | undefined>(undefined);
  useLayoutEffect(() => {
    if (departing) reportWidth('handoff');
    else if (mode === 'title' || mode === 'voiceTitle') reportWidth(undefined);
    localSnapshot.current = { text, scale: 1, ...(prompt ? { prompt } : {}) };
  }, [departing, mode, text, prompt, reportWidth]);
  const { clock, snapshotRef } = props;
  useLayoutEffect(() => {
    if (!snapshotRef) return;
    const read = () => localSnapshot.current ?? { text: label, scale: 1 };
    snapshotRef.current = read;
    return () => {
      if (snapshotRef.current === read) snapshotRef.current = null;
    };
  }, [label, snapshotRef]);
  useEffect(() => {
    if (!visible || voice || reduced) return;
    clock.started = performance.now();
    return () => {
      if (clock.started !== null) clock.elapsed += performance.now() - clock.started;
      clock.started = null;
    };
  }, [visible, voice, reduced, clock]);
  const color = props.palette;
  const payload = useMemo(
    () =>
      JSON.stringify({
        title: label,
        action: props.action,
        text,
        id,
        mode,
        size: resolvedSize,
        compact,
        height,
        limit: maxPhraseWidth ?? 0,
        bleed,
        reduced,
        visible,
        disabled: props.disabled,
        departing,
        paced: props.captionMotion !== 'continuous',
        dark: props.dark,
        speaking: activity?.speaking ?? false,
        surface: argb(themeColors.background),
        foreground: argb(props.colors.foreground),
        primary: argb(color?.primary ?? props.foreground),
        shade: argb(color?.shade ?? props.foreground),
        highlight: argb(color?.highlight ?? props.foreground),
      }),
    [
      label,
      props.action,
      text,
      id,
      mode,
      resolvedSize,
      compact,
      height,
      maxPhraseWidth,
      bleed,
      reduced,
      visible,
      props.disabled,
      departing,
      props.captionMotion,
      props.dark,
      activity?.speaking,
      props.colors,
      themeColors.background,
      props.foreground,
      color,
    ],
  );
  const level = activity?.level;
  const paintAudio = visible && voice && !reduced;
  const animatedProps = useAnimatedProps(
    () => ({ level: paintAudio ? (typeof level === 'number' ? level : (level?.value ?? -1)) : -1 }),
    [paintAudio, level],
  );
  const onSize = useCallback(
    ({ nativeEvent: e }: NativeSyntheticEvent<SizeEvent>) => {
      if (
        e.natural &&
        mode !== 'title' &&
        mode !== 'voiceTitle' &&
        !departing &&
        e.id === id &&
        e.text === text
      )
        reportWidth(e.natural);
    },
    [mode, departing, id, text, reportWidth],
  );
  if (!Host) return null;
  return (
    <Animated.View
      collapsable={false}
      ref={props.host as unknown as Ref<ComponentRef<typeof View>>}
      onLayout={props.onLayout}
      testID={props.testID}
      accessible={false}
      importantForAccessibility={covered ? 'no-hide-descendants' : 'auto'}
      style={[{ alignSelf: 'flex-start', height, overflow: 'visible' }, props.style]}
    >
      <View pointerEvents="none" accessible={false} style={{ width: compactWidth, height }} />
      <Host
        content={payload}
        spectrum={spectralFields[props.dark ? 1 : 0]}
        animatedProps={animatedProps}
        accessibilityHint={props.hint}
        importantForAccessibility={covered ? 'no-hide-descendants' : 'auto'}
        pointerEvents={covered || props.disabled ? 'none' : 'auto'}
        style={{ position: 'absolute', left: -bleed, right: -bleed, top: -bleed, bottom: -bleed }}
        onAliaSize={onSize}
        onAliaCompactSize={({ nativeEvent: e }) => setCompactWidth(e.compactWidth)}
        onAliaRead={({ nativeEvent: e }) => {
          if (e.id !== id || e.text !== text || !visible) return;
          if (voice) {
            if (phrase === spoken) markRead?.();
          } else if (prompt) {
            if (section && section.end < words.length) setPage({ prompt, start: section.end });
            else props.onPromptRead?.();
          }
        }}
        onAliaHandoff={({ nativeEvent: e }) => {
          if (e.id === id && departing) finishDeparture();
        }}
        onAliaPress={({ nativeEvent: e }) => {
          if (covered || props.disabled) return;
          const selected = pressedSuggestion(e.id, props.contextKey);
          localSnapshot.current = {
            text: e.text,
            offset: e.offset,
            scale: 1,
            opacity: e.opacity,
            ...(selected ? { prompt: aliaLauncherHint(selected.text, selected.gemieName) } : {}),
          };
          props.signalRef.current = () => ({ breath: e.breath, voice: e.voice });
          if (!voice) {
            clock.elapsed = e.frame * 50;
            clock.started = visible && !reduced ? performance.now() : null;
          }
          props.onPress(e.bounds, selected ?? null);
        }}
      />
    </Animated.View>
  );
}

export const AliaComposeButton = Host ? ComposeButton : null;
