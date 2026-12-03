import type React from 'react';
import { act, create, type ReactTestRenderer } from 'react-test-renderer';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { ThreadNavigation } from '../../../src/hooks/useThreadNavigation';

/** The find bar, the list of turns and the follow-up line: what each says and what a press does. */

vi.mock('react-native', async () => ({
  ...(await import('../../support/style-stubs')).reactNativeStyles,
  View: 'View',
  ScrollView: 'ScrollView',
}));
for (const icon of [
  'RiArrowDownSLine',
  'RiArrowUpSLine',
  'RiCloseLine',
  'RiListUnordered',
  'RiTimeLine',
]) {
  vi.doMock(`@oxy.so/bloom/icons/${icon}`, () => ({ [icon]: () => null }));
}
vi.mock('@oxy.so/bloom/ai-chat', () => ({ useAiChatChromeInsets: () => ({ top: 40 }) }));
vi.mock('@oxy.so/bloom/button', async () => {
  const ReactModule = await import('react');
  return {
    Button: ({ children, ...props }: React.PropsWithChildren<Record<string, unknown>>) =>
      ReactModule.createElement('Button', props, children),
  };
});
vi.mock('@oxy.so/bloom/card', () => ({
  Card: ({ children }: React.PropsWithChildren) => children,
  CardBody: ({ children }: React.PropsWithChildren) => children,
}));
vi.mock('@oxy.so/bloom/typography', () => ({ Muted: 'Muted' }));
vi.mock('@oxy.so/bloom/search', async () => {
  const ReactModule = await import('react');
  return {
    Search: (props: Record<string, unknown>) => ReactModule.createElement('Input', props),
  };
});
vi.mock('@oxy.so/bloom/list', async () => {
  const ReactModule = await import('react');
  return {
    ListItem: (props: Record<string, unknown>) => ReactModule.createElement('Item', props),
  };
});
vi.mock('../../../src/lib/labels', () => ({
  useLabels: () => ({
    t: (name: string, params?: Record<string, unknown>) =>
      params === undefined ? name : `${name} ${JSON.stringify(params)}`,
  }),
}));

const { ThreadFindBar } = await import('../../../src/components/thread/ThreadFindBar');
const { ThreadTurnList } = await import('../../../src/components/thread/ThreadTurns');
const { FollowUpStatus } = await import('../../../src/components/thread/FollowUpStatus');

Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });

let renderer: ReactTestRenderer;
const render = (node: React.ReactElement) => {
  act(() => {
    renderer = create(node);
  });
  return renderer.root;
};
afterEach(() => act(() => renderer.unmount()));

const byType = (type: string) => renderer.root.findAll((node) => (node.type as unknown) === type);
const button = (label: string) =>
  byType('Button').find((node) => node.props.accessibilityLabel === label)!;
const text = () => byType('Muted').flatMap((node) => node.children);

const find = (extra: Partial<ThreadNavigation> = {}) =>
  ({
    query: 'apples',
    total: 3,
    current: 2,
    focusRequest: 0,
    older: vi.fn(),
    newer: vi.fn(),
    close: vi.fn(),
    setQuery: vi.fn(),
    ...extra,
  }) as unknown as ThreadNavigation;

describe('the find bar', () => {
  it('says which match of how many, and moves between them', () => {
    const nav = find();
    render(<ThreadFindBar find={nav} partial={false} />);
    expect(text()).toEqual(['chat.find.count {"current":3,"total":3}']);

    act(() => button('chat.find.older')?.props.onPress());
    act(() => button('chat.find.newer')?.props.onPress());
    act(() => button('common.close')?.props.onPress());
    expect(nav.older).toHaveBeenCalledTimes(1);
    expect(nav.newer).toHaveBeenCalledTimes(1);
    expect(nav.close).toHaveBeenCalledTimes(1);
  });

  it('goes older on Enter, newer on Shift+Enter, and closes on Escape', () => {
    const nav = find();
    render(<ThreadFindBar find={nav} partial={false} />);
    const field = byType('Input')[0];
    const press = (nativeEvent: object) =>
      act(() => field?.props.onKeyPress({ nativeEvent, preventDefault: () => {} }));

    act(() => field?.props.onSubmitEditing());
    press({ key: 'Enter', shiftKey: true });
    press({ key: 'Escape' });
    expect(nav.older).toHaveBeenCalledTimes(1);
    expect(nav.newer).toHaveBeenCalledTimes(1);
    expect(nav.close).toHaveBeenCalledTimes(1);
  });

  it('says nothing over an empty field, and offers nowhere to go', () => {
    render(<ThreadFindBar find={find({ query: '', total: 0, current: -1 })} partial={false} />);
    expect(text()).toEqual([]);
    expect(button('chat.find.older')?.props.disabled).toBe(true);
    expect(button('chat.find.newer')?.props.disabled).toBe(true);
  });

  it('says there are no matches, and that unloaded history was not searched', () => {
    render(<ThreadFindBar find={find({ total: 0, current: -1 })} partial />);
    expect(text()).toEqual(['chat.find.none', 'chat.find.loadedOnly']);
  });
});

describe('the list of turns', () => {
  it('lists the newest first and jumps to the one pressed', () => {
    const onJump = vi.fn();
    const onLoadEarlier = vi.fn();
    render(
      <ThreadTurnList
        turns={[
          { id: 'q1', preview: 'first' },
          { id: 'q2', preview: '' },
        ]}
        onJump={onJump}
        onLoadEarlier={onLoadEarlier}
        onClose={() => {}}
      />,
    );
    const items = byType('Item');
    expect(items.map((item) => item.props.title)).toEqual(['chat.turns.attachment', 'first']);
    act(() => items[1]?.props.onPress());
    expect(onJump).toHaveBeenCalledWith('q1');

    const earlier = byType('Button').find((node) =>
      node.children.includes('chat.turns.loadEarlier'),
    );
    act(() => earlier?.props.onPress());
    expect(onLoadEarlier).toHaveBeenCalledTimes(1);
  });
});

describe('the follow-up line', () => {
  it('says where the message is', () => {
    render(<FollowUpStatus state="queued" agent="Alia" />);
    expect(text()).toEqual(['chat.followUp.queued']);
    act(() => renderer.update(<FollowUpStatus state="steering" agent="Alia" />));
    expect(text()).toEqual(['chat.followUp.steering {"agent":"Alia"}']);
  });
});
