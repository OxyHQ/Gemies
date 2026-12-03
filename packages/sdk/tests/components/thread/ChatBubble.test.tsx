import { createElement } from 'react';
import { act, create, type ReactTestInstance } from 'react-test-renderer';
import { describe, expect, it, vi } from 'vitest';

/**
 * A turn as a chat bubble: the person's at the end in the agent's colour with its icons on the
 * side facing the thread, a reply at the start with its icons after it. The icons are the three of
 * the chat this is modelled on (react, reply, more) and appear on hover.
 */

const { hosts, input } = vi.hoisted(() => ({
  input: { touch: false, platform: 'web' },
  hosts: async (...names: string[]) => {
    const ReactModule = await import('react');
    return Object.fromEntries(
      names.map((name) => [
        name,
        ({ children, ...props }: Record<string, unknown> & { children?: React.ReactNode }) =>
          ReactModule.createElement(name, props, children),
      ]),
    );
  },
}));

vi.mock('@oxy.so/bloom/checkbox', async () => await hosts('Checkbox'));
vi.mock('@oxy.so/bloom/icons/RiCheckboxCircleFill', () => ({ RiCheckboxCircleFill: () => null }));
vi.mock('@oxy.so/bloom/icons/RiCheckboxBlankCircleLine', () => ({
  RiCheckboxBlankCircleLine: () => null,
}));
vi.mock('../../../src/components/thread/TurnMenu', () => ({
  TurnMenu: ({ children }: { children: React.ReactNode }) => children,
}));
vi.mock(
  '../../../src/components/thread/ReplyTargetMarker',
  async () => await hosts('ReplyTargetMarker'),
);
vi.mock('react-native', async () => ({
  ...(await import('../../support/style-stubs')).reactNativeStyles,
  ...(await hosts('View', 'Pressable', 'Text')),
  Platform: {
    get OS() {
      return input.platform;
    },
  },
}));
vi.mock('@oxy.so/bloom/dropdown-menu', async () => {
  const items = await hosts('DropdownMenu', 'DropdownMenuTrigger', 'DropdownMenuContent');
  const ReactModule = await import('react');
  return {
    ...items,
    DropdownMenuItem: ({
      children,
      ...props
    }: Record<string, unknown> & { children?: React.ReactNode }) =>
      ReactModule.createElement('DropdownMenuItem', props, children),
  };
});
vi.mock('@oxy.so/bloom/hooks', async () => {
  const ReactModule = await import('react');
  return {
    useTouchInput: () => input.touch,
    useInteractionState: () => {
      const [state, setState] = ReactModule.useState(false);
      return { state, onIn: () => setState(true), onOut: () => setState(false) };
    },
  };
});
vi.mock('@oxy.so/bloom/chat-composer', async () => {
  const ReactModule = await import('react');
  return {
    ...(await hosts('MessageContextMenu')),
    ReactionPicker: ({
      trigger,
      ...props
    }: Record<string, unknown> & { trigger?: React.ReactNode }) =>
      ReactModule.createElement('ReactionPicker', props, trigger),
  };
});
vi.mock('@oxy.so/bloom/agent-reply', async () => await hosts('AgentReplyBubble'));
vi.mock('@oxy.so/bloom/message-bubble', async () => ({
  ...(await hosts('MessageBubble', 'ReactionDock')),
  standaloneEmojiText: (text?: string) => (text === '👩🏽‍💻' ? text : undefined),
}));
vi.mock('@oxy.so/bloom/theme', async () => ({
  ...(await import('../../support/style-stubs')).bloomTokenStyles,
  withAlpha: (color: string, alpha: number) => `${color}@${alpha}`,
  useTheme: () => ({
    colors: {
      backgroundSecondary: '#eee',
      text: '#111',
      textSecondary: '#666',
      primary: '#009957',
      primaryForeground: '#ffffff',
    },
  }),
}));
vi.mock('../../../src/components/icons/RiEmojiPicker', () => ({ RiEmojiPicker: () => null }));
vi.mock('../../../src/components/icons/RiMoreDots', () => ({ RiMoreDots: () => null }));
vi.mock('../../../src/components/icons/RiReplyLine', () => ({ RiReplyLine: () => null }));
vi.mock('../../../src/lib/labels', () => ({ useLabels: () => ({ t: (key: string) => key }) }));

