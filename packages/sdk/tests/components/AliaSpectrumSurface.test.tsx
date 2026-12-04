import { createElement } from 'react';
import TestRenderer, { act } from 'react-test-renderer';
import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  capsuleGeometry,
  capsulePoint,
  readSpectrumFrame,
  spectrumFrameAt,
  spectrumPhase,
  SPECTRUM_LIGHT,
  SPECTRUM_ORBIT_MS,
  SPECTRUM_REST_FRAME,
} from '../../src/components/alia-spectrum-geometry';

const motion = vi.hoisted(() => ({
  active: vi.fn(),
  reduced: false,
  foreground: true,
  dark: true,
  tick: (_frame: { timeSincePreviousFrame: number }) => {},
}));
vi.mock('@oxy.so/bloom/theme', () => ({ useTheme: () => ({ isDark: motion.dark }) }));
vi.mock('@oxy.so/bloom/hooks', () => ({
  usePrefersReducedMotion: () => motion.reduced,
  useAppForeground: () => motion.foreground,
}));
vi.mock('react-native', () => ({ View: 'View' }));
vi.mock('react-native-reanimated', async () => {
  const { useRef } = await import('react');
  return {
    default: { createAnimatedComponent: (x: unknown) => x },
    useAnimatedProps: (run: () => Record<string, unknown>) =>
      new Proxy({}, { get: (_, key) => run()[String(key)] }),
    useDerivedValue: (run: () => unknown) => ({
      get value() {
        return run();
      },
    }),
    useSharedValue: (value: unknown) => useRef({ value }).current,
    useFrameCallback: (run: typeof motion.tick) => {
      motion.tick = run;
      return useRef({ setActive: motion.active }).current;
    },
  };
});
vi.mock('react-native-svg', () => ({
  default: 'svg',
  Mask: 'mask',
  Ellipse: 'ellipse',
  RadialGradient: 'radialGradient',
  Rect: 'rect',
  Defs: 'defs',
  G: 'g',
  LinearGradient: 'linearGradient',
  Path: 'path',
  Stop: 'stop',
}));
const { AliaSpectrumSurface } = await import('../../src/components/AliaSpectrumSurface');
let renderer: TestRenderer.ReactTestRenderer | undefined;
function show(props: Partial<React.ComponentProps<typeof AliaSpectrumSurface>> = {}) {
  const node = createElement(AliaSpectrumSurface, { width: 130, height: 36, ...props });
  act(() => {
    if (renderer) renderer.update(node);
    else renderer = TestRenderer.create(node);
  });
  if (!renderer) throw new Error('No spectrum surface');
  return renderer.root;
}
function lightPositions(tree: TestRenderer.ReactTestInstance) {
  return tree
    .findAll((n) => n.type === 'ellipse')
    .map(({ props }) => ({
      x: Number(props.animatedProps?.cx ?? props.cx),
      y: Number(props.animatedProps?.cy ?? props.cy),
    }));
}

afterEach(() => {
  if (renderer) act(() => renderer?.unmount());
  renderer = undefined;
  motion.active.mockClear();
  motion.foreground = motion.dark = true;
  motion.reduced = false;
  vi.restoreAllMocks();
});

