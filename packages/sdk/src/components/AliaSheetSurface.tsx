import {
  BottomSheet,
  type BottomSheetProps,
  type BottomSheetRef,
} from '@oxy.so/bloom/bottom-sheet';
import { forwardRef, useCallback, useMemo, useState } from 'react';
import { StyleSheet } from 'react-native';
import { useTheme } from '@oxy.so/bloom/theme';
import type { AquaSignal } from './AliaAquaVoice';
import { AliaAquaSurface } from './AliaAquaSurface';
import { AliaMorphLight } from './AliaMorphLight';
import { aliaSheetTransition } from './alia-sheet-transition';
import { aliaVoicePalette } from './alia-voice-palette';
import Animated, { useAnimatedStyle } from 'react-native-reanimated';
import { AliaCaptionLabel, type AliaCaptionSnapshot } from './AliaButtonCaption';
import { AliaLightLegend, useAliaButtonPaint, type AliaButtonLayout } from './AliaLight';

export type GemieSheetOrigin = NonNullable<BottomSheetProps['presentationOrigin']> & {
  /** The native view that owns the capsule, without its optical overflow. */
  nativeTag?: number;
  label?: string;
  caption?: AliaCaptionSnapshot;
  buttonLayout?: AliaButtonLayout;
  /** The launching scope may have its own Bloom palette. */
  paint?: {
    background: string;
    foreground: string;
    isDark?: boolean;
    primary?: string;
    voiceAccent?: string;
  };
  variant?: 'spectrum' | 'aqua';
  /** Frame of the spectral light at the moment of activation. */
  spectrumFrame?: number;
  /** Sample the last visible launcher frame when Bloom is ready to replace it. */
  readVisibleSpectrumFrame?: () => number;
  voiceSignal?: AquaSignal;
  /** Re-measure the same trigger after its chat or voice appearance changes. */
  measureCurrent?: (receive: (origin: GemieSheetOrigin) => void) => void;
  /** Keep the trigger in layout and available for focus restoration during the handoff. */
  setCovered?: BottomSheetProps['onPresentationOriginCovered'];
};

type OriginFrame = Parameters<NonNullable<BottomSheetProps['renderPresentationOrigin']>>[0];
type OutlineFrame = Parameters<NonNullable<BottomSheetProps['renderPresentationOutline']>>[0];

function OriginLabel({
  width,
  height,
  progress,
  origin,
  foreground,
}: OriginFrame & { origin: GemieSheetOrigin; foreground: string }) {
  const { caption, label, buttonLayout } = origin;
  const legendStyle = useAnimatedStyle(
    () => ({ opacity: Math.max(0, 1 - progress.value / 0.055) }),
    [progress],
  );
  if (!label) return null;
  return (
    <Animated.View style={[styles.legend, legendStyle]}>
      {caption ? (
        <AliaCaptionLabel
          {...buttonLayout}
          width={width}
          height={height}
          text={caption.text}
          staticScale={caption.scale}
          staticSnapshot={caption}
          reduced
          foreground={foreground}
        />
      ) : (
        <AliaLightLegend label={label} layout={buttonLayout} foreground={foreground} />
      )}
    </Animated.View>
  );
}

function VoiceOutline({
  geometry,
  progress,
  origin,
  palette,
}: OutlineFrame & {
  origin: GemieSheetOrigin;
  palette: ReturnType<typeof aliaVoicePalette>;
}) {
  // Crossfade the exact voice face at its original size into the highlight on
  // the growing right edge, using the sheet clock in both directions.
  const face = useAnimatedStyle(
    () => ({
      opacity: Math.max(0, 1 - progress.value / 0.14),
      top: (geometry.value.height - origin.height) / 2,
    }),
    [progress, geometry, origin.height],
  );
  const outline = useAnimatedStyle(
    () => ({
      opacity: Math.min(1, Math.max(0, progress.value / 0.14)),
    }),
    [progress],
  );
  return (
    <>
      <Animated.View style={[StyleSheet.absoluteFill, outline]}>
        <AliaMorphLight
          geometry={geometry}
          originHeight={origin.height}
          variant="aqua"
          voicePalette={palette}
        />
      </Animated.View>
      <Animated.View
        style={[
          { position: 'absolute', right: 0, width: origin.width, height: origin.height },
          face,
        ]}
      >
        <AliaAquaSurface
          width={origin.width}
          height={origin.height}
          voicePalette={palette}
          frozenSignal={origin.voiceSignal}
        />
      </Animated.View>
    </>
  );
}

