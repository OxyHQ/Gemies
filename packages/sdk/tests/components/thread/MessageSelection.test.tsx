import { act, create, type ReactTestRenderer } from 'react-test-renderer';
import { afterEach, expect, it, vi } from 'vitest';
import { useMessageSelection } from '../../../src/components/thread/MessageSelection';
import type { Message } from '../../../src/runtime/types';

const mocks = vi.hoisted(() => ({ copy: vi.fn(async () => true), t: (key: string) => key }));
vi.mock('react-native', () => ({ Platform: { OS: 'web' } }));
vi.mock('@oxy.so/bloom/chat-screen', () => ({ ChatTopToolbar: () => null }));
vi.mock('../../../src/lib/labels', () => ({ useLabels: () => ({ t: mocks.t }) }));
vi.mock('../../../src/lib/clipboard', () => ({ copyText: mocks.copy }));

const row = (id: string): Message => ({ id, role: 'user', content: id });
const question = { messageId: 'old', index: 0, text: 'Question' };
const first = { messageId: 'answer', index: 0, text: 'First bubble' };
const second = { messageId: 'answer', index: 1, text: 'Second bubble' };

Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });
let current: ReturnType<typeof useMessageSelection>;
let renderer: ReactTestRenderer;
const live = [row('answer')];
const history = [row('old')];
function Mount({
  scope,
  earlier = history,
  rows = live,
}: {
  scope: string;
  earlier?: Message[];
  rows?: Message[];
}) {
  current = useMessageSelection(scope, rows, earlier);
  return null;
}
afterEach(() => {
  act(() => renderer.unmount());
  vi.clearAllMocks();
});

it('copies the selected segments in thread order, keeps them on failure, and clears only on success', async () => {
  act(() => {
    renderer = create(<Mount scope="one" />);
  });
  act(() => {
    current.toggle(second);
    current.toggle(question);
    current.toggle(first);
  });
  act(() => renderer.update(<Mount scope="one" earlier={[row('prepended'), ...history]} />));
  expect(current.parts.size).toBe(3);
  mocks.copy.mockResolvedValueOnce(false);
  await act(async () => {
    current.copy?.();
  });
  expect(mocks.copy).toHaveBeenCalledWith('Question\nFirst bubble\nSecond bubble', mocks.t);
  expect(current.parts.size).toBe(3);
  await act(async () => {
    current.copy?.();
  });
  expect(current.parts.size).toBe(0);
});

it('clears a removed row, the final unchecked bubble, and a change of conversation', () => {
  act(() => {
    renderer = create(<Mount scope="one" />);
  });
  act(() => {
    current.toggle(first);
    current.toggle(question);
  });
  act(() => renderer.update(<Mount scope="one" earlier={[]} />));
  expect([...current.parts.values()]).toEqual([first]);
  act(() => current.toggle(first));
  expect(current.parts.size).toBe(0);
  act(() => current.toggle(second));
  act(() => renderer.update(<Mount scope="two" />));
  expect(current.parts.size).toBe(0);
});

it('reuses the history index between taps and orders overlapping messages at their live position', async () => {
  const readId = vi.fn(() => '__proto__');
  const historicCopy: Message = {
    ...row('unused'),
    get id() {
      return readId();
    },
  };
  const earlier = [historicCopy, row('old')];
  const rows = [row('answer'), row('__proto__')];
  const last = { messageId: '__proto__', index: 0, text: 'Last' };
  act(() => {
    renderer = create(<Mount scope="one" earlier={earlier} rows={rows} />);
  });
  act(() => current.toggle(last));
  expect(readId).toHaveBeenCalled();
  readId.mockClear();
  act(() => current.toggle(first));
  act(() => current.toggle(question));
  expect(readId).not.toHaveBeenCalled();
  await act(async () => {
    current.copy?.();
  });
  expect(mocks.copy).toHaveBeenCalledWith('Question\nFirst bubble\nLast', mocks.t);
});
