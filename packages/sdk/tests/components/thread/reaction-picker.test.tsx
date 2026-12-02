import { createElement } from 'react';
import { act, create, type ReactTestInstance } from 'react-test-renderer';
import { describe, expect, it, vi } from 'vitest';

/**
 * Whose emoji bar a bubble's react button opens: the host's (`reactionPicker`, which
 * `@gemies/sdk/ask/lean` needs), else the entry's default (Bloom's, which every other entry brings
 * with `default-reaction-picker`), else none — then there is no react button, and the reactions a
 * turn already has still show. This suite starts with no default, as `@gemies/sdk/ask/lean` does.
 */

const { hosts } = vi.hoisted(() => ({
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

vi.mock('react-native', async () => ({
  ...(await import('../../support/style-stubs')).reactNativeStyles,
  ...(await hosts('View', 'Pressable', 'Text')),
  Platform: { OS: 'web' },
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
    useInteractionState: () => {
      const [state, setState] = ReactModule.useState(false);
      return { state, onIn: () => setState(true), onOut: () => setState(false) };
    },
  };
});
vi.mock('@oxy.so/bloom/chat-composer', async () => await hosts('ReactionPicker'));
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

import type { ComponentProps } from 'react';
import { ChatBubble } from '../../../src/components/thread/ChatBubble';
import {
  type GemieReactionPicker,
  GemieReactionPickerProvider,
  useReactionPicker,
} from '../../../src/components/thread/reaction-picker';

Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });

const is = (node: ReactTestInstance, name: string) => (node.type as unknown) === name;
const HostPicker = ((props: ComponentProps<GemieReactionPicker>) =>
  createElement('HostPicker', props)) as GemieReactionPicker;

function mount(onReact: (emoji: string) => void, picker?: GemieReactionPicker) {
  const bubble = (
    <ChatBubble side="reply" reactions={['👍']} onReact={onReact}>
      {createElement('View', { testID: 'words' })}
    </ChatBubble>
  );
  let renderer!: ReturnType<typeof create>;
  act(() => {
    renderer = create(
      picker === undefined ? (
        bubble
      ) : (
        <GemieReactionPickerProvider value={picker}>{bubble}</GemieReactionPickerProvider>
      ),
    );
  });
  return renderer.root;
}
const reactButton = (root: ReactTestInstance) =>
  root.findAll((n) => is(n, 'Pressable') && n.props.accessibilityLabel === 'chat.reactToMessage');
const pill = (root: ReactTestInstance) =>
  root.find((n) => is(n, 'Pressable') && n.props.accessibilityLabel === 'chat.reaction');

describe('the emoji bar a bubble opens', () => {
  it('is none without a default or a host picker: no react button, and a pill still takes its reaction back', () => {
    const onReact = vi.fn();
    const root = mount(onReact);
    expect(reactButton(root)).toHaveLength(0);
    expect(root.findAll((n) => is(n, 'ReactionPicker'))).toHaveLength(0);
    act(() => pill(root).props.onPress());
    expect(onReact).toHaveBeenCalledWith('👍');
  });

  it("is the host's when it passes one, and a pick reacts", () => {
    const onReact = vi.fn();
    const root = mount(onReact, HostPicker);
    expect(reactButton(root)).toHaveLength(1);
    act(() => root.find((n) => is(n, 'HostPicker')).props.onSelectEmoji('🎉'));
    expect(onReact).toHaveBeenCalledWith('🎉');
  });

  it("is Bloom's once the entry brings its default, and the host's still wins over it", async () => {
    await import('../../../src/components/thread/default-reaction-picker');
    let seen: GemieReactionPicker | null = null;
    const Probe = () => {
      seen = useReactionPicker();
      return null;
    };
    act(() => {
      create(<Probe />);
    });
    expect(seen).not.toBeNull();
    expect(seen).not.toBe(HostPicker);

    const root = mount(vi.fn());
    expect(root.findAll((n) => is(n, 'ReactionPicker'))).toHaveLength(1);
    const hosted = mount(vi.fn(), HostPicker);
    expect(hosted.findAll((n) => is(n, 'ReactionPicker'))).toHaveLength(0);
    expect(hosted.findAll((n) => is(n, 'HostPicker'))).toHaveLength(1);
  });
});
