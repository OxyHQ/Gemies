import { act, create, type ReactTestRenderer } from 'react-test-renderer';
import { afterEach, describe, expect, it } from 'vitest';
import { type ThreadNavigation, useThreadNavigation } from '../../src/hooks/useThreadNavigation';
import type { Message } from '../../src/runtime/types';

Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });

const message = (id: string, content: string, role: Message['role'] = 'user'): Message => ({
  id,
  role,
  content,
});
const ROWS = [
  message('q1', 'apples'),
  message('a1', 'about apples', 'assistant'),
  message('q2', 'pears'),
  message('a2', 'apples again', 'assistant'),
];

let renderer: ReactTestRenderer | undefined;
let navigation: ThreadNavigation;

function Probe({ rows, conversationId }: { rows: Message[]; conversationId: string }) {
  navigation = useThreadNavigation(rows, conversationId);
  return null;
}
const render = (rows = ROWS, conversationId = 'c1') =>
  act(() => {
    const tree = <Probe rows={rows} conversationId={conversationId} />;
    if (renderer === undefined) renderer = create(tree);
    else renderer.update(tree);
  });

afterEach(() => {
  act(() => renderer?.unmount());
  renderer = undefined;
});

const where = () => [navigation.highlightedId, navigation.current, navigation.total];

describe('find in the thread', () => {
  it('starts on the newest match and cycles through the others, asking for each', () => {
    render();
    act(() => navigation.openFind());
    act(() => navigation.setQuery('apples'));
    expect(where()).toEqual(['a2', 2, 3]);
    expect(navigation.jump).toEqual({ id: 'a2', request: 1 });

    act(() => navigation.older());
    expect(where()).toEqual(['a1', 1, 3]);
    act(() => navigation.older());
    act(() => navigation.older());
    expect(where()).toEqual(['a2', 2, 3]);
    act(() => navigation.newer());
    expect(where()).toEqual(['q1', 0, 3]);
    expect(navigation.jump).toEqual({ id: 'q1', request: 5 });
  });

  it('moves nowhere for an empty query or one nothing holds', () => {
    render();
    act(() => navigation.openFind());
    act(() => navigation.setQuery(''));
    act(() => navigation.older());
    expect(where()).toEqual([null, -1, 0]);
    act(() => navigation.setQuery('bananas'));
    act(() => navigation.newer());
    expect(where()).toEqual([null, -1, 0]);
    expect(navigation.jump).toBeNull();
  });

  it('stays on its match when a reply streams in, without scrolling again', () => {
    render();
    act(() => navigation.openFind());
    act(() => navigation.setQuery('apples'));
    act(() => navigation.older());
    const asked = navigation.jump;

    render([...ROWS, message('a3', 'more apples', 'assistant')]);

    expect(where()).toEqual(['a1', 1, 4]);
    expect(navigation.jump).toBe(asked);
  });

  it('hands over to the newest match when its own is gone', () => {
    render();
    act(() => navigation.openFind());
    act(() => navigation.setQuery('apples'));
    render(ROWS.slice(0, 2));
    expect(where()).toEqual(['a1', 1, 2]);
  });

  it('marks nothing once closed, and forgets everything in another conversation', () => {
    render();
    act(() => navigation.openFind());
    act(() => navigation.setQuery('apples'));
    act(() => navigation.close());
    expect([navigation.panel, navigation.highlightedId, navigation.query]).toEqual([
      null,
      null,
      '',
    ]);

    act(() => navigation.openFind());
    act(() => navigation.setQuery('pears'));
    render(ROWS, 'c2');
    expect([navigation.panel, navigation.query, navigation.jump]).toEqual([null, '', null]);
  });

  it('asks the field for the caret again when find is asked for while open', () => {
    render();
    act(() => navigation.openFind());
    act(() => navigation.setQuery('apples'));
    act(() => navigation.openFind());
    expect([navigation.focusRequest, navigation.query]).toEqual([2, 'apples']);
  });
});

describe('the list of turns', () => {
  it('jumps to the turn picked, even the same one twice', () => {
    render();
    act(() => navigation.openTurns());
    expect(navigation.turns.map((turn) => turn.id)).toEqual(['q1', 'q2']);
    act(() => navigation.jumpToTurn('q1'));
    expect([navigation.panel, navigation.jump]).toEqual([null, { id: 'q1', request: 1 }]);
    act(() => navigation.openTurns());
    act(() => navigation.jumpToTurn('q1'));
    expect(navigation.jump).toEqual({ id: 'q1', request: 2 });
  });
});
