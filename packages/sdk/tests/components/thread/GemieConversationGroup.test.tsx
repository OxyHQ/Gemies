import TestRenderer, { act } from 'react-test-renderer';
import { expect, it, vi } from 'vitest';
import type { GemieConversationCall } from '../../../src/runtime/gemie-conversations';

const state = vi.hoisted(() => ({ counts: new Map<string, number>(), open: vi.fn() }));
vi.mock('react-native', () => ({ View: 'View', Pressable: 'Pressable' }));
vi.mock('@oxy.so/bloom/ai-chat', () => ({ AiChatMessageLine: 'AiChatMessageLine' }));
vi.mock('@oxy.so/bloom/avatar-group', () => ({ AvatarGroup: 'AvatarGroup' }));
vi.mock('@oxy.so/bloom/chat-indicators', () => ({ TypingDots: 'TypingDots' }));
vi.mock('@oxy.so/bloom/icons/RiArrowRightSLine', () => ({ RiArrowRightSLine: 'Chevron' }));
vi.mock('@oxy.so/bloom/typography', () => ({ Text: 'Text' }));
vi.mock(
  '@oxy.so/bloom/theme',
  async () => (await import('../../support/style-stubs')).bloomTokenStyles,
);
vi.mock('@oxy.so/bloom-data', () => ({
  useEntities: (_entity: unknown, keys: string[]) =>
    keys.map((key) => ({ value: { messageCount: state.counts.get(key) } })),
}));
vi.mock('../../../src/runtime/data/conversations', () => ({
  gemieExchange: { entity: {} },
  gemieExchangeKey: (_id: string, chainId: string) => chainId,
}));
vi.mock('../../../src/runtime/conversations', () => ({
  useGemieExchange: (_id: string, chainId: string) => ({
    value: { messageCount: state.counts.get(chainId) },
  }),
}));
vi.mock('../../../src/realtime/react', () => ({ useRealtimeEvent: () => {} }));
vi.mock('../../../src/lib/gemie-conversation-opener', () => ({
  useOpenGemieConversation: () => state.open,
}));
vi.mock('../../../src/lib/participants', () => ({ agentCharacterOf: () => ({}) }));

import { GemieConversationGroup } from '../../../src/components/thread/GemieConversationCard';

it('shows a total only when every count is known and opens each exact transcript', () => {
  const call = (
    id: string,
    chainId: string,
  ): GemieConversationCall & { conversationId: string } => ({
    conversationId: id,
    chainId,
    from: { id: 'pepe', name: 'Pepe' },
    to: { id, name: id },
    writing: false,
    error: null,
  });
  const calls = [call('Luna', 'one'), call('Mira', 'two')];
  state.counts.set('one', 6);
  let tree!: TestRenderer.ReactTestRenderer;
  act(() => {
    tree = TestRenderer.create(<GemieConversationGroup calls={calls} />);
  });
  const links = () => tree.root.findAll((node) => (node.type as unknown) === 'Pressable');
  expect(links()).toHaveLength(1);
  expect(links()[0]!.props.accessibilityLabel).not.toContain('6 messages');
  state.counts.set('two', 2);
  act(() => {
    tree.update(<GemieConversationGroup calls={calls} />);
  });
  expect(links()[0]!.props.accessibilityLabel).toContain('8 messages with 2 Gemies');
  act(() => links()[0]!.props.onPress());
  expect(links()).toHaveLength(3);
  expect(links()[2]!.props.accessibilityLabel).toBe('2 messages with Mira');
  act(() => links()[2]!.props.onPress());
  expect(state.open).toHaveBeenCalledWith({ conversationId: 'Mira', chainId: 'two' });
  act(() => tree.unmount());
});
