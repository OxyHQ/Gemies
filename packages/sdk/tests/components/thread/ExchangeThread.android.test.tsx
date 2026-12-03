import { createElement } from 'react';
import { act, create, type ReactTestRenderer } from 'react-test-renderer';
import { beforeEach, expect, it, vi } from 'vitest';
import type { Message } from '../../../src/runtime/types';

const mocks = vi.hoisted(() => ({
  screen: vi.fn<() => object | null>(() => null),
  select: vi.fn(),
  copy: vi.fn(),
  open: vi.fn(),
  link: vi.fn(),
  descriptor: vi.fn(),
  command: vi.fn(),
  t: (key: string) => key,
  selection: new Map(),
}));
vi.mock('react-native', () => ({
  requireNativeComponent: () => 'NativeExchangeHost',
  findNodeHandle: () => 7,
  UIManager: {
    hasViewManagerConfig: () => true,
    dispatchViewManagerCommand: mocks.command,
    getViewManagerConfig: () => ({
      Constants: { linkCards: true },
      Commands: { registerAvatarLoop: 1 },
    }),
  },
}));
vi.mock('@oxy.so/bloom/message-media', () => ({
  resolveMessageMediaPaint: () => ({
    accent: '#666666',
    text: '#222222',
    textMuted: '#555555',
    placeholder: '#cccccc',
  }),
}));
vi.mock('@oxy.so/bloom/agent-avatar', () => ({ loadNativeAvatarRest: mocks.descriptor }));
vi.mock('@oxy.so/bloom/message-bubble', () => ({ standaloneEmojiText: () => undefined }));
vi.mock('@oxy.so/bloom/screen', () => ({ useScreenContext: mocks.screen, Screen: 'Screen' }));
vi.mock('@oxy.so/bloom/hooks', () => ({
  openExternal: mocks.link,
  usePrefersReducedMotion: () => false,
}));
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
  const history = { messages: [], loading: false, before: 'earlier-page', loadMore: vi.fn() };
  await act(async () =>
    tree.update(
      createElement(NativeExchangeThread, { ...props, messages: [previous, message], history }),
    ),
  );
  expect(tree.root.findByType('NativeExchangeHost' as never)).toBe(first);
  expect(first.props.rows).toHaveLength(1);
  expect(first.props.oldestPageKey).toBeUndefined();
  await act(async () => resolve({ ...animated, key: 'pepe' }));
  expect(first.props.oldestPageKey).toBe('earlier-page');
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

it('opens the original address from a supported native link row only outside selection', async () => {
  const url = 'https://example.com/release?version=3#notes';
  let tree!: ReactTestRenderer;
  await act(async () => {
    tree = create(
      createElement(NativeExchangeThread, {
        ...props,
        messages: [{ ...message, role: 'user', agentInfo: undefined, content: url }],
      }),
    );
  });
  const native = tree.root.findByType('NativeExchangeHost' as never);
  const row = native.props.rows[0];
  expect(row.link).toEqual({ siteName: 'example.com', title: url, url });
  const tap = () => native.props.onExchangeIntent({ nativeEvent: { name: 'link', id: row.id } });
  tap();
  expect(mocks.link).toHaveBeenCalledWith(url);
  mocks.selection.set(row.id, {});
  try {
    tap();
    expect(mocks.link).toHaveBeenCalledTimes(1);
  } finally {
    mocks.selection.clear();
    await act(async () => tree.unmount());
  }
});
