import { act, create, type ReactTestRenderer } from 'react-test-renderer';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { useReplyTarget } from '../../../src/components/thread/useReplyTarget';

const preference = vi.hoisted(() => ({ reduced: false }));
vi.mock('@oxy.so/bloom/hooks', () => ({ usePrefersReducedMotion: () => preference.reduced }));
Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });
let renderer: ReactTestRenderer | undefined;
beforeEach(() => {
  vi.useFakeTimers();
  vi.stubGlobal('requestAnimationFrame', (fn: () => void) => setTimeout(fn, 16));
  vi.stubGlobal('cancelAnimationFrame', clearTimeout);
});
afterEach(() => {
  act(() => renderer?.unmount());
  vi.clearAllTimers();
  vi.useRealTimers();
  vi.unstubAllGlobals();
  preference.reduced = false;
});

function open(measuredOffset?: number) {
  const position = { offset: 1400, maxOffset: 1500, awaitingPrepend: false };
  const handle = {
    getScrollPosition: () => position,
    scrollToOffset: vi.fn(),
    scrollToEnd: vi.fn(),
    getScrollView: () => null,
    measureTargetOffset:
      measuredOffset === undefined
        ? undefined
        : vi.fn((_target: unknown, measured: (offset: number) => void) => measured(measuredOffset)),
  };
  const ref = { current: handle };
  const reveal = vi.fn();
  let navigation!: ReturnType<typeof useReplyTarget>;
  function Probe() {
    navigation = useReplyTarget(ref, reveal);
    return null;
  }
  act(() => {
    renderer = create(<Probe />);
  });
  navigation.listRef.current = {} as never;
  const attach = (id: string, y: number) => {
    act(() =>
      navigation.openReply({ messageId: id, segmentIndex: 1, text: id, role: 'assistant' }),
    );
    const callback = navigation.targetProps(id).targetRef;
    if (typeof callback !== 'function') throw Error('Expected a measurable target');
    callback({
      measureLayout: (_: unknown, done: (x: number, y: number) => void) => done(0, y),
    } as never);
  };
  return {
    get nav() {
      return navigation;
    },
    handle,
    position,
    reveal,
    attach,
  };
}
const frames = (ms: number) =>
  act(() => {
    vi.advanceTimersByTime(ms);
  });

it('waits for the prepend and actual arrival before indicating the selected segment', () => {
  const state = open();
  state.position.awaitingPrepend = true;
  state.attach('earlier', 400);
  frames(32);
  expect(state.handle.scrollToOffset).not.toHaveBeenCalled();
  state.position.awaitingPrepend = false;
  frames(32);
  expect(state.handle.scrollToOffset).toHaveBeenCalledWith({ offset: 400, animated: true });
  expect(state.nav.targetProps('earlier').highlightTarget).toBe(false);
  state.position.offset = 400;
  frames(32);
  expect(state.nav.targetProps('earlier')).toMatchObject({
    targetSegment: 1,
    highlightTarget: true,
  });
  expect(state.nav.navigating).toBe(false);
  frames(1200);
  expect(state.nav.targetProps('earlier')).toEqual({});
});

it('supersedes earlier targets and accounts for the bottom of the scroll range', () => {
  const state = open();
  state.attach('a', 100);
  state.attach('b', 2000);
  frames(32);
  expect(state.handle.scrollToOffset.mock.calls).toEqual([[{ offset: 2000, animated: true }]]);
  expect(state.nav.targetProps('a')).toEqual({});
  state.position.offset = state.position.maxOffset;
  frames(32);
  expect(state.nav.targetProps('b').highlightTarget).toBe(true);
});

it('uses the thread viewport and its measured header over the list-relative position', () => {
  const state = open(430);
  state.attach('previous', 970);
  frames(32);
  expect(state.handle.measureTargetOffset).toHaveBeenCalledOnce();
  expect(state.handle.scrollToOffset).toHaveBeenCalledWith({ offset: 430, animated: true });
});

it('scrolls directly under reduced motion and leaves an interrupted gesture where it stopped', () => {
  preference.reduced = true;
  const state = open();
  state.attach('m', 500);
  frames(32);
  expect(state.handle.scrollToOffset).toHaveBeenCalledWith({ offset: 500, animated: false });
  state.position.offset = 750;
  frames(4000);
  expect(state.nav.targetProps('m')).toEqual({});
  expect(state.handle.scrollToOffset).toHaveBeenCalledOnce();
});

it('stops an in-flight native scroll while a newer target is being revealed', () => {
  const state = open();
  state.attach('first', 200);
  frames(32);
  state.position.offset = 900;
  state.attach('second', 700);
  expect(state.handle.scrollToOffset).toHaveBeenLastCalledWith({ offset: 900, animated: false });
  frames(32);
  expect(state.handle.scrollToOffset).toHaveBeenLastCalledWith({ offset: 700, animated: true });
  expect(state.nav.targetProps('first')).toEqual({});
});
