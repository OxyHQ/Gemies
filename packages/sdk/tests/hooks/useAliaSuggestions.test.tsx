import { act, create, type ReactTestRenderer } from 'react-test-renderer';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import {
  useAliaSuggestions,
  type AliaSuggestionEvent,
  type SubscribeAliaSuggestions,
} from '../../src/hooks/useAliaSuggestions';

type Options = Parameters<typeof useAliaSuggestions>[0];
let renderer: ReactTestRenderer | undefined;
let shown: ReturnType<typeof useAliaSuggestions>;

function Harness(props: Options) {
  shown = useAliaSuggestions(props);
  return null;
}

function render(options: Partial<Options>) {
  const tree = <Harness enabled {...options} />;
  act(() => {
    if (renderer) renderer.update(tree);
    else renderer = create(tree);
  });
}
function wait(ms: number) {
  act(() => {
    vi.advanceTimersByTime(ms);
  });
}
beforeEach(() => {
  vi.useFakeTimers();
});
afterEach(() => {
  act(() => renderer?.unmount());
  renderer = undefined;
  vi.useRealTimers();
});

it('opens on the launcher label, waits until the whole line is read, and rests between suggestions', () => {
  render({ prompts: ['  My week ', ' ', 'My notes'] });
  wait(3000);
  render({ prompts: ['My week', 'My notes'] });
  wait(2499);
  expect(shown.suggestion).toBeUndefined();
  wait(1);
  expect(shown.suggestion?.text).toBe('My week');
  const oldDone = shown.done;
  if (!oldDone) throw new Error('No suggestion to finish');
  wait(20000);
  expect(shown.suggestion?.text).toBe('My week');
  void act(oldDone);
  wait(5500);
  expect(shown.suggestion?.text).toBe('My notes');
  void act(oldDone);
  expect(shown.suggestion?.text).toBe('My notes');
  void act(() => shown.done?.());
  wait(5500);
  expect(shown.suggestion?.text).toBe('My week');
});

it('finishes the current suggestion before presenting completed messages with their author and draft', () => {
  let emit!: (e: AliaSuggestionEvent) => void;
  const subscribe: SubscribeAliaSuggestions = (_, receive) => {
    emit = receive;
    return () => {};
  };
  render({ prompts: ['Their photos'], contextKey: 'profile', subscribe });
  wait(5500);
  const send = (event: AliaSuggestionEvent) => act(() => emit(event));
  const key = { id: '1', contextKey: 'profile' };
  send({ ...key, type: 'delta', delta: 'Ask about ', gemieName: 'Mira' });
  send({ ...key, type: 'delta', delta: 'the series?' });
  send({ ...key, type: 'done', draft: 'Write to Noa about her series.' });
  send({ ...key, type: 'done' });
  expect(shown.suggestion?.text).toBe('Their photos');
  void act(() => shown.done?.());
  wait(1000);
  expect(shown.suggestion).toEqual({
    text: 'Ask about the series?',
    gemieName: 'Mira',
    draft: 'Write to Noa about her series.',
  });
});

it('drops canceled fragments, late events from an old screen, and messages received after cleanup', () => {
  const listeners: Array<(event: AliaSuggestionEvent) => void> = [];
  const off = vi.fn();
  const subscribe: SubscribeAliaSuggestions = (_, fn) => {
    listeners.push(fn);
    return off;
  };
  render({ contextKey: 'profile', subscribe });
  wait(5500);
  const [original] = listeners;
  if (!original) throw new Error('Missing profile subscription');
  act(() => original({ contextKey: 'profile', id: 'old', type: 'delta', delta: 'Profile' }));
  render({ contextKey: 'menu', subscribe });
  expect(off).toHaveBeenCalledOnce();
  const menu = listeners[1];
  if (!menu) throw new Error('Missing menu subscription');
  wait(5500);
  act(() => {
    const key = { contextKey: 'menu', id: 'discard' };
    original({ contextKey: 'profile', id: 'old', type: 'done' });
    menu({ ...key, type: 'delta', delta: 'Old dish' });
    menu({ ...key, type: 'cancel' });
    menu({ ...key, type: 'done' });
    menu({ contextKey: 'profile', id: 'wrong', type: 'delta', delta: 'Wrong' });
    menu({ contextKey: 'profile', id: 'wrong', type: 'done' });
  });
  expect(shown.suggestion).toBeUndefined();
  render({ enabled: false, contextKey: 'menu', subscribe });
  expect(off).toHaveBeenCalledTimes(2);
  expect(vi.getTimerCount()).toBe(0);
  render({ prompts: [' '], enabled: true });
  expect(vi.getTimerCount()).toBe(0);
});
