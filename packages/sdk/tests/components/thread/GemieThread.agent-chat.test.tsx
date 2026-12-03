import type React from 'react';
import { act, create, type ReactTestRenderer } from 'react-test-renderer';
import { afterEach, describe, expect, it, vi } from 'vitest';

/**
 * The chat timeline at scale: what a long thread costs to open, what one
 * streamed token costs once it is open, and the behaviours the window must not
 * break (#608 §7 "Scroll e historial", §12).
 *
 * Everything below `ChatInterface` is a host stub, so the numbers are React's
 * reconciliation of the timeline itself — how many rows mount, how many rows a
 * token re-renders — and not the cost of Bloom's or the markdown renderer's own
 * drawing. The markdown stub does work proportional to its content (one element
 * per paragraph and per code block) and COUNTS its renders, which is the figure
 * the streaming assertions are about: a token has to re-render the live turn and
 * nothing else.
 */

const chrome = vi.hoisted(() => ({ footer: null as number | null }));
const counters = vi.hoisted(() => ({ markdown: 0, rows: 0 }));
const thread = vi.hoisted(() => ({
  props: null as null | Record<string, unknown>,
  scrollToEnd: [] as unknown[],
  scrollToOffset: [] as number[],
}));

vi.mock('@oxy.so/bloom/agent-reply', () => ({ AgentReplyIdentity: () => null }));
vi.mock('react-native', async () => {
  const ReactModule = await import('react');
  const host =
    (name: string) =>
    ({ children, ...props }: React.PropsWithChildren<Record<string, unknown>>) =>
      ReactModule.createElement(name, props, children);
  return {
    ...(await import('../../support/style-stubs')).reactNativeStyles,
    View: host('View'),
    Text: host('Text'),
    Platform: { OS: 'web' },
  };
});
vi.mock('react-native-reanimated', async () => {
  const ReactModule = await import('react');
  return {
    default: {
      View: ({ children, ...props }: React.PropsWithChildren<Record<string, unknown>>) => {
        counters.rows += 1;
        return ReactModule.createElement('Row', props, children);
      },
    },
  };
});
vi.mock('@oxy.so/bloom/ai-chat', async () => {
  const ReactModule = await import('react');
  const host =
    (name: string) =>
    ({ children, ...props }: React.PropsWithChildren<Record<string, unknown>>) =>
      ReactModule.createElement(name, props, children);
  const AiChatThread = ReactModule.forwardRef(function AiChatThread(
    { children, ...props }: React.PropsWithChildren<Record<string, unknown>>,
    ref: React.Ref<unknown>,
  ) {
    thread.props = props;
    ReactModule.useImperativeHandle(ref, () => ({
      scrollToEnd: (options: unknown) => thread.scrollToEnd.push(options),
      scrollToOffset: ({ offset }: { offset: number }) => thread.scrollToOffset.push(offset),
      getScrollView: () => null,
    }));
    return ReactModule.createElement('Thread', props, children);
  });
  return {
    AiChatThread,
    AiChatAssistantMessage: host('Assistant'),
    AiChatUserMessage: host('User'),
    AiChatMessageLine: host('Line'),
    useAiChatChromeInsets: () =>
      chrome.footer === null ? null : { top: 40, bottom: chrome.footer },
  };
});
vi.mock('../../../src/components/canvas/CanvasComponent', () => ({ CanvasComponent: () => null }));
vi.mock('../../../src/components/ReplyMarkdown', async () => {
  const ReactModule = await import('react');
  return {
    ReplyMarkdown: ({ content }: { content: string }) => {
      counters.markdown += 1;
      const blocks = content.split(/\n\n+/);
      return ReactModule.createElement(
        'Markdown',
        null,
        blocks.map((block, i) =>
          ReactModule.createElement(
            block.startsWith('```') ? 'Code' : 'Paragraph',
            { key: i },
            block,
          ),
        ),
      );
    },
  };
});
const stub = vi.hoisted(() => (name: string) => async () => {
  const ReactModule = await import('react');
  return ({ children, ...props }: React.PropsWithChildren<Record<string, unknown>>) =>
    ReactModule.createElement(name, props, children);
});
vi.mock('../../../src/components/thread/ChatBubble', async () => ({
  ChatBubble: await stub('ChatBubble')(),
}));
vi.mock('../../../src/components/thread/AgentResultCard', async () => ({
  AgentResultCard: await stub('AgentResultCard')(),
}));
vi.mock('../../../src/components/thread/AgentTaskCard', async () => ({
  AgentTaskCard: await stub('AgentTaskCard')(),
}));
vi.mock('../../../src/hooks/useFailedTurnToast', () => ({
  useFailedTurnToast: () => {},
}));
vi.mock('../../../src/components/thread/MessageBlockBoundary', async () => ({
  MessageBlockBoundary: await stub('Boundary')(),
}));
vi.mock('../../../src/components/thread/AgentWork', async () => ({
  AgentWork: await stub('AgentWork')(),
}));
vi.mock('../../../src/components/thread/GemieConversationCard', async () => ({
  GemieConversationCard: await stub('GemieConversationCard')(),
}));
vi.mock('../../../src/components/thread/ToolResultCard', async () => ({
  ToolResultCard: await stub('ToolCard')(),
}));
vi.mock('../../../src/components/thread/ActionApprovalCard', async () => ({
  ActionApprovalCard: await stub('ActionApproval')(),
}));
vi.mock('../../../src/components/diff/FileChangesCard', async () => ({
  FileChangesCard: await stub('FileChanges')(),
}));
vi.mock('../../../src/components/thread/ApprovalCard', async () => ({
  ApprovalCards: await stub('Approvals')(),
}));
vi.mock('../../../src/components/thread/NewConversationOffer', async () => ({
  NewConversationOffer: await stub('Offer')(),
}));
vi.mock('expo-image', async () => ({ Image: await stub('Image')() }));
vi.mock('../../../src/components/QuestionCard', async () => ({
  AskedQuestions: await stub('AskedQuestions')(),
}));
vi.mock('../../../src/components/PlanPreviewCard', async () => ({
  PlanPreviewCard: await stub('PlanPreviewCard')(),
}));
vi.mock('@oxy.so/bloom/agent-progress', async () => ({
  AgentProgress: await stub('AgentProgress')(),
}));
vi.mock('@oxy.so/bloom/chat-screen', async () => ({ ChatDateHeader: await stub('DayHeader')() }));
vi.mock('@oxy.so/bloom/agent-avatar', async () => ({
  AgentAvatar: await stub('AgentAvatar')(),
  avatarCharacterInColor: (character: unknown) => character,
  parseAvatarCharacter: (value: unknown) => value,
}));
vi.mock('@oxy.so/bloom/message-media', async () => ({
  FileMessage: await stub('FileMessage')(),
  ImageMessage: await stub('ImageMessage')(),
  StickerMessage: await stub('StickerMessage')(),
  VoiceMessage: await stub('VoiceMessage')(),
}));
vi.mock('@oxy.so/bloom/divider', async () => ({ Divider: await stub('Divider')() }));
vi.mock('@oxy.so/bloom/task-list', async () => ({ TaskList: await stub('TaskList')() }));
vi.mock('@oxy.so/bloom/web-search', async () => ({ WebSearch: await stub('WebSearch')() }));
vi.mock('@oxy.so/bloom/agent-thinking', async () => ({ AgentThinking: await stub('Thinking')() }));
vi.mock('@oxy.so/bloom/loading', async () => ({ Loading: await stub('Loading')() }));
vi.mock('@oxy.so/bloom/skeleton', async () => ({
  Box: await stub('Skeleton')(),
  Region: await stub('SkeletonRegion')(),
}));
vi.mock('@oxy.so/bloom/typography', async () => ({
  Muted: await stub('Muted')(),
  Text: await stub('Text')(),
}));
vi.mock('@oxy.so/bloom/toast', () => ({ toast: { success: () => {}, error: () => {} } }));
vi.mock('../../../src/lib/work-log', () => ({
  isWebInvocation: () => false,
  taskListLog: () => ({ tasks: [], revealed: 0 }),
  webSearchLog: () => ({ steps: [], revealed: 0 }),
}));
vi.mock('../../../src/runtime/model', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../../../src/runtime/model')>()),
  getToolPillLabel: (name: string) => name,
}));
// Stable across renders, as the real hook's API is (memoised on the Oxy client and the origin).
const api = vi.hoisted(() => ({ patch: async () => ({}) }));
vi.mock('../../../src/runtime/api', () => ({ useGemieApi: () => api }));
vi.mock('@oxy.so/services/ui/client', () => ({ useOxy: () => ({ user: { id: 'u1' } }) }));
// Stable across renders, as the real hook's `t` is (see `use-translation.ts`).
const translation = vi.hoisted(() => ({ t: (key: string) => key, locale: 'en-GB' }));
vi.mock('../../../src/lib/labels', () => ({ useLabels: () => translation }));
// The thought scope reads the open conversation's read state through the conversation client.
vi.mock('../../../src/runtime/conversations', () => ({ useConversationsClient: () => ({}) }));
vi.mock('expo-clipboard', () => ({ setStringAsync: async () => true }));
// The turn's actions reach TTS, dictation and Bloom's context menu; none of
// them takes part in what a token re-renders. `stateOf` is stable, as the real
// one is between playback transitions.
const readAloud = vi.hoisted(() => ({
  toggle: () => {},
  stateOf: () => 'idle' as const,
  blocked: false,
}));
vi.mock('../../../src/hooks/useReadAloud', () => ({ useReadAloud: () => readAloud }));
vi.mock('../../../src/lib/clipboard', () => ({ copyText: async () => true }));
vi.mock('../../../src/components/thread/TurnMenu', () => ({
  TurnMenu: ({ children }: React.PropsWithChildren) => children,
}));
for (const icon of [
  'RiEditLine',
  'RiFileCopyLine',
  'RiRefreshLine',
  'RiStopFill',
  'RiThumbDownLine',
  'RiThumbUpLine',
  'RiVolumeUpLine',
]) {
  vi.doMock(`@oxy.so/bloom/icons/${icon}`, () => ({ [icon]: () => null }));
}
vi.mock('@oxy.so/bloom/button', async () => ({ Button: await stub('Button')() }));

