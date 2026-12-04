export { roundedRectGeometry, roundedRectPoint, type AliaMorphBounds } from './alia-morph-geometry';

/** Fractional frame time is shared by the live launcher and the expanding sheet. */
export const SPECTRUM_ORBIT_MS = 4400;
export const SPECTRUM_FRAME_MS = 50;
export const SPECTRUM_REST_FRAME = 82;
const TAU = 2 * Math.PI;

export interface SpectrumClock {
  elapsed: number;
  started: number | null;
  /** The web compositor can return its presented time between JS frames. */
  presentedElapsed?: () => number;
}

function wrapTurn(turn: number) {
  'worklet';
  return turn - Math.floor(turn);
}

export function spectrumFrameAt(ms: number) {
  'worklet';
  return (Math.max(0, ms) % SPECTRUM_ORBIT_MS) / SPECTRUM_FRAME_MS;
}

export function readSpectrumFrame(clock: SpectrumClock) {
  if (clock.presentedElapsed) return spectrumFrameAt(clock.presentedElapsed());
  const run = clock.started === null ? 0 : Math.max(0, performance.now() - clock.started);
  return spectrumFrameAt(clock.elapsed + run);
}

/** Clockwise arclength, with a smooth change of speed from 0.68× to 1.32×. */
export function spectrumPhase(frame: number) {
  'worklet';
  const t = wrapTurn((frame * SPECTRUM_FRAME_MS) / SPECTRUM_ORBIT_MS);
  return t - (0.32 / TAU) * Math.sin(TAU * t);
}

export function capsuleGeometry(width: number, height: number) {
  const radius = Math.max(0, Math.min(width, height)) / 2;
  const rail = Math.max(0, width - 2 * radius);
  return { radius, rail, perimeter: 2 * rail + TAU * radius };
}

/** Origin is the top-left corner of the button; phase zero is the top-left tangent. */
export function capsulePoint(
  phase: number,
  { radius, rail, perimeter }: ReturnType<typeof capsuleGeometry>,
) {
  'worklet';
  let arc = wrapTurn(phase) * perimeter;
  if (arc < rail) return { x: radius + arc, y: 0, nx: 0, ny: -1 };
  arc -= rail;
  const halfCircle = Math.PI * radius;
  if (radius > 0 && arc < halfCircle) {
    const theta = arc / radius;
    const nx = Math.sin(theta);
    const ny = -Math.cos(theta);
    return { x: rail + radius + radius * nx, y: radius + radius * ny, nx, ny };
  }
  arc -= halfCircle;
  if (arc < rail) return { x: rail + radius - arc, y: 2 * radius, nx: 0, ny: 1 };
  if (radius === 0) return { x: 0, y: 0, nx: 0, ny: -1 };
  const theta = (arc - rail) / radius;
  const nx = -Math.sin(theta);
  const ny = Math.cos(theta);
  return { x: radius + radius * nx, y: radius + radius * ny, nx, ny };
}

/** One broad travelling field. Offsets are signed fractions of the actual perimeter. */
export const SPECTRUM_LIGHT = [
  { offset: -0.3, dark: '#a38ac8', light: '#8872a7', opacity: 0 },
  { offset: -0.22, dark: '#a38ac8', light: '#8872a7', opacity: 0.32 },
  { offset: -0.157, dark: '#d77d99', light: '#bd5e7f', opacity: 0.65 },
  { offset: -0.1, dark: '#e4ac50', light: '#bc872b', opacity: 0.89 },
  { offset: -0.048, dark: '#70c490', light: '#378e63', opacity: 1 },
  { offset: 0, dark: '#45c0cb', light: '#1398a8', opacity: 1 },
  { offset: 0.073, dark: '#569fec', light: '#367ec6', opacity: 0.94 },
  { offset: 0.167, dark: '#829be1', light: '#687fbc', opacity: 0.5 },
  { offset: 0.26, dark: '#829be1', light: '#687fbc', opacity: 0 },
] as const;

/** Signed distance to the rim in button heights. The same light diffuses through the face and into the air. */
export const SPECTRUM_FALLOFF = [
  [-0.5, 0],
  [-0.36, 0.012],
  [-0.25, 0.055],
  [-0.18, 0.105],
  [-0.1, 0.21],
  [-0.055, 0.32],
  [-0.028, 0.44],
  [-0.012, 0.61],
  [0, 0.94],
  [0.018, 0.81],
  [0.055, 0.63],
  [0.11, 0.46],
  [0.19, 0.29],
  [0.29, 0.15],
  [0.41, 0.057],
  [0.57, 0],
] as const;
