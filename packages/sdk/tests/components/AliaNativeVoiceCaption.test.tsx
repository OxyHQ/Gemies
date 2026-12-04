import { act, createRef } from 'react';
import { create, type ReactTestInstance, type ReactTestRenderer } from 'react-test-renderer';
import { afterEach, expect, it, vi } from 'vitest';
import { aliaPromptTravel } from '../../src/components/AliaCaptionInkView.generated';
import { AliaNativeIdleCaption } from '../../src/components/AliaNativeIdleCaption';
import type {
  AliaCaptionSnapshot,
  CaptionProps,
} from '../../src/components/AliaButtonCaption.shared';
import {
  AliaNativeCaptionLabel,
  AliaNativeVoiceCaption,
  nativeCaptionJourney,
} from '../../src/components/AliaNativeVoiceCaption';

interface Movement {
  x: number;
  ms: number;
  delay?: number;
  done?: (finished: boolean) => void;
}
const playback = vi.hoisted(() => ({
  sequences: [] as { from: number; steps: Movement[]; moveTo: (x: number) => void }[],
}));

vi.mock('../../src/components/AliaCaptionInk', () => ({ CaptionInk: 'CaptionInk' }));
vi.mock('../../src/components/AliaCaptionViewport', () => ({ AliaCaptionViewport: 'section' }));
vi.mock('@oxy.so/bloom-language/core', () => ({ inlineView: (view: unknown) => view }));
vi.mock('react-native', () => ({
  I18nManager: { isRTL: false },
  ScrollView: 'ScrollView',
  View: 'div',
  StyleSheet: { create: (styles: object) => styles },
}));
vi.mock('react-native-reanimated', async () => {
  const { useRef } = await import('react');
  const fade = { duration: () => fade, delay: () => fade };
  return {
    default: { View: 'AnimatedView' },
    FadeIn: fade,
    FadeOut: fade,
    Easing: { bezier: () => null, inOut: () => null, quad: () => null, linear: () => null },
    useAnimatedStyle: () => ({}),
    useSharedValue: (initial: number) => {
      const position = useRef(initial);
      return useRef({
        get value() {
          return position.current;
        },
        set value(next: number | Movement | Movement[]) {
          if (typeof next === 'number') position.current = next;
          else
            playback.sequences.push({
              from: position.current,
              steps: Array.isArray(next) ? next : [next],
              moveTo: (x: number) => {
                position.current = x;
              },
            });
        },
      }).current;
    },
    withTiming: (x: number, options: { duration: number }, done?: Movement['done']) => ({
      x,
      ms: options.duration,
      done,
    }),
    withDelay: (delay: number, step: Movement) => ({ ...step, delay }),
    withSequence: (...steps: Movement[]) => steps,
    runOnJS: <T,>(fn: T) => fn,
    cancelAnimation: () => {},
  };
});

const props: CaptionProps = {
  label: 'Alia',
  userLabel: 'You',
  width: 100,
  height: 40,
  reduced: false,
  voice: true,
  foreground: 'white',
};
let tree: ReactTestRenderer | undefined;
function required<T>(value: T | null | undefined): T {
  if (value == null) throw new Error('Expected a mounted caption or scheduled animation');
  return value;
}
afterEach(() => {
  if (tree) act(() => tree?.unmount());
  tree = undefined;
  playback.sequences.length = 0;
  vi.useRealTimers();
});

it.each(['continuous', 'paced'] as const)(
  'shows both ends of a long %s phrase in order',
  (mode) => {
    const { from, stops, end } = nativeCaptionJourney(undefined, 100, 260, 40, mode);
    expect(from).toBeGreaterThanOrEqual(100);
    expect(stops[0]).toMatchObject({ x: 8, hold: 420 });
    expect(end + 260).toBe(92);
    expect(stops.at(-1)?.x).toBe(end);
    expect(stops.every((stop, i) => i === 0 || stop.x < (stops[i - 1]?.x ?? Infinity))).toBe(true);
    expect(stops.slice(1, -1).length > 0).toBe(mode === 'paced');
    const continued = nativeCaptionJourney(-83, 100, 310, 40, mode);
    expect(continued.from).toBe(-83);
    expect(continued.stops.every((stop) => stop.x < -83)).toBe(true);
    expect(continued.end + 310).toBe(92);
    expect(nativeCaptionJourney(undefined, 100, 98, 40, mode).end).toBe(1);
  },
);

