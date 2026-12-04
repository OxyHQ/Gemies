import { DataProvider, Store } from '@oxy.so/bloom-data';
import { act, create, type ReactTestRenderer } from 'react-test-renderer';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { GemieRuntimeProvider } from '../../src/runtime/config';
import { useConversationThread } from '../../src/runtime/use-conversation-thread';
import { useComposerDraftStore } from '../../src/runtime/composer-draft-store';
import { clearOutgoing, useGemieOutbox } from '../../src/runtime/gemie-outbox';

const world = vi.hoisted(() => ({
  account: 'alice',
  create: vi.fn(async (_: unknown) => ({ id: 'created' })),
  requests: [] as {
    body: {
      conversationId?: string;
      agentId?: string;
      messages: { id: string; content: unknown }[];
      replyTo?: unknown;
      skillIds?: string[];
      mcpServerId?: string;
    };
    stream: ReadableStreamDefaultController<Uint8Array>;
  }[],
}));

vi.mock('@oxy.so/services/ui/client', () => ({
  useAppAssertion: () => ({ getAppAssertionHeaders: async () => ({}) }),
  useOxy: () => ({
    user: { id: world.account },
    oxyServices: {
      createLinkedClient: () => ({
        client: {
          getSessionEpoch: () => 1,
          addTokenChangeListener: () => () => {},
          requestAuthenticatedResponse: async ({
            url,
            body,
            signal,
          }: {
            url: string;
            body: string;
            signal: AbortSignal;
          }) =>
            url.endsWith('/cancel')
              ? Response.json({ state: 'cancelled' })
              : {
                  ok: true,
                  status: 200,
                  headers: new Headers(),
                  body: new ReadableStream<Uint8Array>({
                    start(stream) {
                      world.requests.push({ body: JSON.parse(body), stream });
                      signal.addEventListener(
                        'abort',
                        () => stream.error(new DOMException('Aborted', 'AbortError')),
                        { once: true },
                      );
                    },
                  }),
                },
        },
        dispose: () => {},
      }),
    },
  }),
}));
vi.mock('@oxy.so/bloom/toast', () => ({
  toast: { error: vi.fn(), success: vi.fn(), info: vi.fn() },
}));
vi.mock('../../src/runtime/conversations', () => ({
  useConversation: () => ({ value: undefined, isLoading: false, isFetching: false }),
  useCreateConversation: () => ({ run: world.create }),
  useDeleteConversation: () => ({ run: vi.fn() }),
  useClearConversation: () => ({ run: vi.fn() }),
  useMarkConversationRead: () => vi.fn(),
  useConversationsClient: () => ({}),
  useRefreshConversation: () => vi.fn(),
}));
vi.mock('../../src/runtime/oxy-files', () => ({
  useDocumentUpload: () => async () => 'uploaded-file',
}));
vi.mock('../../src/lib/deferred/image-data-url', () => ({
  loadImageDataUrl: async () => ({ imageUriToDataUrl: async () => 'data:image/png;base64,AAAA' }),
}));

Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });
let renderer: ReactTestRenderer | undefined;
let thread: ReturnType<typeof useConversationThread>;
const store = new Store();
const host = { openConversation: vi.fn() };
const question = {
  role: 'assistant' as const,
  messageId: 'mira',
  segmentIndex: 1,
  text: 'The second line',
};
const file = {
  id: 'file1',
  name: 'plan.pdf',
  type: 'document' as const,
  uri: 'file:plan.pdf',
  mimeType: 'application/pdf',
  size: 200,
};
function Probe({ id, queue, groupIds }: { id?: string; queue: boolean; groupIds?: string[] }) {
  thread = useConversationThread({
    conversationId: id,
    agentId: queue && !groupIds ? 'pepe' : undefined,
    groupIds,
    queueMessages: queue,
  });
  return null;
}
async function open(id: string | undefined, queue = true, groupIds?: string[]) {
  await act(async () => {
    const tree = (
      <DataProvider store={store}>
        <GemieRuntimeProvider host={host}>
          <Probe id={id} queue={queue} groupIds={groupIds} />
        </GemieRuntimeProvider>
      </DataProvider>
    );
    if (renderer) renderer.update(tree);
    else renderer = create(tree);
  });
}
async function finish(index: number, answer: string) {
  await act(async () => {
    const request = world.requests[index];
    if (!request) throw new Error('Expected an active request');
    const { stream } = request;
    stream.enqueue(
      new TextEncoder().encode(
        'data: ' +
          JSON.stringify({
            choices: [{ index: 0, delta: { content: answer }, finish_reason: null }],
          }) +
          '\n\ndata: [DONE]\n\n',
      ),
    );
    stream.close();
  });
}
beforeEach(() => {
  world.requests.length = 0;
  world.account = 'alice';
  world.create.mockClear();
  host.openConversation.mockReset();
});
afterEach(async () => {
  await act(async () => renderer?.unmount());
  renderer = undefined;
  for (const key of useGemieOutbox.getState().lanes.keys()) clearOutgoing(key);
});