const { GemieThread } = await import('../../../src/components/thread/GemieThread');
const { TurnDiffComments } = await import('../../../src/components/thread/TurnDiffComments');
const { BubblesProvider } = await import('../../../src/lib/bubbles');
const { composeTurnText } = await import('../../../src/runtime/thread/diff-comments');
type Props = React.ComponentProps<typeof GemieThread>;
type Message = Props['messages'][number];

Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });

let renderer: ReactTestRenderer | null = null;
afterEach(() => {
  if (renderer !== null) act(() => renderer?.unmount());
  renderer = null;
});

const PEPE = { id: 'pepe', name: 'Pepe', handle: 'pepe' };
const SINDI = { id: 'sindi', name: 'Sindi', handle: 'sindi' };
const conversation: Message[] = [
  { id: 'u1', role: 'user', content: 'Find me a flat' },
  {
    id: 'a1',
    role: 'assistant',
    content: 'I wrote to Sindi; I will tell you what she says.',
    toolInvocations: [
      {
        toolCallId: 'c1',
        toolName: 'sendMessage',
        state: 'result',
        args: { to: 'sindi', text: 'Flats in Gracia under 1200' },
        result: {
          status: 'sent',
          conversationId: 'between',
          chainId: 'chain-1',
          from: PEPE,
          to: SINDI,
        },
      },
    ],
  },
];

