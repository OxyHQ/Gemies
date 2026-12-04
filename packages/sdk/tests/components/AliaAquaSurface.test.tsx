import type { SharedValue } from 'react-native-reanimated';
import { act, create, type ReactTestRenderer } from 'react-test-renderer';
import { afterEach, expect, it, vi } from 'vitest';
import { AliaAquaSurface } from '../../src/components/AliaAquaSurface';

const activity = vi.hoisted(() => ({
  reduced: false,
  foreground: true,
  platform: 'web',
  dark: false,
  primary: '#8451bf',
  phase: 0,
  stop: vi.fn(),
}));
vi.mock('@oxy.so/bloom/theme', () => ({
  useTheme: () => ({ isDark: activity.dark, colors: { primary: activity.primary } }),
}));
vi.mock('@oxy.so/bloom/hooks', () => ({
  usePrefersReducedMotion: () => activity.reduced,
  useAppForeground: () => activity.foreground,
}));
vi.mock('react-native', () => ({
  StyleSheet: { create: (styles: unknown) => styles },
  Platform: {
    get OS() {
      return activity.platform;
    },
  },
}));
vi.mock('react-native-svg', () => ({
  G: 'G',
  Filter: 'Filter',
  FeGaussianBlur: 'FeGaussianBlur',
  default: 'Svg',
  Defs: 'Defs',
  Path: 'Path',
  Use: 'Use',
  Rect: 'Rect',
  Ellipse: 'Ellipse',
  LinearGradient: 'LinearGradient',
  RadialGradient: 'RadialGradient',
  Stop: 'Stop',
}));
vi.mock('react-native-reanimated', () => ({
  default: { createAnimatedComponent: (element: string) => `Animated${element}` },
  Easing: { linear: (v: number) => v },
  useSharedValue: () => ({
    get value() {
      return activity.phase;
    },
    set value(_ignored: number) {},
  }),
  useAnimatedProps: (read: () => Record<PropertyKey, unknown>) =>
    new Proxy({}, { get: (_, key) => read()[key] }),
  useDerivedValue: (read: () => unknown) => ({
    get value() {
      return read();
    },
  }),
  cancelAnimation: activity.stop,
  withRepeat: (v: number) => v,
  withTiming: (v: number) => v,
}));

let renderer: ReactTestRenderer | undefined;

function show(props: Partial<React.ComponentProps<typeof AliaAquaSurface>>) {
  const tree = <AliaAquaSurface width={144} height={40} {...props} />;
  act(() => {
    if (renderer) renderer.update(tree);
    else renderer = create(tree);
  });
  if (!renderer) throw new Error('No Aqua surface mounted');
  return renderer.root;
}

function lights(level?: number, speaking = false) {
  const tree = show({ animated: true, voiceActivity: { level, speaking } });
  return {
    lip: tree.findByType('AnimatedPath' as never).props.animatedProps,
    crest: tree.findByType('AnimatedEllipse' as never).props.animatedProps,
  };
}

afterEach(() => {
  if (renderer) act(() => renderer?.unmount());
  renderer = undefined;
  activity.reduced = false;
  activity.dark = false;
  activity.primary = '#8451bf';
  activity.foreground = true;
  activity.platform = 'web';
  activity.stop.mockClear();
  activity.phase = 0;
});

it.each([
  [32, 32],
  [92, 32],
  [144, 40],
  [260, 48],
])(
  'uses the measured %d × %d control with semicircular caps and reserves space for light',
  (width, height) => {
    const tree = show({ width, height });
    const rect = tree.findAllByType('Rect' as never).find((node) => node.props.fill);
    expect(rect?.props).toMatchObject({ width, height, rx: height / 2, ry: height / 2 });
    const canvas = tree.findByType('Svg' as never);
    expect(canvas.props.width - width).toBe(canvas.props.height - height);
    expect(canvas.props.width).toBeGreaterThan(width);
    const crest = tree.findByType('Ellipse' as never);
    expect(crest.props.cx).toBeGreaterThan(width - height);
  },
);

it('preserves the host surface under the label and adapts the light to the local theme', () => {
  const paint = () => {
    const tree = show({});
    const wash = tree.findAllByType('LinearGradient' as never)[0];
    const [body, centre] = wash.findAllByType('Stop' as never);
    expect(body.props.stopOpacity).toBeGreaterThan(0);
    expect(centre.props.stopOpacity).toBeLessThan(0.3);
    return centre.props.stopColor;
  };
  const light = paint();
  activity.primary = '#138756';
  expect(paint()).not.toBe(light);
  const crest = renderer?.root.findAllByType('RadialGradient' as never)[0];
  expect(crest?.findAllByType('Stop' as never)[2].props.stopColor).toBe(activity.primary);
  activity.primary = '#8451bf';
  activity.dark = true;
  expect(paint()).not.toBe(light);
});

