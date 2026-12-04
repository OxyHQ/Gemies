import { useAppForeground, usePrefersReducedMotion } from '@oxy.so/bloom/hooks';
import { useTheme } from '@oxy.so/bloom/theme';
import { adoptStyleSheet } from '@oxy.so/bloom/styles';
import { useId, useLayoutEffect, useMemo, type RefObject } from 'react';
import { Platform } from 'react-native';
import Animated, { type SharedValue, useAnimatedProps } from 'react-native-reanimated';
import Svg, {
  Defs,
  Ellipse,
  FeGaussianBlur,
  Filter,
  G,
  LinearGradient,
  Path,
  RadialGradient,
  Rect,
  Stop,
  Use,
} from 'react-native-svg';
import { aliaVoicePalette } from './alia-voice-palette';
import { type AliaVoiceActivity, type AquaSignal, useAquaVoiceSignal } from './AliaAquaVoice';

export type { AliaVoiceActivity, AquaSignal } from './AliaAquaVoice';

interface AquaSurfaceProps {
  width: number;
  height: number;
  animated?: boolean;
  voicePalette?: ReturnType<typeof aliaVoicePalette>;
  captureSignal?: RefObject<(() => AquaSignal) | null>;
  frozenSignal?: AquaSignal;
  voiceActivity?: AliaVoiceActivity;
}

const AnimatedEllipse = Animated.createAnimatedComponent(Ellipse);
const AnimatedPath = Animated.createAnimatedComponent(Path);
const still = { breath: 0, voice: 0 };

// Android's SVG blur allocates a bitmap for every frame. Sample the same soft
// edge with translucent vector fills there. Compute coverage once at module load.
const featherSteps = 18;
const coverage = (position: number) => 0.96 * position * position * (3 - 2 * position);
const androidFeather = Array.from({ length: featherSteps }, (_, index) => {
  const outer = index / featherSteps;
  const inner = (index + 1) / featherSteps;
  const previous = coverage(outer);
  return {
    spread: 0.17 - ((outer + inner) / 2) * 0.32,
    opacity: (coverage(inner) - previous) / (1 - previous),
  };
});

/** Speech pushes the upper shoulder forward while the lower shoulder lags. */
function lipPath(width: number, height: number, { breath, voice }: AquaSignal) {
  'worklet';
  const left = Math.max(0, width - height * 2.2);
  const shoulder = width - height * (0.51 - breath * 0.045 + voice * 0.13);
  const tip = width + height * (-0.041 + breath * 0.037 + voice * 0.13);
  const top = height * (0.069 - breath * 0.05 - voice * 0.119);
  const bottom = height * (0.949 + breath * 0.023 + voice * 0.083);
  const middle = height * (0.51 - breath * 0.047 - voice * 0.076);
  const lowerShoulder = width - height * (0.48 - voice * 0.16);
  return `M ${left} 0
    C ${left + (shoulder - left) * 0.53} 0 ${shoulder - height * 0.22} ${top} ${shoulder} ${top}
    C ${tip - height * 0.14} ${top} ${tip} ${middle - height * 0.24} ${tip} ${middle}
    C ${tip} ${middle + height * 0.25} ${tip - height * 0.12} ${bottom} ${lowerShoulder} ${bottom}
    C ${lowerShoulder - height * 0.27} ${bottom} ${left + (shoulder - left) * 0.47} ${height} ${left} ${height} Z`;
}

/** A broad patch rolls from the top shoulder into the cheek. Its centre stays
 * inside the end it illuminates; the diffuse perimeter spills beyond the button. */
function crestGeometry(width: number, height: number, { breath, voice }: AquaSignal) {
  'worklet';
  const reach = 0.39 * breath + 0.22 * voice;
  return {
    cx: width - height * (0.73 - reach),
    cy: height * (0.14 + 0.28 * breath + 0.14 * voice),
    rx: height * (0.73 - 0.24 * breath + 0.19 * voice),
    ry: height * (0.26 + 0.14 * breath + 0.14 * voice),
    opacity: 0.31 + 0.11 * breath + 0.49 * voice,
  };
}

interface ActiveLightProps {
  width: number;
  height: number;
  signal: SharedValue<AquaSignal>;
}

function MovingLip({ id, width, height, signal }: ActiveLightProps & { id: string }) {
  const animatedProps = useAnimatedProps(
    () => ({ d: lipPath(width, height, signal.value) }),
    [width, height, signal],
  );
  return <AnimatedPath id={id} d={lipPath(width, height, still)} animatedProps={animatedProps} />;
}

function MovingCrest({ fill, width, height, signal }: ActiveLightProps & { fill: string }) {
  const animatedProps = useAnimatedProps(
    () => crestGeometry(width, height, signal.value),
    [width, height, signal],
  );
  return (
    <AnimatedEllipse
      {...crestGeometry(width, height, still)}
      fill={fill}
      animatedProps={animatedProps}
    />
  );
}

