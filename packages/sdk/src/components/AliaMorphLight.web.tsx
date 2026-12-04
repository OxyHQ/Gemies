import { useTheme, withAlpha } from '@oxy.so/bloom/theme';
import { useId, useLayoutEffect, useMemo, useRef } from 'react';
import { spectrumCssField } from './AliaSpectrumSurface.web';
import { roundedRectGeometry, roundedEdgePoint } from './alia-morph-geometry';
import type { AliaMorphLightProps } from './alia-morph-light-types';
import { spectrumPhase, SPECTRUM_REST_FRAME } from './alia-spectrum-geometry';
import { aliaVoicePalette, VOICE_RIM_LIGHT } from './alia-voice-palette';

import { AliaRimMask, updateRimMask } from './AliaRimMask.web';

// Reanimated's DOM mapper IDs are positive. Give concurrent decoration listeners
// their own IDs on the same shared geometry.
let listenerId = 0;

export function AliaMorphLight({
  geometry,
  originHeight,
  spectrumFrame,
  variant,
  isDark: originDark,
  voicePalette,
}: AliaMorphLightProps) {
  const theme = useTheme();
  const dark = originDark ?? theme.isDark;
  const node = useRef<HTMLSpanElement>(null);
  const field = useRef<HTMLSpanElement>(null);
  const pad = Math.ceil(originHeight * 0.58);
  const mask = useRef<SVGMaskElement>(null);
  const maskId = `alia-rim${useId().replace(/[^a-zA-Z0-9_-]/g, '')}`;
  const backgroundImage = useMemo(() => {
    if (variant !== 'aqua') return spectrumCssField[dark ? 'dark' : 'light'];
    const ink = voicePalette ?? aliaVoicePalette(theme.colors.primary, dark);
    const stops = VOICE_RIM_LIGHT.map(
      ({ color, opacity, offset }) =>
        `${withAlpha(ink[color], opacity)} ${(offset + 0.5) * 360}deg`,
    );
    return `conic-gradient(from -180deg, ${stops.join(',')})`;
  }, [variant, dark, theme.colors.primary, voicePalette]);
  useLayoutEffect(() => {
    const maskElement = node.current,
      light = field.current;
    if (!maskElement || !light) return;
    const phase = spectrumPhase(spectrumFrame ?? SPECTRUM_REST_FRAME);
    const apply = (s: typeof geometry.value) => {
      const { width, height } = s;
      if (width <= 0 || height <= 0) return;
      const aspect = width / height;
      const shape = roundedRectGeometry(s);
      updateRimMask(mask.current, shape, originHeight, pad);
      const placement =
        variant === 'aqua' ? (shape.top + 0.4 * Math.PI * shape.tr) / shape.perimeter : phase;
      const pt = roundedEdgePoint(placement, shape);
      const angle =
        (Math.atan2((pt.x - width / 2) / (width / 2), (height / 2 - pt.y) / (height / 2)) * 180) /
        Math.PI;
      const diameter =
        Math.ceil(Math.SQRT2 * Math.max(height + 2 * pad, (width + 2 * pad) / aspect)) + 2;
      light.style.width = light.style.height = `${diameter}px`;
      light.style.transform = `translate(-50%, -50%) scaleX(${aspect}) rotate(${angle}deg)`;
    };
    apply(geometry.value);
    const id = --listenerId;
    geometry.addListener(id, apply);
    return () => geometry.removeListener(id);
  }, [geometry, spectrumFrame, pad, originHeight, variant]);
  return (
    <>
      <AliaRimMask id={maskId} maskRef={mask} />
      <span
        aria-hidden
        ref={node}
        style={{
          position: 'absolute',
          inset: -pad,
          overflow: 'hidden',
          pointerEvents: 'none',
          maskImage: `url(#${maskId})`,
        }}
      >
        <span
          ref={field}
          style={{ position: 'absolute', left: '50%', top: '50%', backgroundImage }}
        />
      </span>
    </>
  );
}
