import { useTheme } from '@oxy.so/bloom/theme';
import { useId, useMemo } from 'react';
import { View } from 'react-native';
import Animated, {
  useAnimatedProps,
  useDerivedValue,
  type SharedValue,
} from 'react-native-reanimated';
import Svg, { Defs, Ellipse, G, Mask, Path } from 'react-native-svg';
import { LightFieldGradient, lightEllipse, opticalBands } from './AliaLightField';
import { roundedEdgePoint, roundedRectGeometry, type RoundedGeometry } from './alia-morph-geometry';
import type { AliaMorphLightProps } from './alia-morph-light-types';
import {
  SPECTRUM_FALLOFF,
  SPECTRUM_LIGHT,
  SPECTRUM_REST_FRAME,
  spectrumPhase,
} from './alia-spectrum-geometry';
import { aliaVoicePalette, VOICE_RIM_LIGHT } from './alia-voice-palette';

const AnimatedPath = Animated.createAnimatedComponent(Path);
const AnimatedEllipse = Animated.createAnimatedComponent(Ellipse);
const spectrum = opticalBands(SPECTRUM_LIGHT);
const voice = opticalBands(VOICE_RIM_LIGHT);

// The blur is specified in points at the source button's scale, even when the
// sheet grows to hundreds of points. Each nested contour contributes a little
// white alpha. Source-over composition reconstructs the launcher's edge profile.
type ProfileStop = readonly [number, number];
function distanceAtAlpha(side: readonly ProfileStop[], alpha: number) {
  let previous = side[0];
  for (const stop of side) {
    if (previous && stop[1] >= alpha && stop[1] > previous[1]) {
      const mix = (alpha - previous[1]) / (stop[1] - previous[1]);
      return previous[0] + (stop[0] - previous[0]) * mix;
    }
    previous = stop;
  }
  return 0;
}

const inside = SPECTRUM_FALLOFF.filter(([d]) => d <= 0);
const outside = SPECTRUM_FALLOFF.filter(([d]) => d >= 0).reverse();
const peak = Math.max(...SPECTRUM_FALLOFF.map(([, alpha]) => alpha));
const layers = 24;
const coverageAt = (step: number) => peak * (step / layers) ** 1.35;
const haloContours = Array.from({ length: layers }, (_, index) => {
  const previous = coverageAt(index);
  const covered = coverageAt(index + 1);
  const sample = (previous + covered) / 2;
  const inner = distanceAtAlpha(inside, sample);
  const outer = distanceAtAlpha(outside, sample);
  return {
    shift: (inner + outer) / 2,
    width: outer - inner,
    opacity: (covered - previous) / (1 - previous),
  };
});

function rimContour(g: RoundedGeometry, shift: number, pad: number) {
  'worklet';
  const l = pad - shift,
    t = pad - shift;
  const r = g.width + pad + shift,
    b = g.height + pad + shift;
  const tl = Math.max(0, g.tl + shift),
    tr = Math.max(0, g.tr + shift);
  const bl = Math.max(0, g.bl + shift),
    br = Math.max(0, g.br + shift);
  return `M${l + tl} ${t} H${r - tr} A${tr} ${tr} 0 0 1 ${r} ${t + tr} V${b - br} A${br} ${br} 0 0 1 ${r - br} ${b} H${l + bl} A${bl} ${bl} 0 0 1 ${l} ${b - bl} V${t + tl} A${tl} ${tl} 0 0 1 ${l + tl} ${t} Z`;
}

function HaloContour({
  shape,
  pad,
  shift,
  width,
  opacity,
}: {
  shape: SharedValue<RoundedGeometry>;
  pad: number;
  shift: number;
  width: number;
  opacity: number;
}) {
  const props = useAnimatedProps(
    () => ({ d: rimContour(shape.value, shift, pad) }),
    [shape, shift, pad],
  );
  return (
    <AnimatedPath
      animatedProps={props}
      fill="none"
      stroke="white"
      strokeWidth={width}
      strokeOpacity={opacity}
    />
  );
}

interface Band {
  offset: number;
  span: number;
  opacity: number;
  color: string;
}
function RimLight({
  shape,
  phase,
  pad,
  originHeight,
  band,
  fill,
}: {
  shape: SharedValue<RoundedGeometry>;
  phase: SharedValue<number>;
  pad: number;
  originHeight: number;
  band: Band;
  fill: string;
}) {
  const props = useAnimatedProps(() => {
    const g = shape.value;
    const point = roundedEdgePoint(phase.value + band.offset, g);
    const ellipse = lightEllipse(point, band.span * g.perimeter, originHeight);
    return { ...ellipse, cx: ellipse.cx + pad, cy: ellipse.cy + pad };
  }, [shape, phase, pad, originHeight, band]);
  return <AnimatedEllipse animatedProps={props} opacity={band.opacity} fill={fill} />;
}

export function AliaMorphLight({
  geometry,
  originHeight,
  spectrumFrame = SPECTRUM_REST_FRAME,
  variant = 'spectrum',
  isDark,
  voicePalette,
}: AliaMorphLightProps) {
  const theme = useTheme();
  const dark = isDark ?? theme.isDark;
  const bands = useMemo(() => {
    if (variant === 'aqua') {
      const palette = voicePalette ?? aliaVoicePalette(theme.colors.primary, dark);
      return voice.map((band) => ({ ...band, color: palette[band.color] }));
    }
    return spectrum.map((band) => ({ ...band, color: dark ? band.dark : band.light }));
  }, [theme.colors.primary, variant, voicePalette, dark]);
  const shape = useDerivedValue(() => roundedRectGeometry(geometry.value), [geometry]);
  const phase = useDerivedValue(() => {
    if (variant === 'spectrum') return spectrumPhase(spectrumFrame);
    const g = shape.value;
    return g.perimeter > 0 ? (g.top + g.tr * Math.PI * 0.4) / g.perimeter : 0;
  }, [variant, spectrumFrame, shape]);
  const id = `alia-rim-${useId().replace(/[^a-zA-Z0-9_-]/g, '')}`;
  const pad = Math.ceil(originHeight * 0.58);
  return (
    <View
      aria-hidden
      accessible={false}
      pointerEvents="none"
      style={{ position: 'absolute', left: -pad, right: -pad, top: -pad, bottom: -pad }}
    >
      <Svg width="100%" height="100%" aria-hidden>
        <Defs>
          {bands.map((band) => (
            <LightFieldGradient key={band.offset} id={`${id}-${band.offset}`} color={band.color} />
          ))}
          <Mask
            id={id}
            maskType="alpha"
            x={0}
            y={0}
            width="100%"
            height="100%"
            maskUnits="userSpaceOnUse"
          >
            {haloContours.map((layer) => (
              <HaloContour
                key={layer.width}
                shape={shape}
                pad={pad}
                shift={layer.shift * originHeight}
                width={layer.width * originHeight}
                opacity={layer.opacity}
              />
            ))}
          </Mask>
        </Defs>
        <G mask={`url(#${id})`}>
          {bands.map((band) => (
            <RimLight
              key={band.offset}
              shape={shape}
              phase={phase}
              pad={pad}
              originHeight={originHeight}
              band={band}
              fill={`url(#${id}-${band.offset})`}
            />
          ))}
        </G>
      </Svg>
    </View>
  );
}