it('shows every submitted message immediately and sends each once, in order, with the preceding answer and its own files and quote', async () => {
  await open('one');
  await act(async () => {
    await thread.sendMessage('first');
  });
  await act(async () => {
    await thread.sendMessage('second', [file], {
      replyTo: question,
      skillNames: ['math'],
      mcpServerId: 'tools',
    });
    await thread.sendMessage('third');
  });
  const optimistic = thread.messages.filter((m) => m.role === 'user').map((m) => m.id);
  expect(optimistic).toHaveLength(3);
  expect(new Set(optimistic).size).toBe(3);
  expect(world.requests).toHaveLength(1);
  expect(world.requests[0]?.body.messages.map((m) => m.content)).toEqual(['first']);
  const before = thread.messages.map((m) => m.id);
  await finish(0, 'Answer one.');
  expect(thread.messages.map((m) => m.id).slice(0, before.length)).toEqual(before);
  expect(world.requests).toHaveLength(2);
  const sent = world.requests[1]?.body;
  expect(sent).toMatchObject({
    conversationId: 'one',
    agentId: 'pepe',
    replyTo: { messageId: 'mira', segmentIndex: 1 },
    skillIds: ['math'],
    mcpServerId: 'tools',
  });
  expect(sent?.messages).toMatchObject([
    { id: optimistic[0], content: 'first' },
    { content: 'Answer one.' },
    {
      id: optimistic[1],
      content: [
        { type: 'text', text: 'second' },
        { type: 'file', file: { file_id: 'uploaded-file' } },
      ],
    },
  ]);
  const second = thread.messages.map((m) => m.id);
  await finish(1, 'Answer two.');
  expect(thread.messages.map((m) => m.id).slice(0, second.length)).toEqual(second);
  expect(world.requests[2]?.body.messages.map((m) => m.id).at(-1)).toBe(optimistic[2]);
  expect(world.requests[2]?.body.messages.at(-2)?.content).toBe('Answer two.');
  await finish(2, 'Answer three.');
  expect(thread.messages.filter((m) => m.role === 'user').map((m) => m.id)).toEqual(optimistic);
  expect(useGemieOutbox.getState().lanes.size).toBe(0);
});

it('pauses after a failed turn and a retry retains the original ID and draft before processing subsequent messages', async () => {
  await open('one');
  await act(async () => {
    await thread.sendMessage('fails');
    await thread.sendMessage('next');
  });
  const id = thread.messages.find((m) => m.role === 'user')?.id;
  expect(id).toBeDefined();
  const drafts = useComposerDraftStore.getState();
  drafts.setText(drafts.address('one'), 'a later draft');
  await act(async () => {
    const first = world.requests[0];
    if (!first) throw new Error('Expected the first request');
    first.stream.enqueue(
      new TextEncoder().encode(
        'data: {"error":{"message":"service unavailable","retryable":true}}\n\n',
      ),
    );
  });
  expect(thread.failedTurn).toMatchObject({ userMessageId: id });
  expect(world.requests).toHaveLength(1);
  await act(async () => {
    await thread.retryFailedTurn();
  });
  expect(world.requests[1]?.body.messages).toEqual([{ id, role: 'user', content: 'fails' }]);
  await finish(1, 'Recovered.');
  expect(world.requests[2]?.body.messages.at(-1)?.content).toBe('next');
  expect(useComposerDraftStore.getState().drafts.one?.text).toBe('a later draft');
  await finish(2, 'Complete.');
});

it('keeps pending work in its original conversation when navigating and clears it at an account switch', async () => {
  await open('a');
  await act(async () => {
    await thread.sendMessage('from A');
    await thread.sendMessage('only for A');
  });
  await open('b');
  expect(thread.messages.some((m) => m.content === 'only for A')).toBe(false);
  expect(world.requests).toHaveLength(1);
  await open('a');
  expect(thread.messages.some((m) => m.content === 'only for A')).toBe(true);
  world.account = 'bob';
  await open('a');
  expect(thread.messages.some((m) => m.content === 'only for A')).toBe(false);
  expect(world.requests).toHaveLength(1);
});

it('preserves the single active send for a non-messaging Alia conversation', async () => {
  await open('alia', false);
  act(() => {
    void thread.sendMessage('first');
  });
  await act(async () => {});
  expect(world.requests).toHaveLength(1);
  expect(await thread.sendMessage('second')).toBe(false);
  await finish(0, 'Done.');
  expect(thread.messages.some((m) => m.content === 'second')).toBe(false);
});

