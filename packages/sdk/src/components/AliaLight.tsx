import { AliaComposeButton } from './AliaComposeButton';
import { resolveBloomColors } from '@oxy.so/bloom/appearance';
import { useTheme, useReducedTransparency, withAlpha } from '@oxy.so/bloom/theme';
import { Button, type ButtonProps } from '@oxy.so/bloom/button';
import { Embed, toElement } from '@oxy.so/bloom-language/core';
import {
  AliaLauncher,
  aliaCaptionInset,
  aliaHandoffWidth,
  aliaLauncherHint,
  aliaLauncherTitle,
  aliaPhraseLimit,
} from './AliaLauncherView.generated';
import { useAppForeground, usePrefersReducedMotion } from '@oxy.so/bloom/hooks';
import type { AliaVoiceCaption } from '../hooks/useAliaVoicePresentation';
import {
  AliaButtonCaption,
  type AliaButtonLayout,
  type AliaCaptionMotion,
  type AliaCaptionSnapshot,
} from './AliaButtonCaption';
import type { CaptionWidth } from './AliaButtonCaption.shared';
import {
  useAliaSuggestions,
  type AliaButtonSuggestion,
  type SubscribeAliaSuggestions,
} from '../hooks/useAliaSuggestions';
import { usePageHeaderActionWidth } from '@oxy.so/bloom/page-header';
import { AliaTriggerButton, useTriggerWidth } from './alia-trigger-width';
import { useScreenVisible } from '@oxy.so/bloom/screen';
import {
  useCallback,
  useEffect,
  useLayoutEffect,
  useMemo,
  memo,
  useRef,
  useState,
  type ComponentRef,
  type RefObject,
} from 'react';
import {
  findNodeHandle,
  Platform,
  StyleSheet,
  View,
  type LayoutChangeEvent,
  type LayoutRectangle,
} from 'react-native';
import type { GemieSheetOrigin } from './GemieChatSheet';
import { aliaVoicePalette } from './alia-voice-palette';
import { AliaAquaSurface } from './AliaAquaSurface';
import { AliaSpectrumSurface, readSpectrumFrame, type SpectrumClock } from './AliaSpectrumSurface';
import type { AliaVoiceActivity, AquaSignal } from './AliaAquaVoice';
export { AliaLightMark } from './AliaLightMark';

type Variant = 'spectrum' | 'aqua';

export const AliaLightSurface = memo(function AliaLightSurface({
  width,
  height,
  animated = false,
  variant = 'spectrum',
  frame,
  clock,
  voiceActivity,
  voicePalette,
  captureSignal,
}: {
  width: number;
  height: number;
  animated?: boolean;
  variant?: Variant;
  frame?: number;
  clock?: SpectrumClock;
  voiceActivity?: AliaVoiceActivity;
  voicePalette?: ReturnType<typeof aliaVoicePalette>;
  captureSignal?: RefObject<(() => AquaSignal) | null>;
}) {
  return variant === 'aqua' ? (
    <AliaAquaSurface
      width={width}
      height={height}
      animated={animated}
      voiceActivity={voiceActivity}
      captureSignal={captureSignal}
      voicePalette={voicePalette}
    />
  ) : (
    <AliaSpectrumSurface
      width={width}
      height={height}
      animated={animated}
      frame={frame}
      clock={clock}
    />
  );
});

const appearance = { material: 'flat', appearance: 'subtle', tone: 'neutral' } as const;

export function useAliaButtonPaint(variant: Variant = 'spectrum') {
  const { colors } = useTheme();
  const opaque = useReducedTransparency();
  return useMemo(() => {
    const pair = resolveBloomColors(colors, appearance.tone, appearance.appearance);
    return {
      background: opaque
        ? pair.background
        : withAlpha(pair.background, variant === 'spectrum' ? 0.68 : 0.82),
      foreground: pair.foreground,
    };
  }, [colors, opaque, variant]);
}

export type { AliaButtonLayout } from './AliaButtonCaption';

export interface AliaTriggerProps
  extends AliaButtonLayout,
    Pick<ButtonProps, 'style' | 'disabled' | 'accessibilityHint' | 'testID' | 'onLayout'> {
  label?: string;
  resumeVoiceLabel?: string;
  /** Short, localized suggestions for the current screen. */
  contextPrompts?: readonly (string | AliaButtonSuggestion)[];
  contextKey?: string;
  subscribeSuggestions?: SubscribeAliaSuggestions;
  /** Reading motion for live voice captions on the minimized web launcher. */
  captionMotion?: AliaCaptionMotion;
  /** Width limit for spoken phrases in a Bloom header, in layout points. Zero keeps the compact button. */
  maxVoiceCaptionWidth?: number;
  userCaptionLabel?: string;
  voiceActivity?: AliaVoiceActivity & { caption?: AliaVoiceCaption };
  onPress: (origin: GemieSheetOrigin, suggestion?: AliaButtonSuggestion) => void;
}