function OriginOutline({
  origin,
  spectrumFrame,
  ...frame
}: OutlineFrame & { origin: GemieSheetOrigin; spectrumFrame?: number }) {
  const { geometry } = frame;
  const theme = useTheme();
  const dark = origin.paint?.isDark ?? theme.isDark;
  const accent = origin.paint?.voiceAccent ?? origin.paint?.primary ?? theme.colors.primary;
  const palette = useMemo(
    () => (origin.variant === 'aqua' ? aliaVoicePalette(accent, dark) : undefined),
    [origin.variant, accent, dark],
  );
  return palette ? (
    <VoiceOutline {...frame} origin={origin} palette={palette} />
  ) : (
    <AliaMorphLight
      geometry={geometry}
      originHeight={origin.height}
      isDark={dark}
      spectrumFrame={spectrumFrame}
    />
  );
}

const styles = StyleSheet.create({
  legend: { ...StyleSheet.absoluteFill, justifyContent: 'center' },
});

/** Alia uses the same modal, gestures and keyboard handling as the other chat sheets. */
export const AliaSheetSurface = forwardRef<
  BottomSheetRef,
  Omit<BottomSheetProps, 'presentationOrigin'> & {
    presentationOrigin?: GemieSheetOrigin;
  }
>(function AliaSheetSurface({ presentationOrigin, ...props }, ref) {
  const fallback = useAliaButtonPaint(presentationOrigin?.variant);
  const paint = presentationOrigin?.paint ?? fallback;
  const [handoff, setHandoff] = useState<{ origin: GemieSheetOrigin; frame: number }>();
  const onCover = useCallback<NonNullable<BottomSheetProps['onPresentationOriginCovered']>>(
    (covered, owner) => {
      if (covered && owner === 'surface' && presentationOrigin) {
        const frame = presentationOrigin.readVisibleSpectrumFrame?.();
        if (frame !== undefined) setHandoff({ origin: presentationOrigin, frame });
      }
      presentationOrigin?.setCovered?.(covered, owner);
    },
    [presentationOrigin],
  );
  const spectrumFrame =
    handoff && handoff.origin === presentationOrigin
      ? handoff.frame
      : presentationOrigin?.spectrumFrame;
  const renderOrigin = useCallback(
    (frame: OriginFrame) =>
      presentationOrigin && (
        <OriginLabel {...frame} origin={presentationOrigin} foreground={paint.foreground} />
      ),
    [presentationOrigin, paint],
  );
  const renderOutline = useCallback(
    (frame: OutlineFrame) =>
      presentationOrigin && (
        <OriginOutline {...frame} origin={presentationOrigin} spectrumFrame={spectrumFrame} />
      ),
    [presentationOrigin, spectrumFrame],
  );
  const rect = useMemo(() => {
    if (!presentationOrigin) return undefined;
    const { x, y, width, height } = presentationOrigin;
    return { x, y, width, height };
  }, [presentationOrigin]);
  return (
    <BottomSheet
      {...props}
      ref={ref}
      presentationTransition={aliaSheetTransition}
      presentationOrigin={rect}
      presentationOriginNativeTag={presentationOrigin?.nativeTag}
      onPresentationOriginCovered={onCover}
      measurePresentationOrigin={presentationOrigin?.measureCurrent}
      presentationOriginFill={presentationOrigin ? paint.background : undefined}
      renderPresentationOrigin={renderOrigin}
      renderPresentationOutline={renderOutline}
    />
  );
});
