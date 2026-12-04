import { useAppForeground, usePrefersReducedMotion } from '@oxy.so/bloom/hooks';
import { useTheme } from '@oxy.so/bloom/theme';
import { useId, useLayoutEffect, useMemo, useRef } from 'react';
import {
  capsuleGeometry,
  capsulePoint,
  spectrumFrameAt,
  spectrumPhase,
  SPECTRUM_LIGHT,
  SPECTRUM_ORBIT_MS,
  SPECTRUM_REST_FRAME,
  type SpectrumClock,
} from './alia-spectrum-geometry';

import { AliaRimMask, updateRimMask } from './AliaRimMask.web';
import { roundedRectGeometry } from './alia-morph-geometry';

export { readSpectrumFrame } from './alia-spectrum-geometry';
export type { SpectrumClock } from './alia-spectrum-geometry';
type Geometry = ReturnType<typeof capsuleGeometry>;

function colorField(theme: 'dark' | 'light') {
  const stops = SPECTRUM_LIGHT.map((stop) => {
    const alpha = Math.round(stop.opacity * 255)
      .toString(16)
      .padStart(2, '0');
    return `${stop[theme]}${alpha} ${(stop.offset + 0.5) * 360}deg`;
  });
  return `conic-gradient(from -180deg, ${stops.join(', ')})`;
}

function rotationAt(phase: number, geometry: Geometry) {
  const { radius, rail } = geometry;
  const halfWidth = radius + rail / 2;
  const { x, y } = capsulePoint(phase, geometry);
  return (Math.atan2((x - halfWidth) / halfWidth, (radius - y) / radius) * 180) / Math.PI;
}

// Bake the mapping from perimeter distance to texture angle on resize. During a
// revolution the compositor interpolates a single transform at the display rate.
const sampleCount = 120;
let orbitPhases: number[] | undefined;
function orbitKeyframes(geometry: Geometry) {
  orbitPhases ??= Array.from({ length: sampleCount + 1 }, (_, i) =>
    spectrumPhase(spectrumFrameAt((i / sampleCount) * SPECTRUM_ORBIT_MS)),
  );
  const frames: Keyframe[] = [];
  let previous = 0;
  let turns = 0;
  for (let i = 0; i <= sampleCount; i++) {
    const offset = i / sampleCount;
    const angle = rotationAt(orbitPhases[i]!, geometry);
    if (i && angle < previous - 180) turns++;
    frames.push({ offset, transform: `rotate(${angle + turns * 360}deg)` });
    previous = angle;
  }
  return frames;
}

export const spectrumCssField = { dark: colorField('dark'), light: colorField('light') };

export function AliaSpectrumSurface({
  width,
  height,
  animated = false,
  frame,
  clock,
}: {
  width: number;
  height: number;
  animated?: boolean;
  frame?: number;
  clock?: SpectrumClock;
}) {
  const foreground = useAppForeground();
  const reduced = usePrefersReducedMotion();
  const { isDark } = useTheme();
  const rotor = useRef<HTMLSpanElement>(null);
  const localClock = useRef<SpectrumClock>({ elapsed: 0, started: null });
  const time = clock ?? localClock.current;
  const geometry = useMemo(() => capsuleGeometry(width, height), [width, height]);
  const pad = Math.ceil(height * 0.58);
  const mask = useRef<SVGMaskElement>(null);
  const maskId = `alia-rim${useId().replace(/[^a-zA-Z0-9_-]/g, '')}`;
  useLayoutEffect(() => {
    const radius = geometry.radius;
    updateRimMask(
      mask.current,
      roundedRectGeometry({ width, height, radius, bottomRadius: radius }),
      height,
      pad,
    );
  }, [geometry, width, height, pad]);
  const active = animated && foreground && !reduced && frame === undefined && geometry.radius > 0;
  const frames = useMemo(() => (active ? orbitKeyframes(geometry) : undefined), [active, geometry]);
  const running = useRef<Animation | null>(null);
  useLayoutEffect(() => {
    if (!active) return;
    return () => {
      if (!running.current) return;
      time.elapsed = time.presentedElapsed?.() ?? time.elapsed;
      delete time.presentedElapsed;
      time.started = null;
      running.current.cancel();
      running.current = null;
    };
  }, [active, time]);
  useLayoutEffect(() => {
    const node = rotor.current;
    if (!node || geometry.radius <= 0) return;
    if (running.current && frames) {
      // Resizing changes the path, but the same orbit keeps its timeline and phase.
      (running.current.effect as KeyframeEffect).setKeyframes(frames);
      return;
    }
    const pose = reduced ? SPECTRUM_REST_FRAME : (frame ?? spectrumFrameAt(time.elapsed));
    node.style.transform = `rotate(${rotationAt(spectrumPhase(pose), geometry)}deg)`;
    if (!frames || !node.animate) return;
    const run = node.animate(frames, {
      duration: SPECTRUM_ORBIT_MS,
      iterations: Infinity,
      easing: 'linear',
    });
    running.current = run;
    // The sheet samples this same clock on press, including between paint frames.
    const start = performance.now();
    const offset = time.elapsed % SPECTRUM_ORBIT_MS;
    const timelineTime = document.timeline?.currentTime;
    if (typeof timelineTime === 'number') run.startTime = timelineTime - offset;
    else run.currentTime = offset;
    const elapsed = time.elapsed;
    time.presentedElapsed = () =>
      typeof run.currentTime === 'number'
        ? elapsed + Math.max(0, run.currentTime - offset)
        : elapsed + Math.max(0, performance.now() - start);
    time.started = start;
  }, [frame, frames, geometry, time, reduced]);

  if (width <= 0 || height <= 0) return null;
  // Equalize the spectral spread on the long sides and the curved ends. The
  // rotating square covers every visible mask pixel at every aspect ratio.
  const diameter = Math.ceil(Math.SQRT2 * (height + 2 * pad)) + 2;
  return (
    <>
      <AliaRimMask id={maskId} maskRef={mask} />
      <span
        aria-hidden
        style={{
          position: 'absolute',
          inset: -pad,
          pointerEvents: 'none',
          overflow: 'hidden',
          maskImage: `url(#${maskId})`,
        }}
      >
        <span
          style={{
            position: 'absolute',
            top: '50%',
            left: '50%',
            transform: `scaleX(${width / height})`,
          }}
        >
          <span
            ref={rotor}
            style={{
              position: 'absolute',
              width: diameter,
              height: diameter,
              left: -diameter / 2,
              top: -diameter / 2,
              backgroundImage: spectrumCssField[isDark ? 'dark' : 'light'],
            }}
          />
        </span>
      </span>
    </>
  );
}
