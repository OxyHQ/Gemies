import type React from 'react';
import { act, create, type ReactTestRenderer } from 'react-test-renderer';
import { afterEach, describe, expect, it, vi } from 'vitest';
import * as runtimeConfig from '../../../src/runtime/config';
import { BubblesProvider } from '../../../src/lib/bubbles';
import { ALIA_LEAD } from '../../../src/lib/participants';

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

const arrival = vi.hoisted(() => ({ reduced: false, starts: [] as string[] }));
vi.mock('@oxy.so/bloom/motion', async () => {
  const ReactModule = await import('react');
  return {
    EASING: { outQuart: [0.165, 0.84, 0.44, 1] },
    defineKeyframes: (frames: unknown) => frames,
    timingOf: (spec: unknown) => spec,
    MotionView: ({
      children,
      play,
      ...props
    }: React.PropsWithChildren<{ play?: { id: number }; testID: string }>) => {
      ReactModule.useLayoutEffect(() => {
        if (play) arrival.starts.push(props.testID);
      }, [play?.id, props.testID]);
      return ReactModule.createElement('BubbleMotion', { ...props, play }, children);
    },
  };
});
vi.mock('@oxy.so/bloom/hooks', async (original) => ({
  ...(await original<Record<string, unknown>>()),
  usePrefersReducedMotion: () => arrival.reduced,
  useTouchInput: () => false,
}));