it('keeps the rail on a growing turn, gives the sheet its exact ink, and reads both speakers to the end', () => {
  const snapshot = createRef<(() => AliaCaptionSnapshot) | null>();
  const reportWidth = vi.fn();
  const reportSpeaker = vi.fn();
  const render = (role: 'user' | 'assistant', text: string, final: boolean) => {
    const element = (
      <AliaNativeVoiceCaption
        {...props}
        snapshotRef={snapshot}
        onCaptionWidth={reportWidth}
        onCaptionSpeaker={reportSpeaker}
        caption={{ id: role, role, text, isFinal: final }}
      />
    );
    act(() => {
      if (tree) tree.update(element);
      else tree = create(element);
    });
  };
  const isVisible = (node: ReactTestInstance) => {
    for (let n: ReactTestInstance | null = node; n; n = n.parent) {
      if (n.props.style?.height === 0 && n.props.style?.opacity === 0) return false;
    }
    return true;
  };
  const measure = (width: number, visible = true) => {
    const view = required(tree).root.find(
      (node) => node.type === 'div' && !!node.props.onLayout && isVisible(node) === visible,
    );
    act(() => view.props.onLayout({ nativeEvent: { layout: { width } } }));
  };
  const text = () =>
    required(tree)
      .root.findAll((node) => node.type === ('CaptionInk' as never) && isVisible(node))
      .map((label) => label.props.text);
  const last = () => required(playback.sequences.at(-1));
  const viewportNode = () => required(tree).root.findByType('section');

  render('user', 'Find a table ', false);
  measure(130.2);
  const original = last();
  const stationaryClip = viewportNode();
  original.moveTo(-14);
  expect(snapshot.current?.()).toMatchObject({ offset: -14, text: 'You · Find a table' });
  expect(reportWidth).toHaveBeenCalledWith(131);

  render('user', 'Find a table near the river.', true);
  measure(210);
  const extended = last();
  expect(extended.from).toBe(-14);
  expect(extended.steps.at(-1)?.delay).toBeGreaterThan(500);
  render('assistant', 'Booked!', true);
  act(() => required(original.steps.at(-1)?.done)(true));
  expect(text()).toEqual(['You · Find a table near the river.']);
  const tail = required(extended.steps.at(-1)).x;
  extended.moveTo(tail);
  const ink = stationaryClip.find(
    (node) => typeof node.type === 'string' && typeof node.props.exiting === 'function',
  );
  const exit = ink.props.exiting({ currentWidth: 210 });
  expect(tail + 210 + exit.animations.transform[0].translateX.x).toBeLessThan(0);
  act(() => required(extended.steps.at(-1)?.done)(true));
  expect(reportSpeaker).toHaveBeenLastCalledWith('user');
  expect(text()).toEqual(['You · Find a table near the river.']);
  expect(reportWidth).toHaveBeenLastCalledWith('handoff');
  const slide = required(playback.sequences.at(-2));
  const fade = last();
  expect(slide.steps[0]).toMatchObject({ x: tail - props.width * 0.55, ms: 140 });
  expect(fade.steps[0]).toMatchObject({ x: 0.25, ms: 140 });
  fade.moveTo(0.45);
  expect(snapshot.current?.()).toMatchObject({ opacity: 0.45 });
  // The new speaker can be measured during the exit without resizing the old line.
  measure(80, false);
  expect(reportWidth).toHaveBeenLastCalledWith('handoff');
  act(() => required(fade.steps[0]?.done)(true));
  expect(reportSpeaker).toHaveBeenLastCalledWith('assistant');
  expect(text()).toEqual(['Booked!']);
  expect(viewportNode()).toBe(stationaryClip);
  expect(reportWidth).toHaveBeenLastCalledWith(80);
  // The new line starts on the first available frame with ink already inside the edge.
  expect(last().from).toBeCloseTo(props.width - props.height * 0.33);
  expect(last().steps[0]).toMatchObject({ x: 10, ms: 180 });
  last().moveTo(29);
  const handoff = required(snapshot.current)();
  act(() =>
    required(tree).update(
      <AliaNativeCaptionLabel {...props} text={handoff.text} staticSnapshot={handoff} />,
    ),
  );
  const viewport = required(tree).root.find((node) => node.type === 'section');
  expect(viewport.props).toMatchObject({ width: props.width, rounded: true });
  const paintedInk = viewport.find((node) => node.props.style?.transform?.[0]?.translateX === 29);
  expect(paintedInk.props.style.opacity).toBe(handoff.opacity);
  expect(handoff.opacity).toBe(0.78);
});