function AquaPaint({
  width,
  height,
  signal,
  voicePalette,
  captureSignal,
  frozenSignal = still,
}: AquaSurfaceProps & { signal?: SharedValue<AquaSignal> }) {
  useLayoutEffect(() => {
    if (!captureSignal) return;
    const read = () => ({ ...(signal ? signal.value : frozenSignal) });
    captureSignal.current = read;
    return () => {
      if (captureSignal.current === read) captureSignal.current = null;
    };
  }, [captureSignal, signal, frozenSignal]);
  const { colors, isDark } = useTheme();
  const ink = useMemo(
    () => voicePalette ?? aliaVoicePalette(colors.primary, isDark),
    [voicePalette, colors.primary, isDark],
  );
  useLayoutEffect(() => {
    if (Platform.OS === 'web' && typeof document !== 'undefined') {
      adoptStyleSheet(
        'alia-voice-accent',
        '@media (prefers-reduced-motion: no-preference) { svg[id^="alia-voice-light-"] stop { transition: stop-color 160ms ease-out; } }',
      );
    }
  }, []);
  const id = `aqua${useId().replace(/[^a-zA-Z0-9_-]/g, '')}`;
  const pad = Math.ceil(height * 0.48);
  const canvasWidth = width + pad * 2;
  const canvasHeight = height + pad * 2;
  const geometry = { width, height, rx: height / 2, ry: height / 2 };
  const left = Math.max(0, width - height * 2.2);
  const direction = { gradientUnits: 'userSpaceOnUse' as const, x1: left, y1: 0, x2: width, y2: 0 };
  const crest = `url(#${id}Crest)`;
  const coords = { width, height };
  return (
    <Svg
      id={`alia-voice-light-${id}`}
      width={canvasWidth}
      height={canvasHeight}
      style={{ position: 'absolute', top: -pad, left: -pad }}
      viewBox={`${-pad} ${-pad} ${canvasWidth} ${canvasHeight}`}
      pointerEvents="none"
      accessible={false}
      aria-hidden
    >
      <Defs>
        {Platform.OS !== 'android' && (
          <Filter
            id={`${id}Soft`}
            filterUnits="userSpaceOnUse"
            x={left - pad}
            y={-pad}
            width={width - left + 2 * pad}
            height={canvasHeight}
          >
            <FeGaussianBlur stdDeviation={height * 0.072} />
          </Filter>
        )}
        <LinearGradient id={`${id}Body`} {...direction}>
          <Stop offset={0} stopColor={ink.shade} stopOpacity={ink.bodyOpacity} />
          <Stop offset={0.56} stopColor={ink.shade} stopOpacity={ink.bodyOpacity * 1.16} />
          <Stop offset={1} stopColor={ink.primary} stopOpacity={0} />
        </LinearGradient>
        <LinearGradient id={`${id}Volume`} {...direction}>
          <Stop offset={0} stopColor={ink.shade} stopOpacity={0} />
          <Stop offset={0.24} stopColor={ink.shade} stopOpacity={0.065} />
          <Stop offset={0.53} stopColor={ink.shade} stopOpacity={0.22} />
          <Stop offset={0.76} stopColor={ink.primary} stopOpacity={0.43} />
          <Stop offset={0.9} stopColor={ink.highlight} stopOpacity={0.66} />
          <Stop offset={1} stopColor={ink.highlight} stopOpacity={0.84} />
        </LinearGradient>
        <RadialGradient id={`${id}Crest`} cx="50%" cy="50%" r="50%">
          <Stop offset={0} stopColor={ink.highlight} stopOpacity={0.68} />
          <Stop offset={0.27} stopColor={ink.highlight} stopOpacity={0.56} />
          <Stop offset={0.55} stopColor={ink.primary} stopOpacity={0.29} />
          <Stop offset={0.82} stopColor={ink.primary} stopOpacity={0.052} />
          <Stop offset={1} stopColor={ink.primary} stopOpacity={0} />
        </RadialGradient>
        {signal ? (
          <MovingLip id={`${id}Lip`} {...coords} signal={signal} />
        ) : (
          <Path id={`${id}Lip`} d={lipPath(width, height, frozenSignal)} />
        )}
      </Defs>
      <Rect {...geometry} fill={`url(#${id}Body)`} />
      {Platform.OS === 'android' ? (
        androidFeather.map(({ spread, opacity }) => {
          const sx = 1 + (spread * height) / (width - left);
          const sy = 1 + spread * 1.26;
          return (
            <Use
              key={spread}
              href={`#${id}Lip`}
              transform={`matrix(${sx} 0 0 ${sy} ${left * (1 - sx)} ${(height / 2) * (1 - sy)})`}
              fill={`url(#${id}Volume)`}
              opacity={opacity}
            />
          );
        })
      ) : (
        <G filter={`url(#${id}Soft)`}>
          <Use href={`#${id}Lip`} fill={`url(#${id}Volume)`} />
        </G>
      )}
      {signal ? (
        <MovingCrest {...coords} signal={signal} fill={crest} />
      ) : (
        <Ellipse {...crestGeometry(width, height, frozenSignal)} fill={crest} />
      )}
    </Svg>
  );
}

function LiveAqua({ voiceActivity = {}, ...paint }: AquaSurfaceProps) {
  const signal = useAquaVoiceSignal(voiceActivity);
  return <AquaPaint {...paint} signal={signal} />;
}

export function AliaAquaSurface(props: AquaSurfaceProps) {
  const reduced = usePrefersReducedMotion();
  const foreground = useAppForeground();
  if (props.width <= 0 || props.height <= 0) return null;
  if (!props.frozenSignal && props.animated && !reduced && foreground)
    return <LiveAqua {...props} />;
  return <AquaPaint {...props} />;
}