describe('Spectrum optical field', () => {
  it.each([
    [44, 44],
    [130, 36],
    [154, 44],
  ])('travels both rails and both caps at continuous arc length on a %d × %d button', (w, h) => {
    const geometry = capsuleGeometry(w, h);
    const { radius, rail, perimeter } = geometry;
    const halfCircle = Math.PI * radius;
    expect(perimeter).toBeCloseTo(2 * rail + 2 * halfCircle);
    const landmarks = [
      [0, radius, 0, 0, -1],
      [rail, w - radius, 0, 0, -1],
      [rail + halfCircle / 2, w, radius, 1, 0],
      [rail + halfCircle, w - radius, h, 0, 1],
      [2 * rail + halfCircle, radius, h, 0, 1],
      [2 * rail + 1.5 * halfCircle, 0, radius, -1, 0],
      [perimeter, radius, 0, 0, -1],
    ];
    for (const [distance, x, y, nx, ny] of landmarks) {
      const at = capsulePoint(distance / perimeter, geometry);
      expect(at.x).toBeCloseTo(x, 6);
      expect(at.y).toBeCloseTo(y, 6);
      expect(at.nx).toBeCloseTo(nx, 6);
      expect(at.ny).toBeCloseTo(ny, 6);
    }

    const sampleCount = 320;
    for (let i = 0; i < sampleCount; i++) {
      const at = capsulePoint(i / sampleCount, geometry);
      const next = capsulePoint((i + 1) / sampleCount, geometry);
      const axisX = Math.max(radius, Math.min(w - radius, at.x));
      // On the arcs the chord is marginally shorter than the distance traveled.
      const step = Math.hypot(next.x - at.x, next.y - at.y);
      expect(step / (perimeter / sampleCount)).toBeCloseTo(1, 3);
      expect(at.x - axisX).toBeCloseTo(at.nx * radius, 5);
      expect(at.y - radius).toBeCloseTo(at.ny * radius, 5);
    }
  });

  it('completes each orbit without stopping and eases speed through the loop seam', () => {
    const intervals = 512;
    const phaseAt = (i: number) =>
      spectrumPhase(spectrumFrameAt((i / intervals) * SPECTRUM_ORBIT_MS));
    // Normalize each finite difference by mean speed. Wrap only at the phase seam.
    const speeds = Array.from({ length: intervals }, (_, i) => {
      const step = phaseAt(i + 1) - phaseAt(i);
      return (step < 0 ? step + 1 : step) * intervals;
    });
    expect(speeds.reduce((sum, value) => sum + value, 0) / intervals).toBeCloseTo(1, 8);
    expect(Math.min(...speeds)).toBeGreaterThan(0);
    expect(Math.min(...speeds)).toBeLessThan(0.9);
    expect(Math.max(...speeds)).toBeGreaterThan(1.1);
    const speedChanges = speeds.map((speed, i) => speed - speeds[(i + intervals - 1) % intervals]);
    expect(Math.max(...speedChanges)).toBeGreaterThan(0);
    expect(Math.min(...speedChanges)).toBeLessThan(0);
    expect(Math.max(...speedChanges.map(Math.abs))).toBeLessThan(0.03);
    for (const i of [0, 1, intervals / 4, intervals - 1]) {
      expect(phaseAt(i + intervals)).toBeCloseTo(phaseAt(i), 9);
    }
  });

  it('propagates every wavelength in order along the rim, including across the return', () => {
    const w = 130,
      h = 36;
    const geometry = capsuleGeometry(w, h);
    const tree = show({ width: w, height: h, animated: true });
    const palette = SPECTRUM_LIGHT.filter(({ opacity }) => opacity > 0);
    const initial = lightPositions(tree);
    expect(initial).toHaveLength(palette.length);
    let elapsed = 0;
    for (const delta of [SPECTRUM_ORBIT_MS / 8, SPECTRUM_ORBIT_MS * 0.87, 33]) {
      elapsed += delta;
      motion.tick({ timeSincePreviousFrame: delta });
      const positions = lightPositions(tree);
      const phase = spectrumPhase(spectrumFrameAt(elapsed));
      for (const [i, light] of palette.entries()) {
        const expected = capsulePoint(phase + light.offset, geometry);
        expect(positions[i].x).toBeCloseTo(expected.x, 5);
        expect(positions[i].y).toBeCloseTo(expected.y, 5);
      }
    }
    expect(lightPositions(tree)).not.toEqual(initial);
  });

  it('masks the center completely, feathers the air and refracts at the native SVG edge in both themes', () => {
    const tree = show();
    const rail = tree.find((n) => n.type === 'linearGradient');
    const samples = rail.findAll((n) => n.type === 'stop');
    expect(samples.some((n) => n.props.offset === 0.5 && n.props.stopOpacity === 0)).toBe(true);
    expect(samples[0]?.props.stopOpacity).toBe(0);
    expect(samples.at(-1)?.props.stopOpacity).toBe(0);
    expect(Math.max(...samples.map((n) => n.props.stopOpacity))).toBeGreaterThan(0.85);
    expect(samples.map((n) => n.props.offset)).toEqual(
      samples.map((n) => n.props.offset).sort((a, b) => a - b),
    );
    expect(
      tree.findAll((n) => n.type === 'filter' || n.type === 'image' || n.type === 'canvas'),
    ).toHaveLength(0);
    const colors = () =>
      new Set(renderer?.root.findAll((n) => n.type === 'stop').map(({ props }) => props.stopColor));
    const palette = SPECTRUM_LIGHT.filter(({ opacity }) => opacity > 0);
    const dark = colors();
    for (const stop of palette) expect(dark.has(stop.dark)).toBe(true);
    const positions = lightPositions(tree);
    motion.dark = false;
    const light = show();
    for (const stop of palette) expect(colors().has(stop.light)).toBe(true);
    expect(colors()).not.toEqual(dark);
    expect(lightPositions(light)).toEqual(positions);
  });

  it('runs the same optical clock for the launcher and sheet, pausing elapsed time in the background', () => {
    const now = vi.spyOn(performance, 'now').mockReturnValue(500);
    const clock = { started: null as number | null, elapsed: 118.5 };
    show({ animated: true, clock });
    expect(motion.active).toHaveBeenLastCalledWith(true);
    expect(clock.started).toBe(500);

    now.mockReturnValue(2512.75);
    const elapsed = 118.5 + 2512.75 - 500;
    expect(readSpectrumFrame(clock)).toBe(spectrumFrameAt(elapsed));
    motion.foreground = false;
    show({ animated: true, clock });
    expect(motion.active).toHaveBeenLastCalledWith(false);
    expect(clock).toEqual({ started: null, elapsed });

    now.mockReturnValue(9990);
    expect(readSpectrumFrame(clock)).toBe(spectrumFrameAt(elapsed));
    motion.foreground = true;
    show({ animated: true, clock });
    expect(motion.active).toHaveBeenLastCalledWith(true);
    now.mockReturnValue(10006.25);
    expect(readSpectrumFrame(clock)).toBe(spectrumFrameAt(elapsed + 16.25));
  });

  it('preserves the fractional position at sheet handoff and stays still for reduced motion', () => {
    const elapsed = SPECTRUM_ORBIT_MS * 0.381 + 0.25;
    const clock = { started: 500, elapsed: 0 };
    vi.spyOn(performance, 'now').mockReturnValue(500);
    const tree = show({ animated: true, clock });
    motion.tick({ timeSincePreviousFrame: elapsed });
    vi.mocked(performance.now).mockReturnValue(500 + elapsed);
    const sample = readSpectrumFrame(clock);
    expect(sample).toBe(spectrumFrameAt(elapsed));
    const live = lightPositions(tree);
    expect(live.length).toBeGreaterThan(1);

    const captured = show({ frame: sample, animated: true, clock });
    expect(motion.active).toHaveBeenLastCalledWith(false);
    expect(lightPositions(captured)).toEqual(live);

    motion.active.mockClear();
    motion.reduced = true;
    const reduced = lightPositions(show({ animated: true, clock }));
    expect(lightPositions(show({ frame: sample, animated: true, clock }))).toEqual(reduced);
    motion.reduced = false;
    expect(lightPositions(show({ frame: SPECTRUM_REST_FRAME, clock }))).toEqual(reduced);
    expect(reduced).not.toEqual(live);
    expect(motion.active).not.toHaveBeenCalledWith(true);
  });
});
