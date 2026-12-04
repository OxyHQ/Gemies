import { useTheme } from '@oxy.so/bloom/theme';
import { useMemo } from 'react';
import { Platform, requireNativeComponent, UIManager, type ViewProps } from 'react-native';
import Animated, { useAnimatedProps } from 'react-native-reanimated';
import { AliaMorphLight as Fallback } from './AliaMorphLightFallback';
import { roundedEdgePoint, roundedRectGeometry } from './alia-morph-geometry';
import type { AliaMorphLightProps } from './alia-morph-light-types';
import { spectralFields, voiceField } from './alia-native-optics';
import { spectrumPhase, SPECTRUM_REST_FRAME } from './alia-spectrum-geometry';
import { aliaVoicePalette } from './alia-voice-palette';

type RimProps = ViewProps & { bounds?: number[]; field: string };
const Rim =
  Number(Platform.Version) >= 33 && UIManager.hasViewManagerConfig('GemieAliaRim')
    ? Animated.createAnimatedComponent(requireNativeComponent<RimProps>('GemieAliaRim'))
    : null;

function NativeMorph({
  geometry,
  originHeight,
  spectrumFrame,
  variant,
  isDark,
  voicePalette,
}: AliaMorphLightProps) {
  const theme = useTheme();
  const dark = isDark ?? theme.isDark;
  const pad = Math.ceil(originHeight * 0.58);
  const field = useMemo(
    () =>
      variant === 'aqua'
        ? voiceField(voicePalette ?? aliaVoicePalette(theme.colors.primary, dark))
        : spectralFields[dark ? 1 : 0],
    [variant, voicePalette, theme.colors.primary, dark],
  );
  const phase = spectrumPhase(spectrumFrame ?? SPECTRUM_REST_FRAME);
  const animatedProps = useAnimatedProps(() => {
    const shape = roundedRectGeometry(geometry.value);
    const { width, height, tl, tr, bl, br } = shape;
    const placement =
      variant === 'aqua' && shape.perimeter
        ? (shape.top + 0.4 * Math.PI * tr) / shape.perimeter
        : phase;
    const point = roundedEdgePoint(placement, shape);
    const angle = Math.atan2(
      (2 * point.x) / Math.max(1, width) - 1,
      1 - (2 * point.y) / Math.max(1, height),
    );
    return { bounds: [width, height, tl, tr, bl, br, angle, originHeight, pad] };
  }, [geometry, originHeight, pad, phase, variant]);
  return (
    Rim && (
      <Rim
        accessible={false}
        importantForAccessibility="no-hide-descendants"
        pointerEvents="none"
        field={field}
        animatedProps={animatedProps}
        style={{ position: 'absolute', top: -pad, left: -pad, right: -pad, bottom: -pad }}
      />
    )
  );
}

export const AliaMorphLight = Rim ? NativeMorph : Fallback;