vi.mock('@oxy.so/bloom/agent-reply', async () => ({
  AgentReplyIdentity: await stub('AgentIdentity')(),
}));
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
    I18nManager: { isRTL: false },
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
vi.mock('../../../src/components/thread/ChatBubble', async () => {
  const ReactModule = await import('react');
  type Props = React.ComponentProps<
    typeof import('../../../src/components/thread/ChatBubble')['ChatBubble']
  >;
  return {
    ChatBubble: ({ children, ...props }: Props) =>
      ReactModule.createElement(
        'ChatBubble',
        props,
        typeof children === 'function' ? children('#fff') : children,
      ),
  };
});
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
vi.mock('../../../src/components/AskedQuestions', async () => ({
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
vi.mock('@oxy.so/bloom/carousel', async () => ({
  Carousel: await stub('Carousel')(),
  CarouselItem: await stub('CarouselItem')(),
}));
vi.mock('@oxy.so/bloom/divider', async () => ({ Divider: await stub('Divider')() }));
vi.mock('@oxy.so/bloom/message-bubble', async () => ({
  UnreadSeparator: await stub('UnreadSeparator')(),
}));
vi.mock('@oxy.so/bloom/task-list', async () => ({ TaskList: await stub('TaskList')() }));
vi.mock('@oxy.so/bloom/web-search', async () => ({ WebSearch: await stub('WebSearch')() }));
vi.mock('@oxy.so/bloom/agent-thinking', async () => ({ AgentThinking: await stub('Thinking')() }));
vi.mock('@oxy.so/bloom/chat-indicators', async () => ({ TypingDots: await stub('TypingDots')() }));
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
const translation = vi.hoisted(() => ({
  t: (key: string) => key,
  locale: 'en-GB',
  activity: (name: string | null) => (name ? `${name} is typing…` : 'Typing…'),
}));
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
const { ThreadRow } = await import('../../../src/components/thread/ThreadRow');
const { TurnDiffComments } = await import('../../../src/components/thread/TurnDiffComments');
const { composeTurnText } = await import('../../../src/runtime/thread/diff-comments');
type Props = React.ComponentProps<typeof GemieThread>;
type Message = Props['messages'][number];

Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });

let renderer: ReactTestRenderer | null = null;
afterEach(() => {
  arrival.reduced = false;
  arrival.starts = [];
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

it.each([1, 3])(
  'keeps a single result in the text column and lays out multiple result cards in the panel (%i)',
  (count) => {
    const result: Message = {
      id: 'forecast',
      role: 'assistant',
      agentInfo: PEPE,
      content: 'Forecast.',
      toolInvocations: Array.from({ length: count }, (_, index) => ({
        toolCallId: `weather-${index}`,
        toolName: 'getWeather',
        state: 'result',
        args: {},
        result: { card: { type: 'weather', data: { place: `Town ${index}` } } },
      })),
    };
    const root = mount({ messages: [result] }).root;
    expect(thread.props?.contentLayout).toBe('full-width');
    const cards = root.findAll((node) => (node.type as unknown) === 'ToolCard');
    expect(cards.map(({ props }) => props.card.data.place)).toEqual(
      Array.from({ length: count }, (_, index) => `Town ${index}`),
    );
    const rails = root.findAll((node) => (node.type as unknown) === 'Carousel');
    expect(rails).toHaveLength(count > 1 ? 1 : 0);
    if (count > 1) {
      const rail = root.find((node) => (node.type as unknown) === 'Carousel');
      const viewport = rail.parent?.parent;
      if (!viewport) throw new Error('Missing carousel viewport');
      for (const [width, inset] of [
        [390, 16],
        [1120, 192],
      ]) {
        act(() => viewport.props.onLayout({ nativeEvent: { layout: { width } } }));
        expect(rail.props.inset).toBe(inset);
      }
    }
  },
);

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
  expect(drawn(r)).toContain('I wrote to Sindi');
  expect(drawn(r).indexOf('I wrote to Sindi')).toBeLessThan(
    drawn(r).indexOf('GemieConversationCard'),
  );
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

it('identifies both the direct Gemie and an explicitly named sender beside their message', () => {
  act(() => {
    renderer = create(
      <BubblesProvider value>
        <GemieThread
          messages={requestedGreeting}
          defaultAuthor={{ ...ALIA_LEAD, id: 'pepe', name: 'Pepe' }}
          isLoading={false}
          threadRef={{ current: null }}
        />
      </BubblesProvider>,
    );
  });
  const r = renderer as unknown as ReactTestRenderer;
  const identities = r.root.findAll((node) => (node.type as unknown) === 'AgentIdentity');
  expect(identities.map(({ props }) => props.name)).toEqual(['Pepe', 'Eusebio']);
  expect(identities.every(({ props }) => props.character)).toBe(true);
  expect(identities.every(({ props }) => props.onPress === undefined)).toBe(true);
  expect(drawn(r).indexOf('Pepe')).toBeLessThan(drawn(r).indexOf('Listo, te saludaré'));
});

it.each([false, true])(
  'opens the actual author’s direct chat from a group or a read-only exchange (readOnly=%s)',
  (readOnly) => {
    const openDirectChat = vi.fn();
    const currentRuntime = runtimeConfig.useGemieRuntime;
    const runtime = vi.spyOn(runtimeConfig, 'useGemieRuntime').mockImplementation(() => {
      const config = currentRuntime();
      return { ...config, host: { ...config.host, openDirectChat } };
    });
    try {
      const authors = [PEPE, SINDI, ALIA_LEAD];
      const messages: Message[] = authors.map((author) => ({
        id: author.id,
        role: 'assistant',
        content: author.name,
        agentInfo: author,
      }));
      const r = mount({ messages, readOnly });
      const identities = r.root.findAll((node) => (node.type as unknown) === 'AgentIdentity');
      expect(identities.map(({ props }) => props.name)).toEqual(['Pepe', 'Sindi', 'Alia']);
      for (const author of identities.slice(0, 2)) {
        expect(author.props.pressLabel).toBe('chat.openDirectChatWith');
        act(() => author.props.onPress());
      }
      expect(openDirectChat.mock.calls).toEqual([
        [{ id: 'pepe', handle: 'pepe' }],
        [{ id: 'sindi', handle: 'sindi' }],
      ]);
      expect(identities[2]?.props.onPress).toBeUndefined();
    } finally {
      runtime.mockRestore();
    }
  },
);

it('groups split and saved replies of one author but restarts after a date, exchange or speaker change', () => {
  const turn = (id: string, content: string, createdAt: string, agentInfo = PEPE): Message => ({
    id,
    role: 'assistant',
    content,
    createdAt,
    agentInfo,
  });
  const day = '2026-12-01T10:00:00Z';
  const tomorrow = '2026-12-02T10:00:00Z';
  const r = mount({
    messages: [
      turn('a', 'One\u2029Two', day),
      turn('b', 'Three', day),
      { ...turn('c', 'Four', tomorrow), toolInvocations: conversation[1]!.toolInvocations },
      turn('d', 'Five', tomorrow),
      turn('e', 'Six', tomorrow, SINDI),
    ],
  });
  const bubbles = r.root.findAll((node) => (node.type as unknown) === 'ChatBubble');
  expect(bubbles.map(({ props }) => props.continuesAuthor)).toEqual([
    false,
    true,
    true,
    false,
    false,
    false,
  ]);
  expect(
    r.root
      .findAll((node) => (node.type as unknown) === 'AgentIdentity')
      .map(({ props }) => props.name),
  ).toEqual(['Pepe', 'Pepe', 'Pepe', 'Sindi']);
});

it.each(['direct', 'group'])('groups consecutive outgoing bubbles in a %s Gemie chat', (kind) => {
  const lead = { ...ALIA_LEAD, ...PEPE, isAlia: false };
  const createdAt = '2026-12-03T09:01:00Z';
  const question = (id: string, content: Message['content']): Message => ({
    id,
    role: 'user',
    content,
    createdAt,
  });
  act(() => {
    renderer = create(
      <BubblesProvider value>
        <GemieThread
          isLoading={false}
          threadRef={{ current: null }}
          participants={{
            lead,
            directGemieId: kind === 'direct' ? lead.id : undefined,
            joined: kind === 'direct' ? [] : [{ ...lead, ...SINDI }],
          }}
          messages={[
            question('link', 'https://gemies.app'),
            question('caption', 'What do you think?'),
            question('photo', [{ type: 'image_url', image_url: { url: 'photo' } }]),
            { ...question('later', 'Still there?'), createdAt: '2026-12-03T10:03:00Z' },
            { id: 'answer', role: 'assistant', content: 'Yes', agentInfo: PEPE },
            question('after-answer', 'Thank you!'),
          ]}
        />
      </BubblesProvider>,
    );
  });
  const r = renderer as unknown as ReactTestRenderer;
  const outgoing = r.root.findAll(
    (node) => (node.type as unknown) === 'ChatBubble' && node.props.side === 'user',
  );
  expect(outgoing.map(({ props }) => props.continuesAuthor)).toEqual([
    false,
    true,
    true,
    false,
    false,
  ]);
});

it('forwards only standalone text to Bloom for user messages and individual Gemie segments', () => {
  act(() => {
    renderer = create(
      <BubblesProvider value>
        <GemieThread
          conversationId="now"
          isLoading={false}
          threadRef={{ current: null }}
          messages={[
            {
              role: 'user',
              id: 'caption',
              content: [
                { type: 'text', text: '🚀' },
                { type: 'image_url', image_url: { url: 'photo' } },
              ],
            },
            { role: 'user', id: 'text', content: '🚀' },
            { role: 'assistant', id: 'agent', content: 'Listo\u2029🇪🇸', agentInfo: PEPE },
          ]}
        />
      </BubblesProvider>,
    );
  });
  const r = renderer as unknown as ReactTestRenderer;
  const bubbles = r.root.findAll((node) => (node.type as unknown) === 'ChatBubble');
  expect(bubbles.map(({ props }) => props.plainText)).toEqual([undefined, '🚀', 'Listo', '🇪🇸']);
});

it('quotes the selected bubble and a photo-only turn by identity and keeps shared or unsaved rows read-only', () => {
  const onReply = vi.fn();
  const messages: Message[] = [
    { role: 'user', id: 'photo', content: [{ type: 'image_url', image_url: { url: 'photo' } }] },
    { role: 'assistant', id: 'segments', content: 'First\u2029Second', agentInfo: PEPE },
    { role: 'assistant', id: 'local', content: 'Unstored', unsaved: true, agentInfo: PEPE },
  ];
  const previous = {
    role: 'assistant' as const,
    id: 'past',
    content: 'Other stretch',
    conversationId: 'prior',
    cursor: 'k',
  };
  const thread = (readOnly: boolean) => (
    <BubblesProvider value>
      <GemieThread
        conversationId="now"
        messages={messages}
        history={{ messages: [previous], loading: false }}
        isLoading={false}
        readOnly={readOnly}
        onReplyTarget={onReply}
        threadRef={{ current: null }}
      />
    </BubblesProvider>
  );
  act(() => {
    renderer = create(thread(false));
  });
  const r = renderer as unknown as ReactTestRenderer;
  const bubbles = () => r.root.findAll((node) => (node.type as unknown) === 'ChatBubble');
  const [past, photo, , second, local] = bubbles();
  expect(past?.props.onReply).toBeUndefined();
  expect(local?.props.onReply).toBeUndefined();
  expect(typeof photo?.props.onReact).toBe('function');
  expect(typeof second?.props.onReact).toBe('function');
  expect(local?.props.onReact).toBeUndefined();
  act(() => {
    photo?.props.onReply();
    second?.props.onReply();
  });
  expect(onReply.mock.calls).toEqual([
    [{ role: 'user', messageId: 'photo', text: expect.any(String) }],
    [
      {
        role: 'assistant',
        messageId: 'segments',
        segmentIndex: 1,
        authorName: 'Pepe',
        text: 'Second',
      },
    ],
  ]);
  act(() => r.update(thread(true)));
  expect(bubbles().every(({ props }) => props.onReply === undefined)).toBe(true);
  expect(bubbles().every(({ props }) => props.onReact === undefined)).toBe(true);
});

it('delivers complete Gemie bubbles, keeps the typing indicator between them and flushes when stopped', () => {
  const conversation = (content: string, streaming = true, source: 'voice' | 'text' = 'text') => (
    <BubblesProvider value>
      <GemieThread
        messages={[
          { id: 'm1', role: 'assistant', content, isStreaming: streaming, source, agentInfo: PEPE },
        ]}
        conversationId="c"
        threadRef={{ current: null }}
        isLoading={streaming}
      />
    </BubblesProvider>
  );
  act(() => {
    renderer = create(conversation('First'));
  });
  const r = renderer as unknown as ReactTestRenderer;
  const bubbles = () => r.root.findAll((node) => (node.type as unknown) === 'ChatBubble');
  expect(bubbles()).toHaveLength(0);
  expect(drawn(r)).toContain('Pepe is typing');
  expect(arrival.starts).toEqual([]);
  act(() => r.update(conversation('First\u2029')));
  expect(bubbles()).toHaveLength(1);
  act(() => r.update(conversation('First\u2029Draft of second')));
  expect(bubbles()).toHaveLength(1);
  expect(drawn(r)).not.toContain('Draft of second');
  expect(arrival.starts).toEqual(['gemie-bubble-arrival-m1-0']);
  expect(drawn(r)).toContain('Pepe is typing');
  act(() => r.update(conversation('First\u2029Draft of second', false)));
  expect(bubbles()).toHaveLength(2);
  expect(drawn(r)).toContain('Draft of second');
  expect(arrival.starts).toEqual(['gemie-bubble-arrival-m1-0', 'gemie-bubble-arrival-m1-1']);
  expect(drawn(r)).not.toContain('Pepe is typing');
  act(() => r.update(conversation('Live transcript', true, 'voice')));
  expect(drawn(r)).toContain('Live transcript');
  expect(arrival.starts).toHaveLength(2);
  act(() => r.unmount());
  act(() => {
    renderer = create(conversation('First\u2029Draft of second', false));
  });
  expect(arrival.starts).toHaveLength(2);
  const reloaded = renderer as unknown as ReactTestRenderer;
  arrival.reduced = true;
  act(() => reloaded.update(conversation('First\u2029Draft of second\u2029Next', true)));
  act(() => reloaded.update(conversation('First\u2029Draft of second\u2029Next', false)));
  expect(arrival.starts).toHaveLength(2);
});

it('opens a sent quote on the selected segment even when the original is outside the mounted window', () => {
  const replyTo = {
    messageId: 'original',
    role: 'assistant' as const,
    authorName: 'Pepe',
    segmentIndex: 1,
    text: 'Second',
  };
  const messages: Message[] = [
    { id: 'original', role: 'assistant', agentInfo: PEPE, content: 'First\u2029Second' },
    ...Array.from({ length: 60 }, (_, i) => ({
      id: String(i),
      role: 'user' as const,
      content: 'Later',
    })),
    { id: 'new', role: 'user', content: 'Tell me more', replyTo },
  ];
  act(() => {
    renderer = create(
      <BubblesProvider value>
        <GemieThread
          messages={messages}
          threadRef={{ current: null }}
          conversationId="c"
          isLoading={false}
        />
      </BubblesProvider>,
    );
  });
  const r = renderer as unknown as ReactTestRenderer;
  const bubbles = () => r.root.findAll((node) => (node.type as unknown) === 'ChatBubble');
  expect(bubbles().some(({ props }) => props.side === 'reply')).toBe(false);
  const sent = bubbles().find(({ props }) => props.replyTo);
  expect(sent?.props.replyTo).toEqual({ senderName: 'Pepe', preview: 'Second' });
  act(() => sent?.props.onPressReply());
  const restored = bubbles().filter(({ props }) => props.side === 'reply');
  expect(restored.map(({ props }) => typeof props.bubbleRef)).toEqual(['undefined', 'function']);
});

it('preserves the complete text for hosts with the original text-only reply callback', () => {
  const onReply = vi.fn();
  const body = 'Words longer than a reply preview. '.repeat(20).trim();
  const r = mount({
    onReply,
    messages: [{ id: 'local', role: 'assistant', content: body, agentInfo: PEPE, unsaved: true }],
  });
  const bubble = r.root.find((node) => (node.type as unknown) === 'ChatBubble');
  act(() => bubble.props.onReply());
  expect(onReply.mock.calls).toEqual([[body]]);
});

it('uses one message row for the person, Alia and a Gemie in the same group', () => {
  const r = mount({
    conversationId: 'room',
    messages: [
      { id: 'mine', role: 'user', content: 'Question' },
      {
        id: 'alia',
        role: 'assistant',
        agentInfo: ALIA_LEAD,
        content: 'Alia replies',
        isStreaming: true,
      },
      { id: 'pepe', role: 'assistant', agentInfo: PEPE, content: 'Pepe replies' },
    ],
  });
  const rows = r.root.findAll((node) => (node.type as unknown) === 'ChatBubble');
  expect(rows.map(({ props }) => [props.side, props.replyAppearance])).toEqual([
    ['user', undefined],
    ['reply', 'plain'],
    ['reply', 'surface'],
  ]);
  expect(drawn(r)).toContain('Alia replies');
  expect(drawn(r)).toContain('Pepe replies');
  expect(rows[0].props.selectionPart.messageId).toBe('mine');
  expect(rows[2].props.selectionPart.messageId).toBe('pepe');
});

it.each([false, true])(
  'a fresh send moves once from the lower trailing edge (RTL=%s)',
  async (rtl) => {
    const { I18nManager } = await import('react-native');
    const dir = I18nManager as { isRTL: boolean };
    const prior = dir.isRTL;
    dir.isRTL = rtl;
    try {
      const first: Message = { id: 'old', role: 'user', content: 'Previously sent' };
      const fresh: Message = { id: 'sent', role: 'user', content: 'Just sent' };
      const props = { isLoading: false, threadRef: { current: null } };
      const r = mount({ messages: [first] });
      act(() => r.update(<GemieThread {...props} messages={[first, fresh]} />));
      const motion = r.root.find((node) => (node.type as unknown) === 'BubbleMotion');
      expect(motion.props.style.transformOrigin).toBe(rtl ? 'left bottom' : 'right bottom');
      expect(motion.props.play.keyframes[0].translateX).toBe(rtl ? -5 : 5);
      expect(motion.props.play.keyframes[0].translateY).toBeGreaterThan(0);
      expect(motion.props.play.timing.duration).toBe(185);
      const row = r.root.find(
        (node) => node.props.message === fresh && node.props.presentedArrivals,
      );
      act(() => r.update(<ThreadRow {...(row.props as React.ComponentProps<typeof ThreadRow>)} />));
      expect(arrival.starts).toEqual(['gemie-bubble-arrival-sent-0']);
      expect(r.root.findAll((node) => (node.type as unknown) === 'BubbleMotion')).toHaveLength(0);
      act(() => r.unmount());
      renderer = null;
      arrival.reduced = true;
      const quiet = mount({ messages: [first] });
      act(() => quiet.update(<GemieThread {...props} messages={[first, fresh]} />));
      expect(arrival.starts).toHaveLength(1);
    } finally {
      dir.isRTL = prior;
    }
  },
);

it('staggers a finished push and remembers its delivery when its row remounts', () => {
  const user: Message = { id: 'user', role: 'user', content: 'What is next?' };
  const push: Message = {
    id: 'push',
    role: 'assistant',
    content: 'One\u2029Two\u2029Three',
    agentInfo: PEPE,
  };
  const r = mount({ messages: [user] });
  act(() =>
    r.update(
      <GemieThread
        messages={[user, push]}
        conversationId="c"
        isLoading={false}
        threadRef={{ current: null }}
      />,
    ),
  );
  const motions = r.root.findAll((node) => (node.type as unknown) === 'BubbleMotion');
  expect(motions.map(({ props }) => props.play.timing.delay ?? 0)).toEqual([0, 110, 220]);
  expect(motions.map(({ props }) => props.play.fill)).toEqual(['none', 'backwards', 'backwards']);
  expect(motions.every(({ props }) => props.play.timing.duration === 240)).toBe(true);
  const props = r.root.find(
    (node) => node.props.message === push && node.props.actions && node.props.presentedArrivals,
  ).props as React.ComponentProps<typeof ThreadRow>;
  act(() => r.update(<ThreadRow {...props} isNew />));
  expect(r.root.findAll((node) => (node.type as unknown) === 'BubbleMotion')).toHaveLength(0);
  expect(arrival.starts).toHaveLength(3);
});

it('shows local typing as long as the displayed assistant text is streaming', () => {
  const lead = { ...ALIA_LEAD, id: 'pepe', name: 'Pepe', isAlia: false };
  const reply: Message = { id: 'reply', role: 'assistant', content: '', isStreaming: true };
  const props: Props = {
    messages: [reply],
    participants: { lead, joined: [], directGemieId: lead.id },
    defaultAuthor: lead,
    isLoading: true,
    threadRef: { current: null },
  };
  const r = mount(props);
  const dots = () => r.root.findAll((node) => (node.type as unknown) === 'TypingDots');
  expect(dots()).toHaveLength(0);
  const writing = { ...reply, content: 'First thought.\u2029' };
  act(() => r.update(<GemieThread {...props} messages={[writing]} />));
  expect(dots()).toHaveLength(1);
  expect(drawn(r)).toContain('Pepe is typing');
  act(() => r.update(<GemieThread {...props} messages={[writing]} readOnly />));
  expect(dots()).toHaveLength(0);
  act(() =>
    r.update(
      <GemieThread {...props} isLoading={false} messages={[{ ...writing, isStreaming: false }]} />,
    ),
  );
  expect(dots()).toHaveLength(0);
});

it('keeps untagged DM replies and the exchange link while omitting the consulted speaker', () => {
  const lead = { ...ALIA_LEAD, id: 'pepe', name: 'Pepe', isAlia: false };
  const directMessages = requestedGreeting.map((message) =>
    message.role === 'assistant' && message.agentInfo === undefined
      ? {
          ...message,
          toolInvocations: [
            {
              toolCallId: 'direct-exchange',
              toolName: 'sendMessage',
              state: 'result' as const,
              result: { conversationId: 'exchange', from: lead, to: EUSEBIO },
            },
          ],
        }
      : message,
  );
  act(() => {
    renderer = create(
      <BubblesProvider value>
        <GemieThread
          messages={directMessages}
          participants={{ lead, joined: [], directGemieId: lead.id }}
          defaultAuthor={lead}
          isLoading={false}
          threadRef={{ current: null }}
        />
      </BubblesProvider>,
    );
  });
  const r = renderer as unknown as ReactTestRenderer;
  const identities = r.root.findAll((node) => (node.type as unknown) === 'AgentIdentity');
  expect(identities.map(({ props }) => props.name)).toEqual(['Pepe']);
  expect(drawn(r)).toContain('Listo, te saludaré');
  expect(drawn(r)).not.toContain('¡Hola! Ya pasaron tres minutos.');
  expect(
    r.root.findAll((node) => (node.type as unknown) === 'GemieConversationCard')[0]?.props.call,
  ).toMatchObject({ conversationId: 'exchange', to: { id: EUSEBIO.id } });
});

it('marks the first new reply while reading earlier messages and clears the divider at the end', () => {
  const threadRef = { current: null };
  const thread = (messages: Message[], isAtBottom: boolean) => (
    <BubblesProvider value>
      <GemieThread
        messages={messages}
        conversationId="c"
        isLoading={false}
        threadRef={threadRef}
        isAtBottom={isAtBottom}
      />
    </BubblesProvider>
  );
  act(() => {
    renderer = create(thread(requestedGreeting.slice(0, 2), false));
  });
  const r = renderer as unknown as ReactTestRenderer;
  const marker = 'chat.newMessages';
  expect(drawn(r)).not.toContain(marker);
  act(() => r.update(thread(requestedGreeting, false)));
  expect(drawn(r)).toContain(marker);
  expect(drawn(r).indexOf(marker)).toBeLessThan(drawn(r).indexOf('¡Hola!'));
  act(() => r.update(thread(requestedGreeting, true)));
  expect(drawn(r)).not.toContain(marker);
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
    const comments = renderer?.root.findByType(TurnDiffComments);
    expect(comments?.props).toMatchObject({ color: '#fff', comments: carried });
    expect(drawn(renderer!)).toContain('Please fix this');
  });
});
