import { DataProvider, Store } from '@oxy.so/bloom-data';
import { useLayoutEffect, useState } from 'react';
import { act, create, type ReactTestRenderer } from 'react-test-renderer';
import { expect, it, vi } from 'vitest';
import type { Message } from '../../src/runtime/types';
import { useConversationThread } from '../../src/runtime/use-conversation-thread';

const details = new Map<string, Message[]>();

vi.mock('../../src/runtime/conversations', async (load) => ({
  ...(await load<typeof import('../../src/runtime/conversations')>()),
  useCreateConversation: () => ({ run: vi.fn() }),
  useClearConversation: () => ({ run: vi.fn() }),
  useDeleteConversation: () => ({ run: vi.fn() }),
  useMarkConversationRead: () => vi.fn(),
  useConversationsClient: () => ({}),
  useRefreshConversation: () => vi.fn(),
  useConversation: (id: string) => ({
    value: { id, messages: details.get(id) },
    isLoading: !details.has(id),
    isFetching: !details.has(id),
  }),
}));
vi.mock('../../src/runtime/use-conversation-stream', () => ({
  useConversationStream() {
    const [messages, setMessages] = useState<Message[]>([]);
    return { messages, setMessages, isLoading: false, failedTurn: null };
  },
}));
vi.mock('@oxy.so/services/ui/client', () => ({
  useOxy: () => ({ user: null, canUsePrivateApi: false }),
}));
vi.mock('@oxy.so/bloom/toast', () => ({ toast: { error: vi.fn() } }));
vi.mock('../../src/runtime/attachment-utils', () => ({ buildMessageContent: vi.fn() }));

it('commits the destination history immediately and clears the former history on a cache miss', async () => {
  const store = new Store();
  const firstCommits = new Map<string, { ids: string[]; loading: boolean }>();
  function Thread({ id }: { id: string }) {
    const view = useConversationThread({ conversationId: id });
    useLayoutEffect(() => {
      if (!firstCommits.has(id)) {
        firstCommits.set(id, {
          ids: view.messages.map((row) => row.id),
          loading: view.conversationLoading,
        });
      }
    });
    return null;
  }
  const thread = (id: string) => (
    <DataProvider store={store}>
      <Thread id={id} />
    </DataProvider>
  );
  details.set('one', [{ id: 'm1', role: 'user', content: 'first conversation' }]);
  details.set('two', [{ id: 'm2', role: 'assistant', content: 'second conversation' }]);
  let root!: ReactTestRenderer;
  try {
    await act(async () => {
      root = create(thread('one'));
    });
    await act(async () => {
      root.update(thread('two'));
    });
    await act(async () => {
      root.update(thread('missing'));
    });
    expect(firstCommits.get('one')).toEqual({ ids: ['m1'], loading: false });
    expect(firstCommits.get('two')).toEqual({ ids: ['m2'], loading: false });
    expect(firstCommits.get('missing')).toEqual({ ids: [], loading: true });
  } finally {
    await act(async () => {
      root?.unmount();
    });
  }
});