it('creates one group for rapid first messages and hands the same drafts to the named conversation', async () => {
  const group = ['mira', 'pepe'];
  await open(undefined, true, group);
  await act(async () => {
    await thread.createNewConversation('first group message');
    await thread.createNewConversation('second group message', undefined, { replyTo: question });
  });
  expect(world.create.mock.calls).toEqual([[{ agentIds: group }]]);
  expect(host.openConversation.mock.calls).toEqual([['created']]);
  expect(world.requests).toHaveLength(0);
  // The host can take a frame to navigate after it has received the new id.
  await act(async () => {
    await thread.createNewConversation('third group message');
  });
  await open('created', true, group);
  expect(world.requests.map(({ body }) => body.conversationId)).toEqual(['created']);
  expect(thread.messages.filter((m) => m.role === 'user').map((m) => m.content)).toEqual([
    'first group message',
    'second group message',
    'third group message',
  ]);
  await finish(0, 'First answer');
  expect(world.requests[1]?.body.replyTo).toEqual({ messageId: 'mira', segmentIndex: 1 });
  await finish(1, 'Second answer');
  await finish(2, 'Third answer');
});

it('queues confirmed media definitions in a group while keeping the reader’s poll vote out of subsequent writes', async () => {
  await open('one', true, ['pepe', 'mira']);
  const options = [
    { id: 'a', label: 'A' },
    { id: 'b', label: 'B' },
  ];
  const poll = {
    type: 'poll' as const,
    question: 'Where?',
    options: options.map((o) => ({ ...o, votes: 4, selected: true })),
  };
  const contact = { type: 'contact' as const, name: 'Test', email: 'example@example.org' };
  await act(async () => {
    expect(thread.sendRichMessage(poll)).toBe(true);
    expect(thread.sendRichMessage(contact, { replyTo: question })).toBe(true);
  });
  expect(thread.messages.filter((m) => m.role === 'user').map((m) => m.content)).toEqual([
    [{ ...poll, options }],
    [contact],
  ]);
  expect(world.requests[0]?.body.messages.at(-1)?.content).toEqual([{ ...poll, options }]);
  await finish(0, 'Done');
  expect(world.requests[1]?.body.messages.at(-1)?.content).toEqual([contact]);
  expect(world.requests[1]?.body.replyTo).toEqual({
    messageId: question.messageId,
    segmentIndex: 1,
  });
  await finish(1, 'Done');
});

it('rejects malformed cards in messaging and in Alia', async () => {
  for (const queue of [true, false]) {
    await open('one', queue);
    expect(thread.sendRichMessage({ type: 'location', latitude: 91, longitude: 0 })).toBe(false);
  }
  expect(world.requests).toHaveLength(0);
});

it('sends Alia a card with its quote and preserves her single active turn', async () => {
  await open('one', false);
  const location = { type: 'location' as const, latitude: 45, longitude: -71 };
  await act(async () => {
    expect(thread.sendRichMessage(location, { replyTo: question })).toBe(true);
    expect(thread.sendRichMessage(location)).toBe(false);
    expect(await thread.sendMessage('second turn')).toBe(false);
  });
  expect(world.requests).toHaveLength(1);
  expect(world.requests[0].body).toMatchObject({
    conversationId: 'one',
    replyTo: { messageId: question.messageId, segmentIndex: 1 },
  });
  expect(world.requests[0].body.messages.at(-1)?.content).toEqual([location]);
  expect(thread.sendRichMessage(location)).toBe(false);
  await finish(0, 'I see it.');
  expect(useGemieOutbox.getState().lanes.size).toBe(0);
  await act(async () => {
    expect(thread.sendRichMessage(location)).toBe(true);
  });
  await finish(1, 'Received again.');
});

it('creates a new Alia chat for the first card and sends it once after navigation', async () => {
  await open(undefined, false);
  const contact = { type: 'contact' as const, name: 'Example', email: 'user@example.com' };
  await act(async () => {
    expect(thread.sendRichMessage(contact)).toBe(true);
  });
  expect(host.openConversation).toHaveBeenCalledWith('created');
  expect(world.requests).toHaveLength(0);
  await open('created', false);
  expect(world.requests).toHaveLength(1);
  expect(world.requests[0].body.messages.at(-1)?.content).toEqual([contact]);
  await finish(0, 'Done');
});

it('can stop Alia after sending a card and start another turn without retrying the cancelled card', async () => {
  await open('one', false);
  const contact = { type: 'contact' as const, name: 'Example', phone: '+1 555 0100' };
  await act(async () => {
    expect(thread.sendRichMessage(contact)).toBe(true);
  });
  expect(thread.isLoading).toBe(true);
  await act(async () => {
    thread.stopGeneration();
  });
  expect(thread.isLoading).toBe(false);
  expect(thread.failedTurn).toBeNull();
  expect(useGemieOutbox.getState().lanes.size).toBe(0);
  await act(async () => {
    expect(thread.sendRichMessage(contact)).toBe(true);
  });
  await finish(1, 'A fresh reply');
});
