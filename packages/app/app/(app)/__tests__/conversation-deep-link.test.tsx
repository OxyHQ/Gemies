import { act, create, type ReactTestRenderer } from 'react-test-renderer';
import { afterEach, describe, expect, it, vi } from 'vitest';
import ConversationPage from '../(own-toolbar)/c/[id]/index';

const route = vi.hoisted(() => ({
  agentId: undefined as string | undefined,
  conversation: undefined as Record<string, unknown> | undefined,
  status: 'idle' as 'idle' | 'success' | 'error',
  agents: undefined as [] | undefined,
  focused: true,
  readAgents: vi.fn(),
}));

vi.mock('expo-router', () => ({
  useLocalSearchParams: () => ({ id: 'chat', agentId: route.agentId }),
  useRouter: () => ({ canGoBack: () => false, replace: () => undefined }),
}));
vi.mock('@gemies/sdk/runtime', () => ({
  useConversation: () => ({
    value: route.conversation,
    status: route.status,
    isFetching: false,
    refresh: () => undefined,
  }),
}));
vi.mock('@gemies/sdk', () => ({
  GemieBetweenGemies: 'BetweenGemies',
  GemieExchangeFrame: 'ExchangeFrame',
  gemieParticipantsTitle: (_participants: undefined, { title }: { title?: string }) => ({ title }),
  readAgentCharacter: (character: unknown) => character,
}));
vi.mock('@/shared/platform/use-screen-on-show', () => ({ useScreenOnShow: () => route.focused }));
vi.mock('@/features/agents/runtime/use-my-agents', () => ({
  useMyAgents: (enabled: boolean) => {
    route.readAgents(enabled);
    return { value: route.agents, status: 'idle', isFetching: false };
  },
}));
vi.mock('@/features/chat/ui/conversation-screen', () => ({ ConversationScreen: 'Conversation' }));
vi.mock('@/shared/ui/page-chrome', () => ({ ShellTopToolbar: 'ShellTopToolbar' }));
vi.mock('@/shared/i18n/use-translation', () => ({
  useTranslation: () => ({ t: (key: string) => key }),
}));
vi.mock('@oxy.so/services/ui/client', () => ({
  useAuth: () => ({ isAuthenticated: true, isAuthResolved: true }),
}));
vi.mock('@oxy.so/bloom/button', () => ({ Button: 'Button' }));
vi.mock('@oxy.so/bloom/skeleton', () => ({ Region: 'Skeleton', Box: 'Box' }));
vi.mock('@oxy.so/bloom/theme', () => ({
  createTokenStyles: (styles: (tokens: Record<string, string>) => unknown) => () => styles({}),
}));
vi.mock('@oxy.so/bloom/typography', () => ({ Text: 'Text' }));
vi.mock('react-native', () => ({ View: 'View' }));

Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });

let renderer: ReactTestRenderer | undefined;

function openConversation() {
  act(() => {
    renderer = create(<ConversationPage />);
  });
  if (!renderer) throw new Error('The conversation route did not render');
  return renderer;
}

afterEach(() => {
  act(() => renderer?.unmount());
  renderer = undefined;
  route.agentId = undefined;
  route.conversation = undefined;
  route.status = 'idle';
  route.agents = undefined;
  route.focused = true;
});

describe('the conversation deep link', () => {
  it('uses the stored direct Gemie even when the link names another Gemie', () => {
    route.conversation = { id: 'chat', agentId: 'owner' };
    route.agentId = 'wrong';
    const page = openConversation();
    expect(page.root.findByType('Conversation' as never).props).toMatchObject({
      conversationId: 'chat',
      agentId: 'owner',
    });
  });

  it('keeps one conversation frame from the initial read through retry and the exchange', () => {
    const page = openConversation();
    const frame = page.root.findByType('ExchangeFrame' as never);
    expect(frame.props.isFocused).toBe(true);
    expect(frame.findAllByType('Skeleton' as never)).toHaveLength(1);
    act(() => {
      route.status = 'error';
      page.update(<ConversationPage />);
    });
    expect(frame.findByType('Text' as never).props.accessibilityRole).toBe('alert');
    act(() => {
      route.conversation = { id: 'chat', kind: 'gemies' };
      route.status = 'success';
      route.focused = false;
      page.update(<ConversationPage />);
    });
    expect(page.root.findByType('ExchangeFrame' as never)).toBe(frame);
    expect(frame.props.isFocused).toBe(false);
    expect(frame.findByType('BetweenGemies' as never).props.surface).toBe(false);
  });

  it('opens an exchange before the personal Gemie catalogue is loaded', () => {
    route.conversation = { id: 'chat', kind: 'gemies', memberAgentIds: ['owner', 'peer'] };
    const page = openConversation();
    expect(page.root.findByType('BetweenGemies' as never).props.conversationId).toBe('chat');
    expect(route.readAgents).toHaveBeenLastCalledWith(false);
    expect(page.root.findAllByType('Conversation' as never)).toHaveLength(0);
  });

  it('waits for group profiles and preserves the group when its former members are missing', () => {
    route.conversation = { id: 'chat', title: 'Team chat', memberAgentIds: ['missing'] };
    const page = openConversation();
    expect(route.readAgents).toHaveBeenLastCalledWith(true);
    expect(page.root.findByType('ShellTopToolbar' as never).props).toMatchObject({
      title: 'Team chat',
      navigationButton: 'back',
    });
    expect(page.root.findAllByType('Skeleton' as never)).toHaveLength(1);
    expect(page.root.findAllByType('Conversation' as never)).toHaveLength(0);
    act(() => {
      route.agents = [];
      page.update(<ConversationPage />);
    });
    expect(page.root.findByType('Conversation' as never).props).toMatchObject({
      conversationId: 'chat',
      group: [],
      agentId: undefined,
    });
  });

  it('does not mount a direct composer for a deleted conversation', () => {
    route.status = 'error';
    const page = openConversation();
    expect(page.root.findByType('ShellTopToolbar' as never).props).toMatchObject({
      title: undefined,
      navigationButton: 'back',
    });
    expect(page.root.findByType('Text' as never).props.accessibilityRole).toBe('alert');
    expect(page.root.findAllByType('Conversation' as never)).toHaveLength(0);
  });
});