it('stretches the end and moves its crest around the edge with real voice samples', () => {
  const quiet = lights(0, true);
  const quietOpacity = quiet.crest.opacity;
  const quietCenter = { x: quiet.crest.cx, y: quiet.crest.cy };
  const quietPath = quiet.lip.d;
  activity.phase = 0.4;
  const loud = lights(0.64);
  expect(loud.lip.d).not.toBe(quietPath);
  expect(loud.crest.cx - quietCenter.x).toBeGreaterThan(20);
  expect(loud.crest.cy - quietCenter.y).toBeGreaterThan(10);
  expect(loud.crest.cx).toBeLessThan(144);
  expect(loud.crest.opacity - quietOpacity).toBeGreaterThan(0.45);
  expect(lights(undefined, true).crest.opacity).toBeGreaterThan(lights(0).crest.opacity);
  activity.phase = 0;
  expect(lights(0, true).crest.opacity).toBe(quietOpacity);
  activity.phase = 0.5;
  expect(lights(0).crest.opacity).toBeGreaterThan(quietOpacity);
});

it('reads successive samples from the same session channel without a React update', () => {
  const level = { value: 0 } as SharedValue<number>;
  const tree = show({ animated: true, voiceActivity: { level } });
  const light = tree.findByType('AnimatedEllipse' as never).props.animatedProps;
  const initial = light.opacity;
  level.value = 0.49;
  expect(light.opacity - initial).toBeGreaterThan(0.3);
  level.value = 0;
  expect(light.opacity).toBe(initial);
});

it('builds the soft end from filled native silhouettes on the same live curve', () => {
  activity.platform = 'android';
  const tree = show({ animated: true, voiceActivity: { level: 0.36 } });
  expect(tree.findAllByType('Filter' as never)).toHaveLength(0);
  const curve = tree.findByType('AnimatedPath' as never).props.id;
  const bands = tree.findAllByType('Use' as never);
  expect(bands.length).toBeGreaterThan(1);
  expect(
    bands.every((node) => node.props.href === `#${curve}` && node.props.fill && !node.props.stroke),
  ).toBe(true);
  expect(new Set(bands.map((node) => node.props.transform)).size).toBe(bands.length);
});

it('gives the native gradient parser numeric stop offsets including the intermediate falloff', () => {
  const tree = show({});
  for (const gradient of [
    ...tree.findAllByType('LinearGradient' as never),
    ...tree.findAllByType('RadialGradient' as never),
  ]) {
    const stops = gradient.findAllByType('Stop' as never).map((node) => node.props.offset);
    expect(stops.every(Number.isFinite)).toBe(true);
    expect(stops.some((offset) => offset > 0 && offset < 1)).toBe(true);
  }
});

it('stops the animation when covered, in the background, and for reduced motion', () => {
  const paused = () => {
    expect(renderer?.root.findAllByType('AnimatedEllipse' as never)).toHaveLength(0);
    expect(renderer?.root.findAllByType('AnimatedPath' as never)).toHaveLength(0);
    expect(renderer?.root.findAllByType('Ellipse' as never)).toHaveLength(1);
  };
  lights(1);
  show({ animated: false });
  paused();
  lights(1);
  activity.foreground = false;
  show({ animated: true });
  paused();
  activity.foreground = true;
  lights(1);
  activity.reduced = true;
  show({ animated: true });
  paused();
  expect(activity.stop).toHaveBeenCalledTimes(3);
});

it('freezes the exact voice crest at activation without rerendering on microphone samples', () => {
  const level = { value: 0.25 } as SharedValue<number>;
  const captureSignal: { current: (() => { breath: number; voice: number }) | null } = {
    current: null,
  };
  const live = show({ animated: true, voiceActivity: { level }, captureSignal });
  activity.phase = 0.42;
  level.value = 0.81;
  const pose = captureSignal.current?.();
  expect(pose?.voice).toBeCloseTo(0.9);
  const path = live.findByType('AnimatedPath' as never).props.animatedProps.d;
  const cx = live.findByType('AnimatedEllipse' as never).props.animatedProps.cx;
  level.value = 0.01;
  const frozen = show({ animated: true, frozenSignal: pose });
  expect(captureSignal.current).toBeNull();
  expect(frozen.findByType('Path' as never).props.d).toBe(path);
  expect(frozen.findByType('Ellipse' as never).props.cx).toBe(cx);
});