/** A noninteractive copy of Bloom's label for the sheet's shared-element transition. */
export function AliaLightLegend({
  label,
  foreground,
  layout,
}: {
  label: string;
  foreground: string;
  layout?: AliaButtonLayout;
}) {
  return (
    <Button
      {...layout}
      interactive={false}
      aria-hidden
      {...appearance}
      colors={{ background: 'transparent', foreground }}
      style={styles.legend}
      numberOfLines={1}
    >
      {label}
    </Button>
  );
}

export function AliaLightTrigger({
  label = 'Ask Alia',
  resumeVoiceLabel = 'Return to Alia voice',
  contextPrompts,
  contextKey,
  subscribeSuggestions,
  captionMotion,
  maxVoiceCaptionWidth = 240,
  userCaptionLabel = 'You',
  voiceActivity,
  onPress,
  onLayout,
  style,
  disabled,
  ...button
}: AliaTriggerProps) {
  const host = useRef<ComponentRef<typeof Button>>(null);
  const variant: Variant = voiceActivity ? 'aqua' : 'spectrum';
  const paint = useAliaButtonPaint(variant);
  const { foreground } = paint;
  const {
    colors: { primary, tertiary },
    isDark,
  } = useTheme();
  const clock = useRef<SpectrumClock>({ elapsed: 0, started: null }).current;
  const reduced = usePrefersReducedMotion();
  const screenVisible = useScreenVisible();
  const foregroundApp = useAppForeground();
  const [inViewport, setInViewport] = useState(true);
  useEffect(() => {
    if (Platform.OS !== 'web' || !host.current || typeof IntersectionObserver === 'undefined')
      return;
    const observer = new IntersectionObserver(([entry]) => {
      if (entry) setInViewport(entry.isIntersecting);
    });
    observer.observe(host.current as unknown as Element);
    return () => observer.disconnect();
  }, []);
  const [coverOwner, setCoverOwner] = useState<'surface' | 'native'>();
  const covered = coverOwner !== undefined;
  const setCovered = useCallback(
    (active: boolean, owner: 'surface' | 'native') => setCoverOwner(active ? owner : undefined),
    [],
  );
  const [bounds, setBounds] = useState({ width: 0, height: 0 });
  const widthOnPress = useRef<number | undefined>(undefined);
  const [captionWidth, setCaptionWidth] = useState<number | { handoff: number }>();
  const geometry = useRef({ compact: 0, painted: 0, height: 0 });
  const reportCaptionWidth = useCallback((width: CaptionWidth) => {
    if (width === 'handoff') {
      // A handoff is a small contraction from the painted width. A short
      // localized launcher label shouldn't pull a long caption all the way in.
      const { compact, painted, height } = geometry.current;
      setCaptionWidth({ handoff: aliaHandoffWidth(compact, painted, height) });
    } else setCaptionWidth(width);
  }, []);
  const hostStyle = StyleSheet.flatten(style);
  const adapts =
    maxVoiceCaptionWidth > 0 &&
    !disabled &&
    hostStyle?.width == null &&
    hostStyle?.minWidth == null &&
    (hostStyle?.maxWidth == null || typeof hostStyle.maxWidth === 'number');
  const hasVoice = Boolean(voiceActivity);
  const caption = voiceActivity?.caption;
  // Allow custom hosts that supply a transcript but have no live speaker events.
  const activeSpeaker =
    voiceActivity?.speaker !== undefined
      ? voiceActivity.speaker
      : voiceActivity?.speaking
        ? 'assistant'
        : caption?.role;
  const [captionSpeaker, setCaptionSpeaker] = useState<'assistant' | 'user' | null>(null);
  const [lastSpeaker, setLastSpeaker] = useState<'assistant' | 'user'>('assistant');
  useEffect(() => {
    if (activeSpeaker || !hasVoice) setLastSpeaker(activeSpeaker ?? 'assistant');
  }, [activeSpeaker, hasVoice]);
  // Playback may already have handed off while the final words are still on screen.
  const shownSpeaker = (!covered && captionSpeaker) || activeSpeaker || lastSpeaker;
  const voiceAccent = shownSpeaker === 'user' ? tertiary : primary;
  const voicePalette = useMemo(
    () => (hasVoice ? aliaVoicePalette(voiceAccent, isDark) : undefined),
    [hasVoice, voiceAccent, isDark],
  );
  useLayoutEffect(() => {
    if (!hasVoice) {
      setCaptionWidth(undefined);
      setCaptionSpeaker(null);
    }
  }, [hasVoice]);
  const visible = !covered && !disabled && screenVisible && inViewport && foregroundApp;
  const presentation = useAliaSuggestions({
    contextKey,
    prompts: contextPrompts,
    subscribe: subscribeSuggestions,
    enabled: visible && !hasVoice,
  });
  const { suggestion, scope } = presentation;
  const prompt = suggestion && aliaLauncherHint(suggestion.text, suggestion.gemieName);
  const lastPrompt = useRef<{
    scope: typeof scope;
    text: string;
    suggestion: AliaButtonSuggestion;
  }>(undefined);
  useLayoutEffect(() => {
    if (suggestion && prompt) lastPrompt.current = { scope, text: prompt, suggestion };
    else if (lastPrompt.current?.scope !== scope || hasVoice) lastPrompt.current = undefined;
  }, [scope, suggestion, prompt, hasVoice]);
  const hasReading = hasVoice || !!suggestion;
  const available = usePageHeaderActionWidth(
    host,
    adapts && (hasReading || (covered && widthOnPress.current !== undefined)),
  );
  const phraseLimit = aliaPhraseLimit(
    adapts ? available : undefined,
    bounds.height,
    maxVoiceCaptionWidth,
    typeof hostStyle?.maxWidth === 'number' ? hostStyle.maxWidth : undefined,
  );
  // The cap constrains a long sentence. A short one keeps only its reading margins.
  const inset = aliaCaptionInset(bounds.height);
  const spokenWidth =
    typeof captionWidth === 'number'
      ? Math.max(bounds.height, captionWidth + inset * 2)
      : captionWidth?.handoff;
  const requested = covered ? widthOnPress.current : hasReading ? spokenWidth : undefined;
  const target =
    phraseLimit !== undefined && requested !== undefined
      ? Math.min(phraseLimit, requested)
      : undefined;
  const widthStyle = useTriggerWidth(host, target, reduced || covered, bounds.width);
  const [frame, setFrame] = useState<number>();
  const measure = useCallback(
    (event: LayoutChangeEvent) => {
      const { width, height } = event.nativeEvent.layout;
      if (width > 0) {
        geometry.current.painted = width;
        geometry.current.height = height;
        if ((!hasReading && !covered) || !geometry.current.compact)
          geometry.current.compact = width;
      }
      setBounds((last) =>
        last.width === width && last.height === height ? last : { width, height },
      );
      onLayout?.(event);
    },
    [onLayout, hasReading, covered],
  );
  const { size, density } = button;
  const snapshotRef = useRef<(() => AliaCaptionSnapshot) | null>(null);
  const aquaSignal = useRef<(() => AquaSignal) | null>(null);
  const level = voiceActivity?.level;
  const speaking = voiceActivity?.speaking;
  const signal = useMemo(() => ({ level, speaking }), [level, speaking]);
  const hasSurface = !disabled && bounds.width > 0 && bounds.height > 0;
  const hasCaption = visible && hasSurface;
  const track = { ...bounds, size, density, reduced, foreground, snapshotRef };
  const current = useRef({ variant, label, reduced, size, density, paint, voiceAccent, isDark });
  useLayoutEffect(() => {
    current.current = { variant, label, reduced, size, density, paint, voiceAccent, isDark };
  }, [variant, label, reduced, size, density, paint, voiceAccent, isDark]);

  const measureCurrent = useCallback(
    function measureTrigger(receive: (origin: GemieSheetOrigin) => void, frame?: LayoutRectangle) {
      const el = host.current;
      if (!el) return;
      const deliver = (x: number, y: number, width: number, height: number) => {
        const s = current.current;
        receive({
          x,
          y,
          width,
          height,
          variant: s.variant,
          label: s.label,
          caption: snapshotRef.current?.(),
          voiceSignal: s.variant === 'aqua' ? aquaSignal.current?.() : undefined,
          paint: { ...s.paint, voiceAccent: s.voiceAccent, isDark: s.isDark },
          buttonLayout: { size: s.size, density: s.density },
          nativeTag: Platform.OS === 'web' ? undefined : (findNodeHandle(el) ?? undefined),
          spectrumFrame:
            s.variant === 'spectrum' && !s.reduced ? readSpectrumFrame(clock) : undefined,
          readVisibleSpectrumFrame:
            s.variant === 'spectrum' && !s.reduced ? () => readSpectrumFrame(clock) : undefined,
          setCovered,
          measureCurrent: measureTrigger,
        });
      };
      if (frame && frame.width > 0 && frame.height > 0) {
        deliver(frame.x, frame.y, frame.width, frame.height);
      } else if (Platform.OS === 'web') {
        const { left, top, width, height } = (el as unknown as HTMLElement).getBoundingClientRect();
        deliver(left, top, width, height);
      } else {
        el.measureInWindow(deliver);
      }
    },
    [clock, setCovered],
  );
  const activate = (frame?: LayoutRectangle, painted?: AliaButtonSuggestion | null) =>
    measureCurrent((origin) => {
      widthOnPress.current = target === undefined ? undefined : origin.width;
      setFrame(origin.spectrumFrame);
      const last = lastPrompt.current;
      const tapped =
        !hasVoice && last && last.scope === scope && last.text === origin.caption?.prompt
          ? last.suggestion
          : undefined;
      onPress(
        origin,
        hasVoice ? undefined : painted === undefined ? tapped : (painted ?? undefined),
      );
    }, frame);
  if (AliaComposeButton) {
    return (
      <AliaComposeButton
        {...track}
        host={host}
        contextKey={contextKey}
        suggestion={suggestion}
        clock={clock}
        signalRef={aquaSignal}
        colors={paint}
        palette={voicePalette}
        label={label}
        voice={hasVoice}
        caption={caption}
        activity={voiceActivity}
        onCaptionSpeaker={setCaptionSpeaker}
        maxPhraseWidth={phraseLimit}
        onCaptionWidth={phraseLimit === undefined ? undefined : reportCaptionWidth}
        captionMotion={captionMotion}
        userLabel={userCaptionLabel}
        prompt={prompt}
        onPromptRead={presentation.done}
        action={aliaLauncherTitle(hasVoice, label, resumeVoiceLabel)}
        hint={button.accessibilityHint ?? prompt}
        testID={button.testID}
        covered={covered}
        visible={visible}
        dark={isDark}
        disabled={Boolean(disabled)}
        onLayout={measure}
        onPress={activate}
        style={[widthStyle, style, coverOwner === 'surface' && styles.covered]}
      />
    );
  }
  return toElement(
    AliaLauncher({
      hasSurface,
      visible,
      light: () =>
        Embed(
          <View style={styles.lighting} pointerEvents="none" accessible={false} aria-hidden>
            <AliaLightSurface
              {...bounds}
              variant={variant}
              clock={clock}
              animated={visible}
              voiceActivity={signal}
              voicePalette={voicePalette}
              captureSignal={aquaSignal}
              frame={variant === 'spectrum' && covered ? frame : undefined}
            />
          </View>,
        ),
      caption: () =>
        Embed(
          <AliaButtonCaption
            {...track}
            label={label}
            voice={hasVoice}
            caption={caption}
            onCaptionSpeaker={setCaptionSpeaker}
            maxPhraseWidth={phraseLimit}
            onCaptionWidth={phraseLimit === undefined ? undefined : reportCaptionWidth}
            captionMotion={captionMotion}
            userLabel={userCaptionLabel}
            prompt={prompt}
            onPromptRead={presentation.done}
          />,
        ),
      control: (decoration) =>
        Embed((render) => (
          <AliaTriggerButton
            {...button}
            ref={host}
            onLayout={measure}
            colors={paint}
            onPress={() => activate()}
            disabled={disabled}
            {...appearance}
            accessibilityLabel={aliaLauncherTitle(hasVoice, label, resumeVoiceLabel)}
            accessibilityHint={
              button.accessibilityHint ??
              (caption
                ? aliaLauncherHint(
                    caption.text,
                    caption.role === 'user' ? userCaptionLabel : undefined,
                  )
                : prompt)
            }
            textStyle={hasCaption ? styles.covered : undefined}
            aria-hidden={covered || undefined}
            accessibilityElementsHidden={covered}
            importantForAccessibility={covered ? 'no-hide-descendants' : 'auto'}
            numberOfLines={1}
            style={[styles.button, widthStyle, style, coverOwner === 'surface' && styles.covered]}
            decoration={hasSurface ? render(decoration) : undefined}
          >
            {label}
          </AliaTriggerButton>
        )),
    }),
  );
}

const styles = StyleSheet.create({
  button: { overflow: 'visible' },
  // Bloom's decoration slot paints independently of the label, press target and group layout.
  lighting: { ...StyleSheet.absoluteFill, zIndex: -1 },
  legend: { width: '100%', height: '100%' },
  covered: { opacity: 0 },
});
