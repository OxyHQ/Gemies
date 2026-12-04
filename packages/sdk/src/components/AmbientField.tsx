import { memo, useEffect, useId, useRef, useState } from 'react';
import {
  AppState,
  Platform,
  View,
  type LayoutChangeEvent,
  type ViewStyle,
  StyleSheet,
} from 'react-native';
import Animated, {
  cancelAnimation,
  Easing,
  useAnimatedReaction,
  useAnimatedStyle,
  useSharedValue,
  withDelay,
  withRepeat,
  withSequence,
  withTiming,
  type SharedValue,
} from 'react-native-reanimated';
import { usePrefersReducedMotion } from '@oxy.so/bloom/hooks';
import Svg, { Circle, Defs, RadialGradient, Rect, Stop } from 'react-native-svg';
import {
  ENTER_DURATION,
  ENTER_FADE_DURATION,
  ENTER_CURVE,
  EXIT_CURVE,
  PARALLAX_CURVE,
  PARALLAX_DURATION,
  BLOB_OPACITY_LIGHT,
  BLOB_OPACITY_DARK,
  FIELD_BLUR,
  INTENSITY_RAMP,
  EXIT_OPACITY_DURATION,
  EXIT_TRANSFORM_DURATION,
  PULSE_DURATION,
  SHEET_LAYOUT,
  FLOURISHES,
  PALETTES,
  REST_COLOR,
  REST_OPACITY_LIGHT,
  REST_OPACITY_DARK,
  type FloatStop,
  type FlourishConfig,
  type AmbientFieldProps,
} from './ambient-field-shared';
export type { AmbientFieldProps } from './ambient-field-shared';

/**
 * Cross-platform blur. React Native 0.86 types `filter` on `ViewStyle`, but the
 * two platforms take different shapes: a CSS string on web, the filter-function
 * array on native.
 */
function blurStyle(radius: number): ViewStyle {
  return Platform.OS === 'web' ? { filter: `blur(${radius}px)` } : { filter: [{ blur: radius }] };
}

// A 70dp Gaussian contains no detail at this scale. Keep Android's intermediate
// texture small, then let the compositor expand it after blending and blurring.
const ANDROID_FIELD_SCALE = 1 / 8;
const ENTER_EASE = Easing.bezier(...ENTER_CURVE);
const EXIT_EASE = Easing.bezier(...EXIT_CURVE);
const PARALLAX_EASE = Easing.bezier(...PARALLAX_CURVE);

/** Smoothstep, so each float segment eases in and out the way CSS does. */
function smooth(t: number) {
  'worklet';
  return t * t * (3 - 2 * t);
}

/**
 * One ambient blob, in three nested layers: an outer box that enters and comes
 * to rest, a parallax layer that answers the pointer, and an inner circle that
 * carries the endless float and the live amplitude. Keeping them nested means
 * no transform has to know about the others.
 */
