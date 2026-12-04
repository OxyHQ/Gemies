import { createElement } from 'react';
import { act, create, type ReactTestRenderer } from 'react-test-renderer';
import { beforeEach, expect, it, vi } from 'vitest';
import type { Message } from '../../../src/runtime/types';

const mocks = vi.hoisted(() => ({
  screen: vi.fn<() => object | null>(() => null),
  select: vi.fn(),
  copy: vi.fn(),
  open: vi.fn(),
  descriptor: vi.fn(),
  command: vi.fn(),
  t: (key: string) => key,
  selection: new Map(),
}));
vi.mock('react-native', () => ({
  requireNativeComponent: () => 'NativeExchangeHost',
  View: 'View',
  findNodeHandle: () => 7,
  UIManager: {
    hasViewManagerConfig: () => true,
    dispatchViewManagerCommand: mocks.command,
    getViewManagerConfig: () => ({
      Constants: { anchoredMenuVersion: 1 },
      Commands: { registerAvatarLoop: 1 },
    }),
  },
}));
vi.mock('@oxy.so/bloom/dropdown-menu', () => ({
  DropdownMenu: 'DropdownMenu',
  DropdownMenuContent: 'DropdownMenuContent',
  DropdownMenuItem: 'DropdownMenuItem',
  DropdownMenuTrigger: 'DropdownMenuTrigger',
}));
vi.mock('@oxy.so/bloom/agent-avatar', () => ({ loadNativeAvatarRest: mocks.descriptor }));
vi.mock('@oxy.so/bloom/message-bubble', () => ({ standaloneEmojiText: () => undefined }));
vi.mock('@oxy.so/bloom/screen', () => ({ useScreenContext: mocks.screen, Screen: 'Screen' }));
vi.mock('@oxy.so/bloom/hooks', () => ({ usePrefersReducedMotion: () => false }));
vi.mock('@oxy.so/bloom/theme', () => ({
  useTheme: () => ({ isDark: true }),
  useColorTokens: () => ({}),
}));
vi.mock('../../../src/lib/participants', () => ({
  agentCharacterOf: () => ({ preset: 'blue_beret' }),
}));
vi.mock('../../../src/lib/clipboard', () => ({ copyText: mocks.copy }));
vi.mock('../../../src/lib/labels', () => ({ useLabels: () => ({ t: mocks.t, locale: 'en' }) }));
vi.mock('../../../src/runtime/config', () => ({
  useGemieRuntime: () => ({ host: { openDirectChat: mocks.open } }),
}));
vi.mock('../../../src/components/thread/message-selection-context', async (original) => ({
  ...(await original<object>()),
  useMessageSelectionContext: () => ({ parts: mocks.selection, toggle: mocks.select }),
}));
vi.mock('../../../src/components/thread/GemieThread', () => ({
  GemieThread: (props: object) => createElement('FullThread', props),
}));
import { NativeExchangeThread } from '../../../src/components/thread/CompiledExchange.android';
import { ExchangeThread } from '../../../src/components/thread/ExchangeThread.android';

