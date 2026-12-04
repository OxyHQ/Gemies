import { useAppForeground, usePrefersReducedMotion } from '@oxy.so/bloom/hooks';
import { useTheme } from '@oxy.so/bloom/theme';
import { memo, useEffect, useId, useMemo } from 'react';
import { View } from 'react-native';
import Animated, {
  useAnimatedProps,
  useDerivedValue,
  useFrameCallback,
  useSharedValue,
  type SharedValue,
} from 'react-native-reanimated';
import Svg, {
  Defs,
  Ellipse,
  G,
  LinearGradient,
  Mask,
  Path,
  RadialGradient,
  Rect,
  Stop,
} from 'react-native-svg';
import {
  capsuleGeometry,
  capsulePoint,
  readSpectrumFrame,
  spectrumPhase,
  spectrumFrameAt,
  SPECTRUM_LIGHT,
  SPECTRUM_FALLOFF,
  SPECTRUM_REST_FRAME,
  type SpectrumClock,
} from './alia-spectrum-geometry';

import { LightFieldGradient, lightEllipse, opticalBands } from './AliaLightField';

export { readSpectrumFrame };
export type { SpectrumClock };

type Geometry = ReturnType<typeof capsuleGeometry>;
const AnimatedEllipse = Animated.createAnimatedComponent(Ellipse);

const wavelengths = opticalBands(SPECTRUM_LIGHT);
type Wavelength = (typeof wavelengths)[number];

type StopSpec = { offset: number; alpha: number };
function stops(spec: readonly StopSpec[]) {
  return spec.map(({ offset, alpha }) => (
    <Stop key={offset} offset={offset} stopColor="white" stopOpacity={alpha} />
  ));
}

const GlassMask = memo(function GlassMask({
  id,
  geometry,
  pad,
}: {
  id: string;
  geometry: Geometry;
  pad: number;
}) {
  const { radius: r, rail } = geometry;
  const h = 2 * r,
    outer = r + pad;
  const caps = [
    { side: 'left', cx: r, sweep: 0 },
    { side: 'right', cx: r + rail, sweep: 1 },
  ];
  const top = SPECTRUM_FALLOFF.map(([d, alpha]) => ({
    offset: (pad - d * h) / (2 * outer),
    alpha,
  })).reverse();
  const cap = SPECTRUM_FALLOFF.map(([d, alpha]) => ({ offset: (r + d * h) / outer, alpha }));
  return (
    <>
      <LinearGradient
        id={`${id}-rail`}
        x1={0}
        x2={0}
        y1={-pad}
        y2={h + pad}
        gradientUnits="userSpaceOnUse"
      >
        {stops([
          ...top,
          ...top
            .slice(0, -1)
            .reverse()
            .map(({ offset, alpha }) => ({ offset: 1 - offset, alpha })),
        ])}
      </LinearGradient>
      {caps.map(({ cx, side }) => (
        <RadialGradient
          key={side}
          id={`${id}-curve${side}`}
          gradientUnits="userSpaceOnUse"
          cx={cx}
          cy={r}
          r={outer}
        >
          {stops(cap)}
        </RadialGradient>
      ))}
      <Mask
        id={id}
        maskType="alpha"
        maskUnits="userSpaceOnUse"
        x={-pad}
        y={-pad}
        width={rail + h + 2 * pad}
        height={h + 2 * pad}
      >
        {rail > 0 && (
          <Rect x={r} y={-pad} width={rail} height={h + 2 * pad} fill={`url(#${id}-rail)`} />
        )}
        {caps.map(({ cx, side, sweep }) => (
          <Path
            key={side}
            d={`M${cx} ${-pad} a${outer} ${outer} 0 0 ${sweep} 0 ${2 * outer} Z`}
            fill={`url(#${id}-curve${side})`}
          />
        ))}
      </Mask>
    </>
  );
});

function fieldAt(phase: number, light: Wavelength, geometry: Geometry) {
  'worklet';
  const point = capsulePoint(phase + light.offset, geometry);
  return lightEllipse(point, geometry.perimeter * light.span, geometry.radius * 2);
}

function MovingWavelength({
  light,
  phase,
  geometry,
  fill,
}: {
  light: Wavelength;
  phase: SharedValue<number>;
  geometry: Geometry;
  fill: string;
}) {
  const props = useAnimatedProps(
    () => fieldAt(phase.value, light, geometry),
    [phase, light, geometry],
  );
  return <AnimatedEllipse animatedProps={props} opacity={light.opacity} fill={fill} />;
}

export function AliaSpectrumSurface({
  width,
  height,
  animated = false,
  frame: snapshot,
  clock,
}: {
  width: number;
  height: number;
  animated?: boolean;
  frame?: number;
  clock?: SpectrumClock;
}) {
  const { isDark } = useTheme();
  const reduced = usePrefersReducedMotion();
  const foreground = useAppForeground();
  const geometry = useMemo(() => capsuleGeometry(width, height), [width, height]);
  const id = `alia-spectrum-${useId().replace(/[^a-zA-Z0-9_-]/g, '')}`;
  const active = animated && foreground && !reduced && snapshot === undefined;
  const time = useSharedValue(clock?.elapsed ?? 0);
  const phase = useDerivedValue(() => spectrumPhase(spectrumFrameAt(time.value)), [time]);
  const runner = useFrameCallback(({ timeSincePreviousFrame }) => {
    time.value += timeSincePreviousFrame ?? 0;
  }, false);
  useEffect(() => {
    if (!active) return;
    if (clock) {
      time.value = clock.elapsed;
      clock.started = performance.now();
    }
    runner.setActive(true);
    return () => {
      runner.setActive(false);
      if (clock && clock.started !== null) {
        clock.elapsed += Math.max(0, performance.now() - clock.started);
        clock.started = null;
      }
    };
  }, [active, clock, runner, time]);

  if (width <= 0 || height <= 0) return null;
  const pad = Math.ceil(height * 0.58);
  const sceneWidth = width + 2 * pad,
    sceneHeight = height + 2 * pad;
  const still = spectrumPhase(reduced ? SPECTRUM_REST_FRAME : (snapshot ?? SPECTRUM_REST_FRAME));
  return (
    <View
      accessible={false}
      aria-hidden
      pointerEvents="none"
      style={{
        position: 'absolute',
        left: -pad,
        top: -pad,
        width: sceneWidth,
        height: sceneHeight,
      }}
    >
      <Svg
        width={sceneWidth}
        height={sceneHeight}
        viewBox={`${-pad} ${-pad} ${sceneWidth} ${sceneHeight}`}
        aria-hidden
      >
        <Defs>
          <GlassMask id={`${id}-glass`} geometry={geometry} pad={pad} />
          {wavelengths.map((light) => (
            <LightFieldGradient
              key={light.offset}
              id={`${id}-light${light.offset}`}
              color={isDark ? light.dark : light.light}
            />
          ))}
        </Defs>
        <G mask={`url(#${id}-glass)`}>
          {wavelengths.map((light) => {
            const fill = `url(#${id}-light${light.offset})`;
            return active ? (
              <MovingWavelength
                key={light.offset}
                phase={phase}
                geometry={geometry}
                light={light}
                fill={fill}
              />
            ) : (
              <Ellipse
                key={light.offset}
                {...fieldAt(still, light, geometry)}
                opacity={light.opacity}
                fill={fill}
              />
            );
          })}
        </G>
      </Svg>
    </View>
  );
}