function Flourish({
  config,
  gradientId,
  color,
  vw,
  vh,
  vmax,
  centerX,
  centerY,
  rasterScale,
  blobOpacity,
  blend,
  entrance,
  running,
  waveAmplitude,
  pointerX,
  pointerY,
}: {
  config: FlourishConfig;
  gradientId: string;
  color: string;
  vw: number;
  vh: number;
  vmax: number;
  centerX: number;
  centerY: number;
  rasterScale: number;
  blobOpacity: number;
  blend: 'multiply' | 'screen';
  entrance: boolean;
  /** Whether the endless loops tick. See `paused` on {@link AmbientFieldProps}. */
  running: boolean;
  waveAmplitude: SharedValue<number>;
  pointerX: SharedValue<number>;
  pointerY: SharedValue<number>;
}) {
  // Without an entrance the blob is simply already at rest.
  const enter = useSharedValue(entrance ? 0 : 1);
  const fade = useSharedValue(entrance ? 0 : 1);
  const phase = useSharedValue(0);
  const pulse = useSharedValue(0);

  // Starting an animation on mount is imperative by nature: there is no
  // derived-state or event-handler form of "run once, then loop forever".
  useEffect(() => {
    if (!entrance) return;
    enter.value = withDelay(
      config.delay,
      withTiming(1, { duration: ENTER_DURATION, easing: ENTER_EASE }),
    );
    fade.value = withDelay(
      config.delay,
      withTiming(1, { duration: ENTER_FADE_DURATION, easing: ENTER_EASE }),
    );
  }, [enter, fade, entrance, config.delay]);

  /**
   * The two endless loops: started once, stopped while the field is not on
   * show, and resumed where they stopped — the float runs out the rest of its
   * lap and the beat the rest of its swing before looping again, so a field
   * coming back into view does not jump. The entrance is finite and is left
   * to finish.
   */
  const loopsStarted = useRef(false);
  useEffect(() => {
    if (!running) {
      cancelAnimation(phase);
      cancelAnimation(pulse);
      return;
    }
    const lap = withRepeat(
      withTiming(1, { duration: config.fdur, easing: Easing.linear }),
      -1,
      false,
    );
    const beat = (to: number) =>
      withRepeat(
        withTiming(to, { duration: PULSE_DURATION, easing: Easing.inOut(Easing.sin) }),
        -1,
        true,
      );
    if (!loopsStarted.current) {
      loopsStarted.current = true;
      phase.value = withDelay(entrance ? config.delay + ENTER_DURATION : 0, lap);
      pulse.value = beat(1);
      return;
    }
    const at = phase.value;
    // 1 and 0 are the same pose (the origin), so the lap restarts seamlessly.
    phase.value = withSequence(
      withTiming(1, { duration: (1 - at) * config.fdur, easing: Easing.linear }),
      withTiming(0, { duration: 0 }),
      lap,
    );
    pulse.value = withSequence(
      withTiming(1, {
        duration: (1 - pulse.value) * PULSE_DURATION,
        easing: Easing.inOut(Easing.sin),
      }),
      beat(0),
    );
  }, [running, phase, pulse, entrance, config.delay, config.fdur]);

  const size = config.w * vmax;

  const enterStyle = useAnimatedStyle(() => {
    const t = enter.value;
    const amp = waveAmplitude.value;
    return {
      // Live speech brightens the field on top of its resting opacity.
      opacity: Math.min(1, fade.value * blobOpacity * (1 + amp * 0.5)),
      transform: [
        { translateX: (config.sx + (config.rx - config.sx) * t) * vw },
        { translateY: (config.sy + (config.ry - config.sy) * t) * vh },
        { scale: 0.55 + 0.45 * t },
      ],
    };
  });

  const parallaxStyle = useAnimatedStyle(() => ({
    transform: [
      { translateX: pointerX.value * config.px * rasterScale },
      { translateY: pointerY.value * config.py * rasterScale },
    ],
  }));

  const floatStyle = useAnimatedStyle(() => {
    const [a, b] = config.float;
    const p = phase.value;
    // Four stops — origin, a, b, origin — each segment eased like ease-in-out.
    let from: FloatStop = [0, 0, 1];
    let to: FloatStop = a;
    let local = p * 3;
    if (p >= 2 / 3) {
      from = b;
      to = [0, 0, 1];
      local = (p - 2 / 3) * 3;
    } else if (p >= 1 / 3) {
      from = a;
      to = b;
      local = (p - 1 / 3) * 3;
    }
    const e = smooth(local);
    const amp = waveAmplitude.value;
    // Amplitude swells the blob and adds a faster beat than the slow float.
    const ampScale = 1 + amp * (0.3 * config.amp + 0.3 * (pulse.value - 0.5));
    return {
      transform: [
        { translateX: (from[0] + (to[0] - from[0]) * e) * vw },
        { translateY: (from[1] + (to[1] - from[1]) * e) * vh },
        { scale: (from[2] + (to[2] - from[2]) * e) * ampScale },
      ],
    };
  });

  return (
    <Animated.View
      style={[
        {
          position: 'absolute',
          left: centerX - size / 2,
          top: centerY - size / 2,
          width: size,
          height: size,
        },
        enterStyle,
      ]}
    >
      <Animated.View style={[{ width: '100%', height: '100%' }, parallaxStyle]}>
        <Animated.View
          // Blending is what stops three overlapping blobs reading as grey mud.
          style={[{ width: '100%', height: '100%', mixBlendMode: blend }, floatStyle]}
        >
          <Svg width={size} height={size}>
            <Defs>
              {/* An off-centre origin, fading to nothing well inside the circle. */}
              <RadialGradient id={gradientId} cx="35%" cy="35%" r="64%">
                <Stop offset="0%" stopColor={color} stopOpacity={1} />
                <Stop offset="100%" stopColor={color} stopOpacity={0} />
              </RadialGradient>
            </Defs>
            <Circle cx={size / 2} cy={size / 2} r={size / 2} fill={`url(#${gradientId})`} />
          </Svg>
        </Animated.View>
      </Animated.View>
    </Animated.View>
  );
}

