import type { ReactNode } from 'react';
import { act, create, type ReactTestRenderer } from 'react-test-renderer';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import PersonalGemiePage from '../(own-toolbar)/(tabs)/gemies';

type Gemie = { _id: string; handle: string | null; createdAt: string };
const state = vi.hoisted(() => ({
  user: 'amy' as string | null,
  isAuthResolved: true,
  agents: undefined as Gemie[] | undefined,
  loading: false,
  error: false,
  choice: null as string | null,
  choiceLoading: false,
  retry: vi.fn(),
  router: { push: vi.fn() },
}));
vi.mock('@oxy.so/services/ui/client', () => ({
  useOxy: () => ({ user: state.user && { id: state.user }, isAuthResolved: state.isAuthResolved }),
}));
vi.mock('@/features/agents/runtime/use-my-agents', () => ({
  useMyAgents: () => ({
    value: state.agents,
    isLoading: state.loading,
    status: state.error ? 'error' : 'success',
    refresh: state.retry,
  }),
}));
vi.mock('@/features/agents/runtime/use-default-gemie', () => ({
  useDefaultGemiePreference: () => ({ value: state.choice, isLoading: state.choiceLoading }),
}));
vi.mock('expo-router', () => ({ useRouter: () => state.router }));
vi.mock('@/shared/i18n/use-translation', () => ({
  useTranslation: () => ({ t: (key: string) => key }),
}));
vi.mock('@/features/agents/ui/agent-thread-screen', () => ({
  AgentThreadScreen: ({
    thread,
    toolbarAction,
  }: {
    thread: { handle?: string; gemieId?: string };
    toolbarAction: ReactNode;
  }) => <article title={thread.handle ?? thread.gemieId}>{toolbarAction}</article>,
}));
vi.mock('@/features/agents/ui/agent-catalogue-screen', () => ({
  AgentCatalogueScreen: () => <section title="catalogue" />,
}));
vi.mock('@/features/chat/ui/chat-workspace', () => ({
  ChatWorkspace: ({ topToolbar, children }: { topToolbar: ReactNode; children: ReactNode }) => (
    <main>
      {topToolbar}
      {children}
    </main>
  ),
}));
vi.mock('@/shared/ui/page-chrome', () => ({
  ShellTopToolbar: ({ actions }: { actions: ReactNode }) => <header>{actions}</header>,
}));
vi.mock('@oxy.so/bloom/skeleton', () => ({ Region: 'section', Text: 'span' }));
vi.mock('@/shared/ui/empty-state', () => ({
  EmptyState: ({ action }: { action: { onPress: () => void } }) => (
    <button onClick={action.onPress}>retry</button>
  ),
}));
vi.mock('@oxy.so/bloom-language/core', () => ({
  inlineView: (x: unknown) => x,
  toElement: (x: unknown) => x,
  Embed: (x: unknown) => x,
}));
vi.mock('@oxy.so/bloom/button', () => ({
  Button: ({
    accessibilityLabel,
    onPress,
  }: {
    accessibilityLabel: string;
    onPress: () => void;
  }) => <button aria-label={accessibilityLabel} onClick={onPress} />,
}));
vi.mock('@oxy.so/bloom/icons/RiStore2Line', () => ({ RiStore2Line: () => null }));

const mira = { _id: 'mira', handle: 'mira', createdAt: '2022-01-01' };
const pepe = { _id: 'pepe', handle: null, createdAt: '2023-01-01' };
Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });
let rendered: ReactTestRenderer | undefined;
function show() {
  act(() => {
    if (rendered) rendered.update(<PersonalGemiePage />);
    else rendered = create(<PersonalGemiePage />);
  });
  return rendered!.root;
}
beforeEach(() => {
  Object.assign(state, {
    user: 'amy',
    isAuthResolved: true,
    agents: [pepe, mira],
    loading: false,
    error: false,
    choice: null,
    choiceLoading: false,
  });
  vi.clearAllMocks();
});
afterEach(() => {
  act(() => rendered?.unmount());
  rendered = undefined;
});

it('opens the permanent chosen thread, including an agent without a handle, and offers a visible catalogue action', () => {
  state.choice = pepe._id;
  let tree = show();
  expect(tree.findByType('article').props.title).toBe('pepe');
  tree.findByProps({ 'aria-label': 'agents.exploreCatalogue' }).props.onClick();
  expect(state.router.push).toHaveBeenCalledWith('/agents');
  state.agents = [mira, pepe];
  tree = show();
  expect(tree.findByType('article').props.title).toBe('pepe');
});

it('waits for the account choice and falls back to its first owned Gemie when the choice is missing or inaccessible', () => {
  state.choiceLoading = true;
  expect(show().findAllByType('article')).toHaveLength(0);
  state.choiceLoading = false;
  expect(show().findByType('article').props.title).toBe('mira');
  state.choice = 'removed';
  expect(show().findByType('article').props.title).toBe('mira');
  state.choiceLoading = true;
  state.agents = [pepe];
  expect(show().findByType('article').props.title).toBe('pepe');
});

it('opens the catalogue for guests and empty accounts, and offers retry and catalogue on a failed first account read', () => {
  state.user = null;
  expect(show().findByProps({ title: 'catalogue' })).toBeDefined();
  state.user = 'other';
  state.agents = [];
  expect(show().findByProps({ title: 'catalogue' })).toBeDefined();
  state.agents = undefined;
  state.error = true;
  const tree = show();
  tree.findByProps({ children: 'retry' }).props.onClick();
  tree.findByProps({ 'aria-label': 'agents.exploreCatalogue' }).props.onClick();
  expect(state.retry).toHaveBeenCalledOnce();
  expect(state.router.push).toHaveBeenCalledWith('/agents');
});