function mount(props: Partial<Props>): ReactTestRenderer {
  act(() => {
    renderer = create(
      <GemieThread
        messages={conversation}
        isLoading={false}
        threadRef={{ current: null }}
        conversationId="c"
        {...props}
      />,
    );
  });
  return renderer as unknown as ReactTestRenderer;
}

const buttons = (r: ReactTestRenderer) =>
  r.root.findAll((node) => (node.type as unknown) === 'Button');

/** Every string the tree draws, in order. */
const drawn = (r: ReactTestRenderer) => JSON.stringify(r.toJSON());

it('draws the card of the conversation a gemie wrote in, and no generic step for it', () => {
  const r = mount({});
  const cards = r.root.findAll((node) => (node.type as unknown) === 'GemieConversationCard');
  expect(cards).toHaveLength(1);
  expect(cards[0]?.props.call).toEqual({
    conversationId: 'between',
    chainId: 'chain-1',
    from: PEPE,
    to: SINDI,
    writing: false,
    error: null,
  });
  expect(cards[0]?.props.startedLive).toBe(false);
  expect(drawn(r)).toContain('I wrote to Sindi');
  expect(drawn(r)).not.toContain('Flats in Gracia');
});

const EUSEBIO = { id: 'eusebio', name: 'Eusebio', handle: 'eusebiobot' };
const requestedGreeting: Message[] = [
  { id: 'request', role: 'user', content: 'Salúdame en tres minutos' },
  {
    id: 'scheduled',
    role: 'assistant',
    content: 'Listo, te saludaré en tres minutos.',
    toolInvocations: [
      {
        toolCallId: 'schedule',
        toolName: 'scheduleFollowUp',
        state: 'result',
        args: { delaySeconds: 180 },
        result: 'Scheduled.',
      },
    ],
  },
  {
    id: 'agent-push-result-greeting',
    role: 'assistant',
    content: '¡Hola! Ya pasaron tres minutos.',
    agentInfo: EUSEBIO,
  },
];