/**
 * The ambient background shared by the welcome intro and the chat: three
 * blurred, drifting colour fields over a warm floor glow.
 *
 * It fills its parent, so the caller decides where it sits and what it sits
 * behind. Every animation is driven through shared values and
 * `useAnimatedReaction` rather than mapper-started styles, because
 * mapper-started animations do not tick on reanimated-web.
 *
 * It is decoration: out of the accessibility tree on every platform, and it
 * never takes a touch.
 *
 * **Reduced motion.** Every animation here uses Reanimated's default
 * `ReduceMotion.System`, which with the setting on resolves a timing to its end
 * at once, ends a `withRepeat` after one instant lap and does not start a
 * reversing one at all — so the entrance lands at rest, the float settles at
 * its origin and the beat never runs, with no frame work. What that does not
 * cover is the pointer parallax, which is a direct response rather than an
 * animation: it jumps instead of gliding, so it is switched off here. The
 * response to live audio stays — it is how a call shows it is listening and
 * speaking, not an ornament.
 *
 * **Reduced transparency** has nothing to act on: the field is the backmost
 * layer, nothing is seen THROUGH it, and the translucent surfaces over it are
 * Bloom's, which follow that setting themselves.
 */
export const AmbientField = memo(function AmbientField({
  layout = 'screen',
  waveAmplitude,
  agentState = 'idle',
  intensity = 1,
  isDarkMode = false,
  entrance = false,
  pointerX,
  pointerY,
  exiting = false,
  paused = false,
}: AmbientFieldProps) {
  const fieldId = `ambient-${useId().replace(/[^a-zA-Z0-9]/g, '')}`;
  const [field, setField] = useState({ width: 0, height: 0 });
  const reduceMotion = usePrefersReducedMotion();

  // On web, AppState follows the page's visibility.
  const [inForeground, setInForeground] = useState(AppState.currentState !== 'background');
  useEffect(() => {
    const subscription = AppState.addEventListener('change', (state) => {
      setInForeground(state !== 'background');
    });
    return () => subscription.remove();
  }, []);
  const running = !paused && inForeground;

  // Fallbacks so the hook count never depends on which optional shared values
  // the caller passed.
  const silence = useSharedValue(0);
  const idlePointerX = useSharedValue(0);
  const idlePointerY = useSharedValue(0);
  const amplitude = waveAmplitude ?? silence;
  const px = (reduceMotion ? undefined : pointerX) ?? idlePointerX;
  const py = (reduceMotion ? undefined : pointerY) ?? idlePointerY;

  const intensityRamp = useSharedValue(intensity);
  useAnimatedReaction(
    () => intensity,
    (target, previous) => {
      if (target === previous) return;
      intensityRamp.value = withTiming(target, { duration: INTENSITY_RAMP });
    },
    [intensity],
  );

  const exitOpacity = useSharedValue(0);
  const exitTransform = useSharedValue(0);
  useAnimatedReaction(
    () => exiting,
    (target, previous) => {
      if (target === previous) return;
      const to = target ? 1 : 0;
      exitOpacity.value = withTiming(to, {
        duration: EXIT_OPACITY_DURATION,
        easing: EXIT_EASE,
      });
      exitTransform.value = withTiming(to, {
        duration: EXIT_TRANSFORM_DURATION,
        easing: EXIT_EASE,
      });
    },
    [exiting],
  );

  const handleLayout = (event: LayoutChangeEvent) => {
    const { width, height } = event.nativeEvent.layout;
    setField({ width, height });
  };

  const sheet = layout === 'sheet';
  const vw = (field.width / 100) * (sheet ? SHEET_LAYOUT.spread : 1);
  const vh = field.height / 100;
  const vmax = Math.max(field.width, field.height, sheet ? SHEET_LAYOUT.reference : 0) / 100;
  const shiftX = sheet ? field.width * SHEET_LAYOUT.shift : 0;
  // RenderEffect is available from API 31. Earlier versions draw the gradients
  // without a blur, so retain their full resolution.
  const lowResolution = Platform.OS === 'android' && Number(Platform.Version) >= 31;
  const rasterScale = lowResolution ? ANDROID_FIELD_SCALE : 1;

  const fieldStyle = useAnimatedStyle(() => ({
    // On the way out the field keeps 45% of its opacity, sinking as it goes.
    opacity: intensityRamp.value * (1 - exitOpacity.value * 0.55),
    transform: [
      { translateY: exitTransform.value * 12 * vh },
      { scale: 1 + exitTransform.value * 0.1 },
    ],
  }));

  const restStyle = useAnimatedStyle(() => ({
    opacity: intensityRamp.value * (1 - exitOpacity.value * 0.5),
  }));

  const palette = PALETTES[agentState];

  return (
    <View
      style={styles.field}
      pointerEvents="none"
      // One prop for every platform: react-native-web writes `aria-hidden`, and
      // React Native turns it into `accessibilityElementsHidden` (iOS) and
      // `importantForAccessibility="no-hide-descendants"` (Android).
      aria-hidden
      onLayout={handleLayout}
    >
      {field.width > 0 ? (
        <>
          <Animated.View style={[{ position: 'absolute', inset: 0 }, restStyle]}>
            <Svg width={field.width} height={field.height}>
              <Defs>
                <RadialGradient id={`${fieldId}-rest`} cx="50%" cy="92%" rx="57%" ry="37%">
                  <Stop
                    offset="0%"
                    stopColor={REST_COLOR}
                    stopOpacity={isDarkMode ? REST_OPACITY_DARK : REST_OPACITY_LIGHT}
                  />
                  <Stop offset="70%" stopColor={REST_COLOR} stopOpacity={0} />
                </RadialGradient>
              </Defs>
              <Rect
                x={0}
                y={0}
                width={field.width}
                height={field.height}
                fill={`url(#${fieldId}-rest)`}
              />
            </Svg>
          </Animated.View>

          <Animated.View
            style={[styles.field, !lowResolution && blurStyle(FIELD_BLUR), fieldStyle]}
          >
            <View
              renderToHardwareTextureAndroid={lowResolution}
              style={
                lowResolution
                  ? {
                      position: 'absolute',
                      left: 0,
                      top: 0,
                      width: field.width * rasterScale,
                      height: field.height * rasterScale,
                      transformOrigin: [0, 0, 0],
                      transform: [{ scale: 1 / rasterScale }],
                      filter: [{ blur: FIELD_BLUR * rasterScale }],
                    }
                  : styles.field
              }
            >
              {FLOURISHES.map((config, index) => (
                <Flourish
                  key={config.w}
                  config={config}
                  gradientId={`${fieldId}-flourish-${index}`}
                  color={palette[index] as string}
                  vw={vw * rasterScale}
                  vh={vh * rasterScale}
                  vmax={vmax * rasterScale}
                  centerX={(field.width / 2 + shiftX) * rasterScale}
                  centerY={(field.height / 2) * rasterScale}
                  rasterScale={rasterScale}
                  blobOpacity={isDarkMode ? BLOB_OPACITY_DARK : BLOB_OPACITY_LIGHT}
                  blend={isDarkMode ? 'screen' : 'multiply'}
                  entrance={entrance}
                  running={running}
                  waveAmplitude={amplitude}
                  pointerX={px}
                  pointerY={py}
                />
              ))}
            </View>
          </Animated.View>
        </>
      ) : null}
    </View>
  );
});

export { PARALLAX_DURATION, PARALLAX_EASE };

const styles = StyleSheet.create({
  field: { position: 'absolute', inset: 0 },
});
