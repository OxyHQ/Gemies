import { DataProvider, Store, withStore } from '@oxy.so/bloom-data';
import { act, create, type ReactTestRenderer } from 'react-test-renderer';
import { afterEach, expect, it, vi } from 'vitest';
import { usePollVote } from '../../src/runtime/use-poll-vote';
import { ConversationMessages } from '../../src/runtime/data/conversations';
import type { ChatPoll, Message } from '../../src/runtime/types';

const api = vi.hoisted(() => ({ post: vi.fn() }));
vi.mock('../../src/runtime/api', () => ({ useGemieApi: () => api }));
const store = new Store();
const setMessages = vi.fn();
const poll: ChatPoll = {
  type: 'poll',
  question: 'Where?',
  options: [
    { id: 'a', label: 'Here' },
    { id: 'b', label: 'There' },
  ],
};
const result: ChatPoll = {
  ...poll,
  options: poll.options.map((o) => ({ ...o, selected: o.id === 'a', votes: o.id === 'a' ? 1 : 0 })),
};
let vote: ReturnType<typeof usePollVote>;
let tree: ReactTestRenderer | undefined;
function Probe({ id }: { id: string }) {
  vote = usePollVote(id, setMessages);
  return null;
}
const view = (id: string) => (
  <DataProvider store={store}>
    <Probe id={id} />
  </DataProvider>
);
afterEach(async () => {
  await act(async () => tree?.unmount());
  api.post.mockReset();
  setMessages.mockReset();
});
it('only applies a confirmed vote to the addressed, authenticated conversation even when leaving it mid-request', async () => {
  const message: Message = { id: 'q', role: 'user', content: [poll] };
  withStore(store, () =>
    ConversationMessages.put({
      id: 'first',
      conversation: {
        id: 'first',
        title: 'First',
        createdAt: '2026-01-01',
        updatedAt: '2026-01-01',
      },
      messages: [message],
    }),
  );
  await act(async () => {
    tree = create(view('first'));
  });
  let resolve: (value: unknown) => void = () => {};
  api.post.mockImplementationOnce(
    () =>
      new Promise((r) => {
        resolve = r;
      }),
  );
  const pending = vote('q', 'a');
  expect(api.post).toHaveBeenCalledWith('/v1/conversations/first/messages/q/poll-vote', {
    optionId: 'a',
  });
  await act(async () => tree?.update(view('another')));
  resolve({ data: { messageId: 'q', poll: result } });
  await pending;
  expect(setMessages).not.toHaveBeenCalled();
  expect(withStore(store, () => ConversationMessages.get('first'))?.messages[0]?.content).toEqual([
    result,
  ]);
  api.post.mockRejectedValueOnce(new Error('offline'));
  await expect(vote('q', null, 'first')).rejects.toThrow('offline');
  expect(withStore(store, () => ConversationMessages.get('first'))?.messages[0]?.content).toEqual([
    result,
  ]);
});