it('groups consecutive clauses from the same speaker without collapsing the capsule', () => {
  const reportWidth = vi.fn();
  act(() => {
    tree = create(
      <AliaNativeVoiceCaption
        {...props}
        onCaptionWidth={reportWidth}
        caption={{ id: 'a', role: 'assistant', text: 'Good. Call me tomorrow.', isFinal: true }}
      />,
    );
  });
  const measure = (width: number) =>
    act(() => {
      const node = required(tree).root.find((node) => node.type === 'div' && !!node.props.onLayout);
      node.props.onLayout({ nativeEvent: { layout: { width } } });
    });
  measure(40);
  const first = required(playback.sequences.at(-1));
  first.moveTo(30);
  act(() => required(first.steps.at(-1)?.done)(true));
  measure(160);
  expect(required(playback.sequences.at(-1)).from).toBe(75);
  expect(reportWidth).not.toHaveBeenCalledWith('handoff');
});

it('uses the still paged caption when reduced motion is enabled', () => {
  vi.useFakeTimers();
  act(() => {
    tree = create(
      <AliaNativeVoiceCaption
        {...props}
        reduced
        caption={{
          role: 'assistant',
          id: 'a',
          text: 'Hello there.',
          isFinal: true,
        }}
      />,
    );
  });
  expect(playback.sequences).toHaveLength(0);
  expect(required(tree).root.findAll((node) => node.type === 'section')).toHaveLength(0);
  expect(JSON.stringify(required(tree).toJSON())).toContain('Hello');
  expect(JSON.stringify(required(tree).toJSON())).not.toContain('Alia ·');
});

it('reads the full native suggestion at both ends and preserves it when opened mid-sentence', () => {
  const prompt = 'How can we compare the venues and choose the best place for our meeting?';
  const reportWidth = vi.fn();
  const read = vi.fn();
  const snapshot = createRef<(() => AliaCaptionSnapshot) | null>();
  const render = (width: number) => {
    const element = (
      <AliaNativeIdleCaption
        {...props}
        voice={false}
        width={width}
        maxPhraseWidth={150}
        prompt={prompt}
        snapshotRef={snapshot}
        onPromptRead={read}
        onCaptionWidth={reportWidth}
      />
    );
    act(() => {
      if (tree) tree.update(element);
      else tree = create(element);
    });
  };
  render(100);
  const measurement = required(tree).root.find(
    (node) => node.type === 'div' && !!node.props.onLayout,
  );
  act(() => measurement.props.onLayout({ nativeEvent: { layout: { width: 420 } } }));
  expect(reportWidth).toHaveBeenLastCalledWith(420);
  const playbackStart = playback.sequences.length;
  const trip = required(playback.sequences.at(-1));
  expect(trip.from).toBe(6);
  expect(trip.steps[0]).toMatchObject({ x: -276, delay: 1300 });
  expect(trip.steps.at(-1)).toMatchObject({ x: -276, delay: 1100 });
  trip.moveTo(-57);
  expect(snapshot.current?.()).toMatchObject({ text: prompt, prompt, offset: -57 });
  render(126);
  expect(playback.sequences.length).toBe(playbackStart);
  expect(read).not.toHaveBeenCalled();
  act(() => trip.steps.at(-1)?.done?.(true));
  expect(read).toHaveBeenCalledTimes(1);
});

it('shares the same uncut reading track in opposite directions and centers short suggestions', () => {
  const ltr = aliaPromptTravel(150, 420, 40, true, false);
  const rtl = aliaPromptTravel(150, 420, 40, true, true);
  expect(rtl.start).toBe(ltr.end);
  expect(rtl.end).toBe(ltr.start);
  expect(ltr.end + 420).toBe(ltr.viewport - ltr.inset);
  const short = aliaPromptTravel(150, 72, 40, true, false);
  expect(short.start).toBe(short.end);
  expect(short.start + 72 / 2).toBe(short.viewport / 2);
});