const message: Message = {
  role: 'assistant',
  id: 'turn-4',
  content: 'Hello there.',
  agentInfo: { name: 'Mira', handle: 'mira', id: 'mira-id' },
};
const props = {
  isLoading: false,
  messages: [message],
  conversationId: 'exchange',
  readOnly: true,
  threadRef: { current: null },
};
Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });
beforeEach(() => {
  vi.clearAllMocks();
  mocks.screen.mockReturnValue(null);
});
it('routes native intents by stable segment and author, delivers a requested loop, and retains the reading anchor on rich replies', async () => {
  const loadLoop = vi.fn(async () => ({ length: 3 }));
  const loadMore = vi.fn();
  const paged = {
    ...props,
    history: { messages: [], loading: false, before: 'cursor-4', loadMore },
  };
  mocks.descriptor.mockResolvedValue({
    key: 'rest',
    firstFrame: { length: 1 },
    canLoop: true,
    loadLoop,
  });
  let tree!: ReactTestRenderer;
  await act(async () => {
    tree = create(createElement(NativeExchangeThread, paged), { createNodeMock: () => ({}) });
  });
  expect(tree.root.findByType('Screen' as never).props.contentClearance).toBe(0);
  mocks.screen.mockReturnValue({});
  await act(async () => tree.update(createElement(NativeExchangeThread, paged)));
  expect(tree.root.findAllByType('Screen' as never)).toHaveLength(0);
  const native = tree.root.findByType('NativeExchangeHost' as never);
  expect(native.props.rows[0].author).toBe('Mira');
  expect(native.props.portraits['mira-id']).toEqual({
    key: 'rest',
    firstFrame: { length: 1 },
    canLoop: true,
  });
  expect(loadLoop).not.toHaveBeenCalled();
  const key = '["turn-4",0]';
  const send = (name: string, id: string, extra?: object) =>
    native.props.onExchangeIntent({ nativeEvent: { name, id, ...extra } });
  await act(async () => {
    send('older', 'stale-cursor');
    send('older', 'cursor-4');
    send('author', 'mira-id');
    send('copy', key);
    send('select', key);
    send('position', key, { offset: 34, atEnd: false });
    send('needLoop', 'rest');
  });
  expect(loadMore).toHaveBeenCalledTimes(1);
  expect(mocks.open).toHaveBeenCalledWith({ id: 'mira-id', handle: 'mira' });
  expect(mocks.copy).toHaveBeenCalledWith('Hello there.', mocks.t);
  expect(mocks.select).toHaveBeenCalledWith({
    messageId: 'turn-4',
    index: 0,
    text: 'Hello there.',
  });
  expect(mocks.command).toHaveBeenCalledWith(7, 1, [{ key: 'rest', tracks: { length: 3 } }]);
  await act(async () => {
    tree.update(
      createElement(NativeExchangeThread, {
        ...props,
        messages: [...props.messages, { ...message, id: 'rich-reply', content: '**Bold reply**' }],
      }),
    );
  });
  expect(tree.root.findByType('FullThread' as never).props.jumpTo).toEqual({
    id: 'turn-4',
    request: 1,
  });
  await act(async () => tree.unmount());
});
it('morphs from the measured Compose trigger on each open and acts on the matching segment', async () => {
  mocks.descriptor.mockResolvedValue({
    key: 'mira',
    firstFrame: {},
    canLoop: true,
    loadLoop: vi.fn(),
  });
  let tree!: ReactTestRenderer;
  await act(async () => {
    tree = create(createElement(NativeExchangeThread, props));
  });
  const host = tree.root.findByType('NativeExchangeHost' as never);
  const id = host.props.rows[0].id;
  expect(host.props.handlesMessageMenu).toBe(true);
  const request = (target: string, y: number) =>
    host.props.onExchangeIntent({
      nativeEvent: {
        name: 'actions',
        id: target,
        anchor: { x: 48, y, width: 44, height: 44, above: 25, below: 23 },
      },
    });
  await act(async () => request('removed', 20));
  expect(tree.root.findAllByType('DropdownMenu' as never)).toHaveLength(0);
  await act(async () => request(id, 28));
  const menu = tree.root.findByType('DropdownMenu' as never);
  const getAnchor = () => menu.findAllByType('View' as never).find((node) => node.props.onLayout)!;
  expect(menu.props.open).toBe(false);
  expect(getAnchor().props.style).toMatchObject({ left: 48, top: 28, width: 44, height: 44 });
  await act(async () => getAnchor().props.onLayout());
  expect(menu.props.open).toBe(true);
  expect(menu.findByType('DropdownMenuContent' as never).props.anchorClearance).toEqual({
    above: 25,
    below: 23,
  });
  await act(async () => menu.findAllByType('DropdownMenuItem' as never)[0].props.onPress());
  expect(mocks.copy).toHaveBeenCalledWith('Hello there.', mocks.t);
  await act(async () => menu.props.onOpenChange(false));
  await act(async () => request(id, 152));
  expect(menu.props.open).toBe(false);
  expect(getAnchor().props.style.top).toBe(152);
  await act(async () => getAnchor().props.onLayout());
  expect(menu.props.open).toBe(true);
  await act(async () => menu.findAllByType('DropdownMenuItem' as never)[1].props.onPress());
  expect(mocks.select).toHaveBeenCalledWith({
    messageId: message.id,
    index: 0,
    text: 'Hello there.',
  });
  expect(tree.root.findByType('NativeExchangeHost' as never)).toBe(host);
  await act(async () => tree.unmount());
});
it('preserves the viewport when an earlier page introduces another author', async () => {
  const animated = { key: 'mira', firstFrame: { length: 1 }, canLoop: true, loadLoop: vi.fn() };
  let resolve!: (descriptor: typeof animated) => void;
  const pending = new Promise<typeof animated>((done) => {
    resolve = done;
  });
  mocks.descriptor
    .mockResolvedValueOnce(animated)
    .mockImplementationOnce(() => pending)
    .mockResolvedValue(animated);
  let tree!: ReactTestRenderer;
  await act(async () => {
    tree = create(createElement(NativeExchangeThread, props));
  });
  const first = tree.root.findByType('NativeExchangeHost' as never);
  const previous = { ...message, id: 'earlier', agentInfo: { id: 'pepe', name: 'Pepe' } };
  await act(async () =>
    tree.update(createElement(NativeExchangeThread, { ...props, messages: [previous, message] })),
  );
  expect(tree.root.findByType('NativeExchangeHost' as never)).toBe(first);
  expect(first.props.rows).toHaveLength(1);
  await act(async () => resolve({ ...animated, key: 'pepe' }));
  expect(first.props.rows.map((row: { authorId: string }) => row.authorId)).toEqual([
    'pepe',
    'mira-id',
  ]);
  await act(async () => tree.unmount());
});

it('preserves live facial motion for a procedural character', async () => {
  mocks.descriptor.mockResolvedValue({
    key: 'procedural',
    firstFrame: {},
    canLoop: false,
    loadLoop: vi.fn(),
  });
  let tree!: ReactTestRenderer;
  await act(async () => {
    tree = create(createElement(NativeExchangeThread, props));
  });
  expect(tree.root.findAllByType('NativeExchangeHost' as never)).toHaveLength(0);
  expect(tree.root.findByType('FullThread' as never).props.messages).toBe(props.messages);
  await act(async () => tree.unmount());
});

it('keeps interactive conversations on the existing thread', async () => {
  let tree!: ReactTestRenderer;
  await act(async () => {
    tree = create(createElement(ExchangeThread, { ...props, readOnly: false }));
  });
  expect(tree.root.findByType('FullThread' as never).props.messages).toBe(props.messages);
  expect(mocks.descriptor).not.toHaveBeenCalled();
  await act(async () => tree.unmount());
});
