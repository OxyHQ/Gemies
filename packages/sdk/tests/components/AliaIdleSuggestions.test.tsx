import { createRef } from 'react';
import { act, create, type ReactTestRenderer } from 'react-test-renderer';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import {
  AliaButtonCaption,
  type AliaCaptionSnapshot,
  type CaptionProps,
} from '../../src/components/AliaButtonCaption.shared';

vi.mock('../../src/components/AliaCaptionInk', () => ({ CaptionInk: 'CaptionInk' }));
vi.mock('react-native', () => ({
  ScrollView: 'ScrollView',
  View: 'View',
  StyleSheet: { create: (s: object) => s },
}));
vi.mock('react-native-reanimated', () => {
  const effect = { duration: () => effect, delay: () => effect };
  return { default: { View: 'AnimatedView' }, FadeIn: effect, FadeOut: effect };
});

let host: ReactTestRenderer | undefined;
beforeEach(() => vi.useFakeTimers());
afterEach(() => {
  if (host) act(() => host?.unmount());
  host = undefined;
  vi.useRealTimers();
});

function idle() {
  const width = vi.fn(),
    read = vi.fn(),
    snapshot = createRef<(() => AliaCaptionSnapshot) | null>();
  const props: CaptionProps = {
    label: 'Ask Alia',
    voice: false,
    userLabel: 'You',
    width: 74,
    maxPhraseWidth: 140,
    height: 36,
    foreground: 'white',
    reduced: true,
    snapshotRef: snapshot,
    onCaptionWidth: width,
    onPromptRead: read,
  };
  const show = (prompt?: string, bounds = 74) =>
    act(() => {
      const element = <AliaButtonCaption {...props} prompt={prompt} width={bounds} />;
      if (host) host.update(element);
      else host = create(element);
    });
  const label = () => host?.root.findByType('CaptionInk' as never).props.text as string;
  const measure = () => {
    const node = host?.root.findAllByType('View' as never).find((v) => v.props.onLayout);
    if (!node) throw new Error('Missing intrinsic label measurement');
    act(() => node.props.onLayout({ nativeEvent: { layout: { width: label().length * 7 } } }));
  };
  const tick = () =>
    act(() => {
      vi.advanceTimersByTime(4000);
    });
  return { width, read, snapshot, show, label, measure, tick };
}

it('pages the full prompt at the available width and acknowledges only its measured last page', () => {
  const view = idle();
  const prompt =
    'Resume las decisiones de la reunión y prepara una lista de tareas para el equipo.';
  view.show(prompt);
  view.tick();
  expect(view.read).not.toHaveBeenCalled();
  const pages: string[] = [];
  for (let n = 0; n < 12 && !view.read.mock.calls.length; n++) {
    const before = view.label();
    view.show(prompt, 110);
    expect(view.label()).toBe(before);
    pages.push(before);
    view.measure();
    expect(view.snapshot.current?.()).toMatchObject({ prompt, text: before });
    view.tick();
  }
  expect(pages.length).toBeGreaterThan(1);
  expect(pages.join(' ')).toBe(prompt);
  expect(view.read).toHaveBeenCalledTimes(1);
  view.tick();
  expect(view.read).toHaveBeenCalledTimes(1);
  view.show();
  view.measure();
  expect(view.width.mock.calls.at(-1)).toEqual([undefined]);
  expect(view.snapshot.current?.()).not.toHaveProperty('prompt');
});

it('cancels an interrupted suggestion and gives the next short prompt a full reading interval', () => {
  const view = idle();
  view.show('Summarize what changed since our previous conversation.');
  view.measure();
  act(() => {
    vi.advanceTimersByTime(1500);
  });
  view.show('Reply');
  view.measure();
  act(() => {
    vi.advanceTimersByTime(1300);
  });
  expect(view.read).not.toHaveBeenCalled();
  expect(view.snapshot.current?.()).toMatchObject({ prompt: 'Reply', text: 'Reply' });
  view.tick();
  expect(view.read).toHaveBeenCalledTimes(1);
});