it('draws a scheduled reply in the direct conversation on arrival and after reloading', () => {
  const props: Props = {
    messages: requestedGreeting.slice(0, 2),
    isLoading: false,
    threadRef: { current: null },
  };
  const r = mount(props);
  act(() => r.update(<GemieThread {...props} messages={requestedGreeting} />));
  expect(buttons(r)).toHaveLength(0);
  expect(drawn(r)).toContain('¡Hola! Ya pasaron tres minutos.');
  act(() => r.unmount());
  renderer = null;
  const reloaded = mount({ ...props, messages: structuredClone(requestedGreeting) });
  expect(buttons(reloaded)).toHaveLength(0);
  expect(drawn(reloaded)).toContain('¡Hola! Ya pasaron tres minutos.');
});

const EDIT_PATCH =
  'diff --git a/src/a.ts b/src/a.ts\n--- a/src/a.ts\n+++ b/src/a.ts\n@@ -1 +1 @@\n-a\n+b\n';
const edit = (toolCallId: string, changes: unknown) => ({
  toolCallId,
  toolName: 'Edit',
  state: 'result' as const,
  result: { status: 'done', summary: 'src/a.ts', changes },
});
const codeChange: Message[] = [
  { id: 'u', role: 'user', content: 'Fix the bug' },
  {
    id: 'a',
    role: 'assistant',
    content: 'Fixed it.',
    toolInvocations: [
      edit('ext_1', [
        {
          path: 'src/a.ts',
          operation: 'update',
          binary: false,
          additions: 1,
          deletions: 1,
          patch: EDIT_PATCH,
        },
      ]),
      edit('ext_2', [
        { path: 'src/new.ts', operation: 'add', binary: false, additions: 3, deletions: 0 },
      ]),
      { toolCallId: 'ext_3', toolName: 'Read', state: 'result', result: { status: 'done' } },
    ],
  },
];