import {
  MessageSelectionContext,
  selectionKey,
} from '../../../src/components/thread/message-selection-context';
import { ChatBubble } from '../../../src/components/thread/ChatBubble';

Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });

const Glyph = () => null;
const action = (key: string, onPress = vi.fn()) => ({
  key,
  label: key,
  icon: Glyph as never,
  onPress,
});
const is = (node: ReactTestInstance, name: string) => (node.type as unknown) === name;
/** A node's style as React Native draws it: its style array merged in order. */
const styleOf = (node: ReactTestInstance): Record<string, unknown> =>
  Object.assign({}, ...[node.props.style].flat(Number.POSITIVE_INFINITY).filter(Boolean));

function mount(
  side: 'user' | 'reply',
  extra: {
    react?: ReturnType<typeof action>[];
    menu?: ReturnType<typeof action>[];
    onReply?: () => void;
    reactions?: string[];
    onReact?: (emoji: string) => void;
    plainText?: string;
    media?: React.ReactNode;
    followsAuthor?: boolean;
    continuesAuthor?: boolean;
    replyTo?: { senderName: string; preview: string };
    onPressReply?: () => void;
    highlightTarget?: boolean;
  } = {},
) {
  let renderer!: ReturnType<typeof create>;
  act(() => {
    renderer = create(
      <ChatBubble side={side} {...extra}>
        {createElement('View', { testID: 'words' })}
      </ChatBubble>,
    );
  });
  return renderer.root;
}
/** The whole turn: it carries the hover handlers. */
const outer = (root: ReactTestInstance) => root.findAll((n) => is(n, 'View'))[0]!;
/** The line of icons and bubble inside it. */
const row = (root: ReactTestInstance) =>
  root.find((n) => is(n, 'View') && styleOf(n).flexDirection === 'row' && styleOf(n).gap === 8);
/** The icons: 2 apart. */
const isGroup = (n: ReactTestInstance) => is(n, 'View') && styleOf(n).gap === 2;
const group = (root: ReactTestInstance) => root.find(isGroup);
const labels = (root: ReactTestInstance) =>
  root.findAll((n) => is(n, 'Pressable')).map((b) => b.props.accessibilityLabel);