it('draws the files an agent changed in a turn as one card, in the agent’s own conversation', () => {
  const r = mount({ messages: codeChange, bubbles: true } as Partial<Props>);
  const cards = r.root.findAll((node) => (node.type as unknown) === 'FileChanges');
  expect(cards).toHaveLength(1);
  const changes = cards[0]?.props.changes as Array<{ key: string; path: string }>;
  expect(changes.map((c) => [c.key, c.path])).toEqual([
    ['ext_1:0', 'src/a.ts'],
    ['ext_2:0', 'src/new.ts'],
  ]);
});

it('draws no such card for a turn that changed no file', () => {
  const r = mount({});
  expect(r.root.findAll((node) => (node.type as unknown) === 'FileChanges')).toHaveLength(0);
});

describe('a coding agent’s work in its reply', () => {
  const codea = { id: 'codea', name: 'Codea', handle: 'codea' };
  const replyWith = (toolInvocations: NonNullable<Message['toolInvocations']>): Message[] => [
    { id: 'u1', role: 'user', content: 'Fix the bug' },
    {
      id: 'a1',
      role: 'assistant',
      content: 'Fixed.',
      agentInfo: codea,
      toolInvocations,
    },
  ];
  const step = (id: string, tool: string) => ({
    toolCallId: `ext_${id}`,
    toolName: tool,
    state: 'result' as const,
    args: { summary: 'bun test' },
    result: { status: 'done', durationMs: 5 },
  });
  const works = (r: ReactTestRenderer) =>
    r.root.findAll((node) => (node.type as unknown) === 'AgentWork');

  it('is one work row for all its steps, in this conversation, and the steps appear nowhere else', () => {
    const r = mount({
      messages: replyWith([step('a', 'Read'), step('b', 'Bash')]),
      conversationId: 'conv-9',
    });
    expect(works(r)).toHaveLength(1);
    expect(works(r)[0]?.props.conversationId).toBe('conv-9');
    expect(works(r)[0]?.props.work.steps.map((s: { id: string }) => s.id)).toEqual([
      'ext_a',
      'ext_b',
    ]);
  });

  it('is not drawn for tools of the turn’s own model', () => {
    const r = mount({
      messages: replyWith([
        { toolCallId: 'call_1', toolName: 'webSearch', state: 'result', args: {}, result: {} },
      ]),
    });
    expect(works(r)).toHaveLength(0);
  });
});

describe('a turn that carried diff comments', () => {
  const content = composeTurnText('Please fix this', [
    {
      id: 'k1',
      path: 'src/a.ts',
      range: { from: { side: 'new', line: 1 }, to: { side: 'new', line: 1 } },
      lines: { side: 'new', start: 1, end: 1 },
      snippet: '+b',
      text: 'Keep the old name',
    },
  ]);

  const messages: Message[] = [{ id: 'u1', role: 'user', content }];
  const carried = [{ path: 'src/a.ts', text: 'Keep the old name' }];

  it('draws the words and a card for each comment, never the block that carries it', () => {
    const r = mount({ messages });
    expect(r.root.findByType(TurnDiffComments).props.comments).toMatchObject(carried);
    expect(drawn(r)).toContain('Please fix this');
    expect(drawn(r)).toContain('Keep the old name');
    expect(drawn(r)).not.toContain('<diff_comment');
  });

  it('draws them the same inside a bubble, in its own colour', () => {
    mount({ messages });
    act(() =>
      renderer?.update(
        <BubblesProvider value>
          <GemieThread messages={messages} isLoading={false} threadRef={{ current: null }} />
        </BubblesProvider>,
      ),
    );
    // The bubble hands its foreground to what it draws; the stub leaves that to be asked for.
    const bubble = renderer?.root.find((node) => (node.type as unknown) === 'ChatBubble');
    const [, comments, words] = (
      bubble?.props.children('white') as React.ReactElement<{ children: React.ReactNode[] }>
    ).props.children as React.ReactElement<Record<string, unknown>>[];
    expect(comments?.type).toBe(TurnDiffComments);
    expect(comments?.props).toMatchObject({ color: 'white', comments: carried });
    expect(words?.props.children).toBe('Please fix this');
  });
});