describe('ChatBubble', () => {
  it('exposes the checked state on native and web and a single control over links and reactions', () => {
    const part = { messageId: 'turn', index: 1, text: 'A later bubble' };
    const toggle = vi.fn();
    let renderer!: ReturnType<typeof create>;
    const mountSelected = (checked: boolean) => (
      <MessageSelectionContext.Provider
        value={{
          parts: new Map([[checked ? selectionKey(part) : 'different', part]]),
          toggle,
          clear: vi.fn(),
        }}
      >
        <ChatBubble side="reply" selectionPart={part} onReact={vi.fn()}>
          {'Words'}
        </ChatBubble>
      </MessageSelectionContext.Provider>
    );
    act(() => {
      renderer = create(mountSelected(false));
    });
    const overlay = () => renderer.root.find((n) => is(n, 'Checkbox'));
    expect(overlay().props.checked).toBe(false);
    expect(
      renderer.root.findAll(
        (n) => is(n, 'View') && n.props.inert && n.props.pointerEvents === 'none',
      ),
    ).toHaveLength(1);
    act(() => overlay().props.onCheckedChange(true));
    expect(toggle).toHaveBeenCalledWith(part);
    act(() => renderer.update(mountSelected(true)));
    expect(overlay().props.checked).toBe(true);
    act(() => renderer.unmount());
  });
  it('renders a document-only turn once with its menu and without an empty text bubble', () => {
    const media = createElement('DocumentTile');
    const root = mount('user', { media, plainText: '', menu: [action('select')] });
    expect(root.findAll((n) => is(n, 'DocumentTile'))).toHaveLength(1);
    expect(root.findAll((n) => is(n, 'MessageBubble'))).toHaveLength(0);
  });
  it.each([
    ['user', 'outgoing'],
    ['reply', 'incoming'],
  ] as const)(
    'renders %s standalone emoji in the shared message component with reply and reactions',
    (side, direction) => {
      const onReply = vi.fn();
      const onReact = vi.fn();
      const root = mount(side, { plainText: '👩🏽‍💻', onReply, onReact, reactions: ['👍'] });
      const surface = root.find((node) => is(node, 'MessageBubble'));
      expect(surface.props.text).toBe('👩🏽‍💻');
      expect(surface.props.direction).toBe(direction);
      expect(surface.props.children).toBeUndefined();
      expect(surface.props.onToggleReaction).toBe(onReact);
      expect(surface.props.onSwipeReply).toBe(onReply);
      expect(surface.props.reactions[0].emoji).toBe('👍');
    },
  );

  it("puts the person's bubble at the end in the theme's primary, icons first", () => {
    const root = mount('user', { onReply: vi.fn() });
    expect(styleOf(row(root)).justifyContent).toBe('flex-end');
    const children = row(root).children as ReactTestInstance[];
    expect(styleOf(children[0]!).gap).toBe(2);
    const surface = root.find((node) => is(node, 'MessageBubble'));
    expect(surface.props.direction).toBe('outgoing');
    expect(surface.props.maxWidth).toBe('100%');
    expect(surface.props.shape).toBe('rounded');
    expect(surface.props.rowInsets).toBe(false);
    expect(surface.findByProps({ testID: 'words' })).toBeTruthy();
    expect(styleOf(children[1]!)).toEqual({ minWidth: 0, maxWidth: '80%', flexShrink: 1 });
  });

  it('puts the Bloom reply surface at the start and supplies only the row width constraints', () => {
    const root = mount('reply', { onReply: vi.fn() });
    expect(styleOf(row(root)).justifyContent).toBe('flex-start');
    const children = row(root).children as ReactTestInstance[];
    const surface = root.find((node) => is(node, 'AgentReplyBubble'));
    expect(surface.findByProps({ testID: 'words' })).toBeTruthy();
    expect(styleOf(children[0]!)).toEqual({
      minWidth: 0,
      maxWidth: '80%',
      flexShrink: 1,
    });
    expect(styleOf(children[1]!).gap).toBe(2);
  });

  it.each([
    ['user', [], 'MessageBubble'],
    ['reply', [], 'AgentReplyBubble'],
    ['reply', ['👍'], 'AgentReplyBubble'],
  ] as const)(
    'fits a %s bubble with reactions %s to the available turn width',
    (side, reactions, name) => {
      const root = mount(side, { reactions: [...reactions] });
      const column = root.find(
        (node) => is(node, 'View') && typeof node.props.onLayout === 'function',
      );
      for (const width of [360, 810]) {
        act(() => column.props.onLayout({ nativeEvent: { layout: { width } } }));
        expect(root.find((node) => is(node, name)).props.lineFitWidth).toBe(width);
      }
    },
  );

  it('groups consecutive bubbles with four points of space and keeps sixteen between authors', () => {
    const namedReply = mount('reply', { followsAuthor: true, onReply: vi.fn() });
    const unnamedReply = mount('reply');
    const question = mount('user');
    expect(styleOf(outer(namedReply)).paddingBottom).toBeUndefined();
    expect(styleOf(outer(mount('reply', { continuesAuthor: true })))).toMatchObject({
      paddingTop: 4,
    });
    expect(styleOf(outer(namedReply)).paddingTop).toBeUndefined();
    expect(styleOf(outer(unnamedReply))).toMatchObject({ paddingTop: 16 });
    expect(styleOf(outer(question))).toMatchObject({ paddingTop: 16 });
    const replyAction = namedReply.find(
      (node) => is(node, 'Pressable') && node.props.accessibilityLabel === 'chat.replyToMessage',
    );
    expect(styleOf(replyAction)).toMatchObject({ width: 24, height: 24 });
  });

  it('marks the outer edge only on the intended original', () => {
    for (const side of ['user', 'reply'] as const) {
      const root = mount(side, { highlightTarget: true });
      expect(root.find((node) => is(node, 'ReplyTargetMarker')).props.outgoing).toBe(
        side === 'user',
      );
      expect(mount(side).findAll((node) => is(node, 'ReplyTargetMarker'))).toHaveLength(0);
    }
  });

  it('passes the sent quote and its navigation to Bloom', () => {
    const replyTo = { senderName: 'Mira', preview: 'The second bubble' };
    const onPressReply = vi.fn();
    const root = mount('user', { replyTo, onPressReply });
    const bubble = root.find((node) => is(node, 'MessageBubble'));
    expect(bubble.props.replyTo).toEqual(replyTo);
    act(() => bubble.props.onPressReply());
    expect(onPressReply).toHaveBeenCalledOnce();
  });

  it('shows the icons only while the row is hovered', () => {
    const root = mount('reply', { onReply: vi.fn() });
    expect(styleOf(group(root)).opacity).toBe(0);
    expect(group(root).props.pointerEvents).toBe('none');
    act(() => outer(root).props.onPointerEnter());
    expect(styleOf(group(root)).opacity).toBe(1);
    expect(group(root).props.pointerEvents).toBe('auto');
    act(() => outer(root).props.onPointerLeave());
    expect(styleOf(group(root)).opacity).toBe(0);
  });

  it('reveals actions on keyboard focus and keeps them available on touch web', () => {
    const desktop = mount('reply', { onReply: vi.fn() });
    act(() => outer(desktop).props.onFocus());
    expect(styleOf(group(desktop)).opacity).toBe(1);
    act(() => outer(desktop).props.onBlur());
    expect(styleOf(group(desktop)).opacity).toBe(0);
    input.touch = true;
    try {
      const phone = mount('reply', { onReply: vi.fn() });
      expect(styleOf(group(phone)).opacity).toBe(1);
      expect(group(phone).props.pointerEvents).toBe('auto');
    } finally {
      input.touch = false;
    }
  });

  it('has the three icons of the chat it is modelled on, in order: react, reply, more', () => {
    const root = mount('reply', {
      onReact: vi.fn(),
      menu: [action('copy')],
      onReply: vi.fn(),
    });
    expect(labels(root)).toEqual([
      'chat.reactToMessage',
      'chat.replyToMessage',
      'chat.moreActions',
    ]);
  });

  it.each(['web', 'android'])('groups touch actions into one accessible menu on %s', (platform) => {
    input.touch = true;
    input.platform = platform;
    const onReact = vi.fn(),
      onReply = vi.fn(),
      copy = vi.fn(),
      toggle = vi.fn();
    const part = { messageId: 'turn', index: 0, text: 'Hello' };
    let renderer: ReturnType<typeof create> | undefined;
    try {
      act(() => {
        renderer = create(
          <MessageSelectionContext.Provider value={{ parts: new Map(), toggle, clear: vi.fn() }}>
            <ChatBubble
              side="reply"
              onReply={onReply}
              onReact={onReact}
              selectionPart={part}
              reactions={['❤️']}
              menu={[action('copy', copy)]}
            >
              Hello
            </ChatBubble>
          </MessageSelectionContext.Provider>,
        );
      });
      const root = renderer!.root;
      expect(labels(root)).toEqual(['chat.moreActions']);
      const more = root.find((n) => is(n, 'Pressable'));
      expect(styleOf(more)).toMatchObject({ width: 44, height: 44 });
      const messageMenu = () => root.find((n) => is(n, 'MessageContextMenu'));
      act(() => messageMenu().props.onOpenChange(true));
      const menu = messageMenu().props;
      expect(menu.open).toBe(true);
      expect(menu.label).toBe('chat.turnActions');
      expect(menu.selectedReaction).toBe('❤️');
      expect(menu.items.map((item: { label: string }) => item.label)).toEqual([
        'chat.replyToMessage',
        'copy',
        'chat.selectMessage',
      ]);
      act(() => {
        menu.onSelect('reply');
        menu.onSelect('copy');
        menu.onSelect('select');
        menu.onSelectReaction('🎉');
      });
      expect(onReply).toHaveBeenCalledOnce();
      expect(copy).toHaveBeenCalledOnce();
      expect(toggle).toHaveBeenCalledWith(part);
      expect(onReact).toHaveBeenCalledWith('🎉');
      expect(messageMenu().props.open).toBe(false);
    } finally {
      if (renderer) act(() => renderer!.unmount());
      input.touch = false;
      input.platform = 'web';
    }
  });

  it('opens the emoji bar under react, and a pick reacts', () => {
    const onReact = vi.fn();
    const root = mount('reply', { onReact });
    const picker = root.find((n) => is(n, 'ReactionPicker'));
    act(() => picker.props.onSelectEmoji('🎉'));
    expect(onReact).toHaveBeenCalledWith('🎉');
  });

  it('keeps the rest of the turn under more, and quotes the turn on reply', () => {
    const copy = vi.fn();
    const reply = vi.fn();
    const root = mount('reply', {
      menu: [action('like'), action('copy', copy)],
      onReply: reply,
    });
    const items = root.findAll((n) => is(n, 'DropdownMenuItem'));
    expect(items.map((i) => i.props.children)).toEqual(['like', 'copy']);
    act(() => items[1]!.props.onPress());
    expect(copy).toHaveBeenCalledOnce();
    const replyButton = root
      .findAll((n) => is(n, 'Pressable'))
      .find((b) => b.props.accessibilityLabel === 'chat.replyToMessage')!;
    act(() => replyButton.props.onPress());
    expect(reply).toHaveBeenCalledOnce();
  });

  it.each(['user', 'reply'] as const)(
    'delegates %s reaction controls and their mask to Bloom',
    (side) => {
      const onReact = vi.fn();
      const root = mount(side, { reactions: ['👍', '🎉'], onReact });
      const dock = root.find((node) =>
        is(node, side === 'user' ? 'MessageBubble' : 'ReactionDock'),
      );
      expect(dock.props.direction).toBe(side === 'user' ? 'outgoing' : 'incoming');
      expect(dock.props.reactions).toEqual(
        ['👍', '🎉'].map((emoji) => ({
          emoji,
          count: 1,
          showCount: false,
          mine: true,
          label: 'chat.reaction',
        })),
      );
      act(() => (side === 'user' ? dock.props.onToggleReaction : dock.props.onToggle)('👍'));
      expect(onReact).toHaveBeenCalledWith('👍');
    },
  );

  it('omits the reaction controls on an unreacted reply', () => {
    expect(mount('reply').findAll((node) => is(node, 'ReactionDock'))).toHaveLength(0);
  });

  it('draws only the icons the turn can use: the person has no vote to cast on a question', () => {
    const root = mount('user', { menu: [action('copy')], onReply: vi.fn() });
    expect(labels(root)).toEqual(['chat.replyToMessage', 'chat.moreActions']);
  });

  it('draws no icon group when there is nothing to offer', () => {
    const root = mount('reply');
    expect(root.findAll(isGroup)).toHaveLength(0);
  });
});
