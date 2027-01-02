import { DataProvider, Store } from '@oxy.so/bloom-data';
import React from 'react';
import type { View } from 'react-native';
import TestRenderer, { act } from 'react-test-renderer';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

/**
 * What the conversation stands on and speaks through, whoever mounts it: the ambient field behind
 * it, the composer or the call bar in front, the questions docked above the composer, the strip
 * of a question being rewritten, the closed composer of a usage limit, and the diff comments a
 * viewer in the thread puts in the message being written.
 *
 * ## A call and dictation never record at the same time
 *
 * Both take the microphone — dictation records a clip for Kaana to transcribe, a call streams it to
 * Alia's realtime session — and there is one microphone. So the rule is structural rather than a
 * lock: dictation lives in the composer (`useDictation` inside `GemieComposer`), and a call REPLACES
 * the composer with the call bar. Starting a call therefore unmounts the composer, and an unmounted
 * `useDictation` cancels its recording, releases the microphone and clears the shared dictation
 * state (pinned in `useDictation.test.tsx`). During the call there is no composer and so no way to
 * start dictating; ending it brings the composer back.
 *
 * The things that draw (composer, thread, call bar, ambient field) are probes that record what they
 * were given; the real hooks run under them, over a fake stream.
 */

const world = vi.hoisted(() => ({
  messages: [] as Record<string, unknown>[],
  isLoading: false,
  error: null as Error | null,
  appended: [] as { message: { role: string; content: unknown }; options: unknown }[],
  /** How the stream answers a send. */
  outcome: 'sent' as 'sent' | 'failed',
  /** What a diff viewer in the thread is given to write comments into. */
  diffDraft: null as
    | null
    | import('../../src/components/diff/diff-comments-context').DiffCommentsDraft,
  clearError: vi.fn(),
  signedIn: true,
  reader: 'u1',
  background: new Set<(value: string) => void>(),
  detached: vi.fn(),
  dialed: vi.fn(),
  hungUp: vi.fn(),
  creation: null as Promise<{ id: string }> | null,
  /** The mic button the composer was given while no call is open. */
  startVoice: null as null | (() => void),
  onPresented: null as null | (() => void),
  focusComposer: vi.fn(),
  composer: { mounts: 0, unmounts: 0, props: null as null | Record<string, any> },
  field: [] as Record<string, unknown>[],
  call: null as null | Record<string, unknown>,
  /** What the gemie suggested this turn: a new stretch of its thread, or nothing. */
  suggested: null as null | string,
  /** Every conversation the chat asked to create, by what it named. */
  created: [] as Record<string, unknown>[],
  /** The questions a coding CLI is asking, as the stream holds them. */
  approvals: [] as Record<string, unknown>[],
  settleApproval: vi.fn(),
  stopped: vi.fn(),
}));

vi.mock('react-native', async () => ({
  ...(await import('../support/style-stubs')).reactNativeStyles,
  View: 'View',
  Text: 'Text',
  useWindowDimensions: () => ({ width: 390, height: 780 }),
  AppState: {
    currentState: 'active',
    addEventListener: (_: string, listener: (value: string) => void) => {
      world.background.add(listener);
      return { remove: () => world.background.delete(listener) };
    },
  },
}));
vi.mock('react-native-reanimated', () => ({ useSharedValue: (value: number) => ({ value }) }));
vi.mock('react-native-safe-area-context', () => ({
  useSafeAreaInsets: () => ({ top: 0, bottom: 0, left: 0, right: 0 }),
}));
vi.mock('@oxy.so/bloom/theme', async () => ({
  ...(await import('../support/style-stubs')).bloomTokenStyles,
  useTheme: () => ({ isDark: false }),
}));
vi.mock('@oxy.so/bloom/styles', () => ({ BREAKPOINTS: { md: 768 } }));
vi.mock('@oxy.so/bloom/icons/RiArrowDownSLine', () => ({ RiArrowDownSLine: () => null }));
vi.mock('../../src/components/GemieChatHeader', () => ({
  GemieChatHeader: ({ trailing }: { trailing?: React.ReactNode }) => trailing ?? null,
}));
vi.mock('../../src/components/GemieRecentConversations', () => ({
  GemieRecentConversations: (props: Record<string, unknown>) =>
    React.createElement('Recent', props),
}));
vi.mock('@oxy.so/bloom/suggestion-stack', () => ({
  SuggestionStack: (props: import('@oxy.so/bloom/suggestion-stack').SuggestionStackProps) =>
    React.createElement('Deck', props, props.footer),
}));
vi.mock('../../src/components/thought/ThoughtPanel', () => ({ ThoughtPanel: () => null }));
vi.mock('../../src/hooks/useShareHandler', () => ({ useShareHandler: () => undefined }));
// A closed Bloom sheet unmounts every descendant, including the visual thread and its input.
vi.mock('@oxy.so/bloom/bottom-sheet', () => ({
  BottomSheet: React.forwardRef(function Sheet(
    props: { children: React.ReactNode; open?: boolean; onDismiss?: () => void },
    ref,
  ) {
    const [open, set] = React.useState(!!props.open);
    React.useImperativeHandle(ref, () => ({
      present: () => set(true),
      dismiss: () => {
        if (!open) return;
        set(false);
        props.onDismiss?.();
      },
    }));
    return open ? React.createElement('section', props) : null;
  }),
}));
vi.mock('../../src/lib/flights', () => ({
  GemieFlightsProvider: ({ children }: { children: React.ReactNode }) => children,
  ANCHORS: {
    welcome: 'lead:welcome',
    profile: 'participants',
    reply: (id: string) => `reply:${id}`,
  },
  leadToProfile: () => 'lead:to-profile',
}));
vi.mock('../../src/lib/agent-character', () => ({ readAgentCharacter: (value: unknown) => value }));
vi.mock('../../src/lib/alia-character', () => ({ ALIA_AVATAR: { preset: 'alia' } }));
vi.mock('../../src/runtime/agents', async (importOriginal) => ({
  ...(await importOriginal<Record<string, unknown>>()),
  useAgentProfile: () => ({ value: undefined, isLoading: false }),
  useAgentFeatures: () => ({ value: undefined, isLoading: false }),
}));
vi.mock('../../src/runtime/oxy-files', () => ({ useDocumentUpload: () => async () => 'file-1' }));
vi.mock('@oxy.so/bloom/agent-avatar', () => ({
  AgentAvatarProvider: ({ children }: { children: React.ReactNode }) => children,
  AgentAvatar: () => null,
  avatarBodyHex: () => '#00c972',
  resolveAvatarCharacter: (character: unknown) => character,
}));
vi.mock('@oxy.so/bloom/icons/RiFileTextLine', () => ({ RiFileTextLine: () => null }));
vi.mock('@oxy.so/services/ui/client', async () => ({
  ...(await import('../support/app-assertion-host')).hostWithoutAppAssertion,
  useOxy: () => ({
    currentLanguage: 'en',
    user: world.signedIn ? { id: world.reader } : null,
    isAuthenticated: world.signedIn,
  }),
  useAuth: () => ({
    canUsePrivateApi: world.signedIn,
    user: world.signedIn ? { id: world.reader } : undefined,
    isPrivateApiPending: false,
    signIn: async () => undefined,
  }),
}));
vi.mock('@oxy.so/core', () => ({ getAccountDisplayName: () => 'Nate' }));
vi.mock('@oxy.so/bloom/toast', () => ({
  toast: { error: vi.fn(), info: vi.fn(), warning: vi.fn() },
}));
vi.mock('../../src/components/GemieBetweenGemies', () => ({ GemieBetweenGemies: () => null }));
vi.mock('../../src/components/GemieParticipants', () => ({
  GemieParticipants: () => null,
  groupFirstSend: () => [],
}));
vi.mock('../../src/components/InertWhen', () => ({
  InertWhen: ({ children }: { children?: unknown }) => children,
}));
vi.mock('@oxy.so/bloom/button', () => ({
  Button: (props: { onPress?: () => void; accessibilityLabel?: string }) => {
    if (props.accessibilityLabel === 'Start voice') world.startVoice = props.onPress ?? null;
    return React.createElement('Button', props);
  },
}));
vi.mock('@oxy.so/bloom/ai-chat', () => ({
  AiChatContainer: ({
    header,
    actions,
    composer,
    composerScrimExtent,
    background,
    children,
  }: {
    header?: React.ReactNode;
    actions?: React.ReactNode;
    composer: React.ReactNode;
    composerScrimExtent?: string;
    background: React.ReactNode;
    children: React.ReactNode;
  }) =>
    React.createElement(
      'Container',
      { composerScrimExtent },
      header,
      actions,
      background,
      children,
      composer,
    ),
}));
vi.mock('@oxy.so/bloom/avatar-flight', () => ({
  AvatarFlightLayer: () => null,
  useAvatarJoin: ({ arrivals }: { arrivals: Array<{ agent: unknown }> }) =>
    arrivals.map((arrival) => arrival.agent),
  useAvatarFlights: () => ({ launch: async () => {}, anchor: () => undefined }),
}));
vi.mock('@oxy.so/bloom/chat-screen', () => ({ ScrollToBottomButton: () => null }));
vi.mock('@oxy.so/bloom/typography', () => ({ Text: 'Text' }));
vi.mock('@oxy.so/bloom/icons/RiEditLine', () => ({ RiEditLine: () => null }));
vi.mock('@oxy.so/bloom/icons/RiImageLine', () => ({ RiImageLine: () => null }));
vi.mock('../../src/lib/keyboard', () => ({ KeyboardSafeAreaFloor: () => null }));
vi.mock('../../src/lib/power-level-options', () => ({
  buildPowerLevelOptions: () => [{ id: 'auto' }],
}));
vi.mock('../../src/components/AmbientField', () => ({
  AmbientField: (props: Record<string, unknown>) => {
    world.field.push(props);
    return React.createElement('AmbientField', props);
  },
}));
vi.mock('../../src/components/thread/GemieThread', async () => {
  const { useDiffCommentsDraft } = await import('../../src/components/diff/diff-comments-context');
  return {
    GemieThread: (props: Record<string, unknown>) => {
      world.diffDraft = useDiffCommentsDraft();
      return React.createElement(
        'Thread',
        props,
        props.emptyOwnsViewport ? (props.empty as React.ReactNode) : null,
      );
    },
  };
});
vi.mock('../../src/components/thread/ThreadSearch', () => ({ ThreadSearch: () => null }));
vi.mock('../../src/components/thread/ThreadFindBar', () => ({
  ThreadFindBar: (props: Record<string, unknown>) => React.createElement('FindBar', props),
}));
vi.mock('../../src/components/thread/ThreadTurns', () => ({
  LONG_THREAD_TURNS: 6,
  ThreadTurnList: (props: Record<string, unknown>) => React.createElement('TurnList', props),
  ThreadTurnsButton: (props: Record<string, unknown>) => React.createElement('TurnsButton', props),
}));
vi.mock('../../src/components/thread/UsageLimitNotice', () => ({ UsageLimitNotice: () => null }));
vi.mock('../../src/components/thread/FollowUpStatus', () => ({ FollowUpStatus: () => null }));
vi.mock('../../src/components/GemieWelcomeMessage', () => ({ GemieWelcomeMessage: () => null }));
vi.mock('../../src/components/GemieComposer', () => ({
  GemieComposer: (props: Record<string, any>) => {
    React.useImperativeHandle(props.inputRef, () => ({ focus: world.focusComposer }));
    React.useEffect(() => {
      world.composer.mounts += 1;
      return () => {
        world.composer.unmounts += 1;
      };
    }, []);
    world.composer.props = props;
    return props.emptyAction ?? null;
  },
}));
vi.mock('../../src/components/GemieGroupWelcome', () => ({ GemieGroupWelcome: () => null }));
vi.mock('../../src/components/VoiceModeIcon', () => ({ VoiceModeIcon: () => null }));
vi.mock('../../src/components/voice/GemieVoiceCall', () => ({
  GemieVoiceCall: (props: Record<string, unknown>) => {
    world.call = props;
    React.useEffect(() => {
      world.dialed();
      return () => {
        world.hungUp();
      };
    }, []);
    return React.createElement('VoiceCall', props);
  },
}));
vi.mock('../../src/hooks/useTTS', () => ({
  useTTS: () => ({
    readAloud: () => {},
    playbackState: 'idle',
    ttsWaveAmplitude: 0,
    activeMessageId: null,
  }),
}));
vi.mock('../../src/hooks/useAmbientWave', () => ({
  useAmbientWave: () => ({ waveAmplitude: 0, agentState: 'idle', intensity: 0.4 }),
}));
vi.mock('../../src/hooks/useFocusWhenPresented', () => ({
  useFocusWhenPresented: (progress: unknown, focus: () => void) => {
    world.onPresented = progress ? focus : null;
  },
}));
vi.mock('../../src/hooks/useImagePicker', () => ({
  useImagePicker: () => ({ pickImage: async () => [] }),
}));
vi.mock('../../src/hooks/useSoundEffects', () => ({ useVoiceSoundEffects: () => {} }));
vi.mock('../../src/lib/image-data-url', () => ({ imageUriToDataUrl: async (u: string) => u }));
vi.mock('../../src/runtime/use-agent-activity', () => ({ useAgentActivity: () => ({}) }));
vi.mock('../../src/runtime/use-conversation-stream', () => ({
  useConversationStream: () => ({
    messages: world.messages,
    append: async (message: { role: string; content: unknown }, options?: unknown) => {
      world.appended.push({ message, options });
      return world.outcome;
    },
    isLoading: world.isLoading,
    error: world.error,
    clearError: world.clearError,
    setMessages: () => {},
    stop: world.stopped,
    detach: world.detached,
    suggestedNewConversation: world.suggested,
    dismissSuggestedNewConversation: () => {},
    agentRun: null,
    approvals: world.approvals,
    settleApproval: world.settleApproval,
    failedTurn: null,
    usageLimitedRef: { current: false },
    retryFailedTurn: async () => 'sent',
    clearFailedTurn: () => {},
    turnOptionsOf: () => undefined,
  }),
}));
vi.mock('../../src/runtime/conversations', () => ({
  useConversation: () => ({ value: undefined, error: null, isLoading: false, isFetching: false }),
  useCreateConversation: () => ({
    run: async (params: Record<string, unknown>) => {
      world.created.push(params);
      return world.creation ?? { id: 'made' };
    },
  }),
  useDeleteConversation: () => ({ run: async () => {} }),
  useMarkConversationRead: () => () => undefined,
  useConversationsClient: () => ({}),
  useRefreshConversation: () => () => undefined,
  useClearConversation: () => ({ run: async () => {} }),
}));
vi.mock('../../src/runtime/attachment-utils', () => ({
  buildMessageContent: async (text: string) => ({ content: text, dropped: [] }),
}));

import {
  type GemieChatState,
  GemieChatContent as TextChatContent,
} from '../../src/components/GemieChatContent';
import { withVoiceCall } from '../../src/components/voice/withVoiceCall';
import { useComposerDraftStore } from '../../src/runtime/composer-draft-store';
import { useGemieActivityStore } from '../../src/lib/activity-store';
import { UsageLimitError } from '../../src/runtime/usage-limit-error';
import { UsageLimitNotice } from '../../src/components/thread/UsageLimitNotice';
import { useVoiceCallRequests } from '../../src/lib/voice-call-request';
import { useConversationStore } from '../../src/runtime/conversation-store';
import {
  createDiffComment,
  selectDiffLines,
  splitTurnText,
} from '../../src/runtime/thread/diff-comments';
import { GemieRuntimeProvider } from '../../src/runtime/config';
import {
  GemieAskProvider,
  type GemieWelcomeCard,
  useAskGemie,
  useAskGemieLauncher,
} from '../../src/ask-lean';
import type { VoiceSessionProps, VoiceSessionState } from '../../src/types';

/** The chat as the root entry exports it: with the (mocked) call handed down. */
const GemieChatContent = withVoiceCall(TextChatContent, 'GemieChatContent');

Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });

let renderer: TestRenderer.ReactTestRenderer | undefined;

function tree(props: React.ComponentProps<typeof GemieChatContent> = {}) {
  return (
    <DataProvider store={new Store()}>
      <GemieChatContent conversationId="c1" {...props} />
    </DataProvider>
  );
}
function mount(props?: React.ComponentProps<typeof GemieChatContent>) {
  act(() => {
    renderer = TestRenderer.create(tree(props));
  });
}
const update = (props?: React.ComponentProps<typeof GemieChatContent>) =>
  act(() => renderer?.update(tree(props)));

const draftOf = () => useComposerDraftStore.getState().drafts.c1;
const composer = () => world.composer.props as Record<string, any>;
const press = () => act(async () => world.startVoice?.());

beforeEach(() => {
  world.messages = [];
  world.isLoading = false;
  world.error = null;
  world.appended = [];
  world.outcome = 'sent';
  world.diffDraft = null;
  world.signedIn = true;
  world.reader = 'u1';
  world.dialed.mockClear();
  world.hungUp.mockClear();
  world.creation = null;
  world.detached.mockClear();
  world.startVoice = null;
  world.onPresented = null;
  world.focusComposer.mockClear();
  world.composer = { mounts: 0, unmounts: 0, props: null };
  world.field = [];
  world.call = null;
  world.suggested = null;
  world.created = [];
  world.approvals = [];
  world.settleApproval.mockReset();
  world.stopped.mockReset();
  world.clearError.mockClear();
  useVoiceCallRequests.getState().clear();
  useComposerDraftStore.setState({ account: 'u1', drafts: {} });
  useGemieActivityStore.setState({ local: {} });
});
afterEach(() => {
  act(() => renderer?.unmount());
  renderer = undefined;
});

let commands: ReturnType<typeof useAskGemie>;
let minimized: ReturnType<typeof useAskGemieLauncher>;
function Launcher({ visible }: { visible: boolean }) {
  commands = useAskGemie();
  minimized = useAskGemieLauncher({ visible });
  return null;
}

describe('the Ask welcome and its real draft', () => {
  const data = new Store();
  const cards: readonly GemieWelcomeCard[] = [
    {
      id: 'idea',
      icon: '💡',
      title: 'An idea',
      body: 'Help me develop one',
      actionLabel: 'Use',
      prompt: 'My idea is ',
    },
    {
      id: 'start',
      icon: '🧭',
      title: 'A start',
      body: 'Make a plan',
      actionLabel: 'Use',
      prompt: 'I would like to start ',
    },
  ];
  const view = (items = cards, recent = true) => (
    <DataProvider store={data}>
      <GemieAskProvider
        preload={false}
        welcomeCards={items}
        recentConversations={recent}
        labels={{ greetingNamed: () => 'Hello, what’s next?' }}
        welcomeSuggestions={[{ id: 'idea', text: 'An idea' }]}
      >
        <Launcher visible />
      </GemieAskProvider>
    </DataProvider>
  );
  const mountCards = async (items = cards, recent = true) => {
    await act(async () => {
      renderer = TestRenderer.create(view(items, recent));
      await import('../../src/components/GemieAskSheetLean');
    });
    await act(async () => commands.ask());
  };
  const decks = () => renderer?.root.findAllByType('Deck' as never) ?? [];
  const deck = () => decks()[0];
  const recents = () => renderer?.root.findAllByType('Recent' as never) ?? [];
  const fade = () => renderer?.root.findByType('Container' as never).props.composerScrimExtent;
  const sheets = () => renderer?.root.findAllByType('section') ?? [];

  it('offers one scrollable stack with the split greeting, recent chats and no duplicate lines or keyboard', async () => {
    await mountCards();
    act(() => world.onPresented?.());
    expect(world.focusComposer).not.toHaveBeenCalled();
    expect(sheets()[0].props).toMatchObject({ sizing: 'fill', scrollable: false });
    expect(fade()).toBe('edge');
    expect(decks()).toHaveLength(1);
    expect(deck().props).toMatchObject({
      greeting: 'Hello,',
      subtitle: 'what’s next?',
      items: cards,
      actionDisabled: false,
    });
    expect(recents()).toHaveLength(1);
    expect(composer().suggestions.completions).toEqual([]);
    expect(composer().value).toBe('');
    expect(world.appended).toEqual([]);
    expect(world.created).toEqual([]);
  });

  it('edits a selected prompt in place, stops repeat presses and enables proposals again after clearing', async () => {
    await mountCards(cards, false);
    expect(recents()).toEqual([]);
    const stack = deck();
    const select = stack.props.onSelect;
    act(() => select('unknown'));
    expect(world.focusComposer).not.toHaveBeenCalled();
    act(() => {
      select('start');
      select('idea');
    });
    expect(world.focusComposer).toHaveBeenCalledTimes(1);
    expect(composer().value).toBe(cards[1].prompt);
    expect(stack).toBe(deck());
    expect(stack.props.actionDisabled).toBe(true);
    act(() => composer().onValueChange('My own draft'));
    act(() => select('idea'));
    expect(composer().value).toBe('My own draft');
    expect(world.composer.mounts).toBe(1);
    act(() => composer().onValueChange(''));
    expect(stack.props.actionDisabled).toBe(false);
    expect(world.appended).toEqual([]);
    expect(world.created).toEqual([]);
  });

  it('keeps a launcher draft editable and visible when the sheet finishes presenting', async () => {
    await mountCards();
    act(() => commands.dismiss());
    await act(async () => commands.askDraft('Already offered'));
    act(() => world.onPresented?.());
    expect(world.focusComposer).toHaveBeenCalledTimes(1);
    expect(deck().props.actionDisabled).toBe(true);
    act(() => deck().props.onSelect('idea'));
    expect(composer().value).toBe('Already offered');
    expect(world.appended).toEqual([]);
  });

  it('checks the current activity and attachments even before React repaints', async () => {
    await mountCards();
    const select = deck().props.onSelect;
    const activity = useGemieActivityStore.getState();
    act(() => {
      activity.setLocal('other', 'thinking');
      select('idea');
    });
    expect(deck().props.actionDisabled).toBe(true);
    act(() => activity.setLocal('other', 'idle'));
    const store = useComposerDraftStore.getState();
    act(() => {
      store.addAttachment(store.address(null), {
        id: 'a',
        uri: 'file:///fixture',
        name: 'Attachment',
        size: 1,
        type: 'image',
        mimeType: 'image/png',
      });
      select('idea');
    });
    expect(deck().props.actionDisabled).toBe(true);
    expect(composer().value).toBe('');
    expect(composer().attachments).toHaveLength(1);
    expect(world.focusComposer).not.toHaveBeenCalled();
  });

  it('keeps a covered stack inert, preserves recents and drops late selections after an account change', async () => {
    await mountCards();
    const select = deck().props.onSelect;
    act(() => recents()[0].props.onOpen('stored'));
    expect(sheets()).toHaveLength(2);
    expect(sheets()[1].props.sizing).toBeUndefined();
    expect(decks()).toHaveLength(1);
    expect(deck().props.actionDisabled).toBe(true);
    act(() => select('idea'));
    expect(useComposerDraftStore.getState().drafts).toEqual({});
    act(() => sheets()[1].props.onDismiss());
    expect(deck().props.actionDisabled).toBe(false);
    world.reader = 'u2';
    await act(async () => renderer?.update(view()));
    await act(async () => commands.ask());
    act(() => select('idea'));
    expect(useComposerDraftStore.getState()).toMatchObject({ account: 'u2', drafts: {} });
    expect(world.focusComposer).not.toHaveBeenCalled();
  });

  it('drops a card press during voice and resumes the same room without touching the draft', async () => {
    await mountCards();
    const select = deck().props.onSelect;
    await act(async () => commands.startVoice());
    expect(world.dialed).toHaveBeenCalledTimes(1);
    expect(decks()).toEqual([]);
    act(() => commands.minimize());
    expect(minimized?.mode).toBe('voice');
    act(() => select('start'));
    act(() => commands.resumeSession());
    expect(world.dialed).toHaveBeenCalledTimes(1);
    expect(world.focusComposer).not.toHaveBeenCalled();
    expect(useComposerDraftStore.getState().drafts).toEqual({});
    act(() => commands.endVoice());
    expect(world.hungUp).toHaveBeenCalledTimes(1);
  });

  it('keeps the ordinary welcome suggestions, content sizing and focus for an empty card list', async () => {
    await mountCards([]);
    expect(decks()).toEqual([]);
    expect(sheets()[0].props.sizing).toBeUndefined();
    expect(fade()).toBeUndefined();
    expect(composer().suggestions.completions[0].suggestion.text).toBe('An idea');
    act(() => world.onPresented?.());
    expect(world.focusComposer).toHaveBeenCalledTimes(1);
  });
});

describe('the public Ask launcher with its real session and a simulated room', () => {
  const data = new Store();
  function app(visible = true, key = 'home', blocked = false) {
    return (
      <DataProvider store={data}>
        <GemieAskProvider
          preload={false}
          voice={blocked ? { canStartVoice: () => 'plan-required' } : {}}
        >
          <Launcher key={key} visible={visible} />
        </GemieAskProvider>
      </DataProvider>
    );
  }
  const open = async (visible = true, blocked = false) => {
    await act(async () => {
      renderer = TestRenderer.create(app(visible, 'home', blocked));
      await import('../../src/components/GemieAskSheetLean');
    });
  };
  const sheets = () => renderer?.root.findAllByType('section');
  const buttons = () => renderer?.root.findAllByType('Button' as never) ?? [];
  const room = () => world.call as unknown as VoiceSessionProps;

  it('takes the current launcher ref on each press and preserves personal text', async () => {
    const home = React.createRef<React.ComponentRef<typeof View>>();
    const profile = React.createRef<React.ComponentRef<typeof View>>();
    await open();
    await act(async () => commands.openLauncher(home, 'An editable prompt'));
    expect(sheets()?.[0].props.origin).toBe(home);
    expect(composer().value).toBe('An editable prompt');
    act(() => composer().onValueChange('My changes'));
    act(() => commands.dismiss());
    await act(async () => commands.openLauncher(profile, 'Another prompt'));
    expect(sheets()?.[0].props.origin).toBe(profile);
    expect(composer().value).toBe('My changes');
    expect(world.appended).toEqual([]);
    act(() => commands.dismiss());
    await act(async () => commands.ask());
    expect(sheets()?.[0].props.origin).toBeUndefined();
  });

  it('resumes a minimized call from the new launcher without applying its suggestion', async () => {
    const profile = React.createRef<React.ComponentRef<typeof View>>();
    await open();
    await act(async () => commands.startVoice());
    act(() => commands.minimize());
    act(() => commands.openLauncher(profile, 'Ignored'));
    expect(sheets()?.[0].props.origin).toBe(profile);
    expect(minimized).toBeNull();
    expect(world.dialed).toHaveBeenCalledTimes(1);
    expect(useComposerDraftStore.getState().drafts).toEqual({});
    act(() => commands.minimize());
    act(() => commands.resumeSession());
    expect(sheets()?.[0].props.origin).toBeUndefined();
    expect(world.dialed).toHaveBeenCalledTimes(1);
    expect(world.appended).toEqual([]);
  });

  it('keeps one room through minimization, follows the speaker, mutes and hangs up', async () => {
    await open();
    expect(sheets()).toHaveLength(0);
    expect(world.dialed).not.toHaveBeenCalled();
    await act(async () => commands.startVoice());
    expect(sheets()).toHaveLength(1);
    expect(world.dialed).toHaveBeenCalledTimes(1);
    expect(room().conversationId).toBe('made');
    expect(minimized).toBeNull();
    const toggleMute = vi.fn();
    const state: VoiceSessionState = {
      isConnected: true,
      agentState: 'listening',
      callState: { kind: 'user-speaking' },
      isMuted: false,
      toggleMute,
      waveAmplitude: { value: 0 } as VoiceSessionState['waveAmplitude'],
      messages: [
        { id: 'p', role: 'user', content: '  Hello there ', isStreaming: true, timestamp: 1 },
      ],
    };
    act(() => room().onStateChange(state));
    const button = buttons().find(
      (item) => item.props.accessibilityLabel === 'Minimize and keep the call active',
    );
    expect(button).toBeDefined();
    act(() => button?.props.onPress());
    expect(sheets()).toHaveLength(0);
    expect(world.hungUp).not.toHaveBeenCalled();
    expect(commands.canSuggestDraft).toBe(false);
    expect(minimized).toEqual({
      mode: 'voice',
      role: 'user',
      speaker: 'user',
      phraseId: 'user-p',
      text: 'Hello there ',
      isFinal: false,
      isMuted: false,
    });
    act(() => commands.toggleMute());
    expect(toggleMute).toHaveBeenCalledTimes(1);
    act(() =>
      room().onStateChange({
        ...state,
        isMuted: true,
        callState: { kind: 'speaking' },
        messages: [{ ...state.messages[0], isStreaming: false }],
      }),
    );
    expect(minimized).toMatchObject({
      text: 'Hello there',
      role: 'user',
      speaker: 'alia',
      isFinal: true,
      isMuted: true,
    });
    act(() => renderer?.update(app(true, 'resized')));
    expect(world.hungUp).not.toHaveBeenCalled();
    act(() => commands.resumeSession());
    expect(minimized).toBeNull();
    expect(sheets()).toHaveLength(1);
    expect(world.dialed).toHaveBeenCalledTimes(1);
    expect(world.created).toHaveLength(1);
    act(() => commands.minimize());
    act(() => commands.endVoice());
    expect(world.hungUp).toHaveBeenCalledTimes(1);
    expect(minimized).toBeNull();
    expect(world.appended).toEqual([]);
    expect(commands.canSuggestDraft).toBe(true);
  });

  it.each(['indicator', 'background', 'account', 'sign-out', 'dismiss'] as const)(
    'releases the hidden room on %s',
    async (reason) => {
      await open();
      await act(async () => commands.startVoice());
      act(() => commands.minimize());
      expect(minimized?.mode).toBe('voice');
      act(() => {
        if (reason === 'indicator') renderer?.update(app(false));
        if (reason === 'background')
          for (const listener of world.background) listener('background');
        if (reason === 'account') {
          world.reader = 'other';
          renderer?.update(app());
        }
        if (reason === 'sign-out') {
          world.signedIn = false;
          renderer?.update(app());
        }
        if (reason === 'dismiss') commands.dismiss();
      });
      expect(world.hungUp).toHaveBeenCalledTimes(1);
      expect(minimized).toBeNull();
      act(() => commands.resumeSession());
      expect(sheets()).toHaveLength(0);
      expect(world.dialed).toHaveBeenCalledTimes(1);
    },
  );

  it('keeps the call in front without an indicator, and a regular dismissal hangs up', async () => {
    await open(false);
    await act(async () => commands.startVoice());
    act(() => commands.minimize());
    expect(sheets()).toHaveLength(1);
    expect(minimized).toBeNull();
    act(() => commands.dismiss());
    expect(world.hungUp).toHaveBeenCalledTimes(1);
    expect(sheets()).toHaveLength(0);
  });

  it('treats Back as a definitive close, even when there is a launcher', async () => {
    await open();
    await act(async () => commands.startVoice());
    act(() => {
      expect(sheets()?.[0].props.onDismissAttempt('back')).toBe(true);
      sheets()?.[0].props.onDismiss();
    });
    expect(world.hungUp).toHaveBeenCalledTimes(1);
    expect(minimized).toBeNull();
    expect(sheets()).toHaveLength(0);
  });

  it('handles an immediate return and discards stale presses at the account boundary', async () => {
    await open();
    await act(async () => commands.startVoice());
    const previous = commands;
    act(() => {
      commands.minimize();
      commands.resumeSession();
    });
    expect(sheets()).toHaveLength(1);
    expect(world.dialed).toHaveBeenCalledTimes(1);
    expect(world.hungUp).not.toHaveBeenCalled();
    act(() => {
      commands.minimize();
      world.reader = 'other';
      renderer?.update(app());
    });
    expect(minimized).toBeNull();
    expect(world.hungUp).toHaveBeenCalledTimes(1);
    await act(async () => commands.startVoice());
    act(() => {
      previous.endVoice();
      previous.dismiss();
      previous.startVoice();
      previous.minimize();
    });
    expect(world.dialed).toHaveBeenCalledTimes(2);
    expect(world.hungUp).toHaveBeenCalledTimes(1);
    expect(sheets()).toHaveLength(1);
    expect(minimized).toBeNull();
  });

  it.each(['visibilitychange', 'pagehide'])(
    'hangs up on web %s and never redials on return',
    async (event) => {
      const tab = Object.assign(new EventTarget(), { visibilityState: 'visible' });
      const browser = new EventTarget();
      vi.stubGlobal('document', tab);
      vi.stubGlobal('window', browser);
      try {
        await open();
        await act(async () => commands.startVoice());
        act(() => commands.minimize());
        expect(minimized?.mode).toBe('voice');
        act(() => {
          if (event === 'pagehide') browser.dispatchEvent(new Event(event));
          else {
            tab.visibilityState = 'hidden';
            tab.dispatchEvent(new Event(event));
          }
        });
        expect(world.hungUp).toHaveBeenCalledTimes(1);
        expect(minimized).toBeNull();
        act(() => {
          tab.visibilityState = 'visible';
          tab.dispatchEvent(new Event('visibilitychange'));
          commands.resumeSession();
        });
        expect(world.dialed).toHaveBeenCalledTimes(1);
        expect(sheets()).toHaveLength(0);
      } finally {
        act(() => renderer?.unmount());
        renderer = undefined;
        vi.unstubAllGlobals();
      }
    },
  );

  it('never replays the first turn when the visible thread remounts', async () => {
    await open();
    await act(async () => commands.ask(undefined, { text: 'Fixture turn' }));
    expect(world.created).toHaveLength(1);
    expect(world.appended).toHaveLength(1);
    world.isLoading = true;
    world.messages = [
      { role: 'assistant', id: 'line', isStreaming: true, content: 'Fixture reply' },
    ];
    act(() => renderer?.update(app()));
    act(() => commands.minimize());
    expect(minimized?.text).toBe('Fixture reply');
    await act(async () => commands.resumeSession());
    expect(world.created).toHaveLength(1);
    expect(world.appended).toHaveLength(1);
    expect(sheets()).toHaveLength(2);
  });

  it('detaches the hidden reader on an account switch without invoking Stop', async () => {
    await open();
    world.isLoading = true;
    world.messages = [
      { role: 'assistant', id: 'line', isStreaming: true, content: 'Scoped reply' },
    ];
    await act(async () => commands.resume(undefined, 'fixture'));
    act(() => commands.minimize());
    expect(minimized?.text).toBe('Scoped reply');
    act(() => {
      world.reader = 'other';
      renderer?.update(app());
    });
    expect(world.detached).toHaveBeenCalled();
    expect(world.stopped).not.toHaveBeenCalled();
    expect(minimized).toBeNull();
    expect(sheets()).toHaveLength(0);
  });

  it('uses the ordinary plan gate before a call or conversation is created', async () => {
    await open(true, true);
    await act(async () => commands.startVoice());
    expect(world.created).toEqual([]);
    expect(world.dialed).not.toHaveBeenCalled();
    expect(minimized).toBeNull();
  });

  it('cancels an opening even before the lazy module presents it', async () => {
    await open();
    await act(async () => {
      commands.startVoice();
      commands.endVoice();
    });
    expect(world.created).toEqual([]);
    expect(sheets()).toHaveLength(0);
    expect(world.dialed).not.toHaveBeenCalled();
  });

  it.each(['end', 'dismiss', 'background', 'account'] as const)(
    'does not dial when %s wins a pending conversation',
    async (action) => {
      await open();
      let complete: (value: { id: string }) => void = () => {};
      world.creation = new Promise((resolve) => {
        complete = resolve;
      });
      await act(async () => commands.startVoice());
      expect(world.created).toHaveLength(1);
      act(() => {
        if (action === 'end') commands.endVoice();
        if (action === 'dismiss') commands.dismiss();
        if (action === 'background')
          for (const listener of world.background) listener('background');
        if (action === 'account') {
          world.reader = 'next';
          renderer?.update(app());
        }
      });
      await act(async () => complete({ id: 'made' }));
      expect(world.dialed).not.toHaveBeenCalled();
      expect(useVoiceCallRequests.getState().request).toBeNull();
      expect(minimized).toBeNull();
    },
  );

  it('follows only the streaming reply and resumes the same thread without sending', async () => {
    await open();
    world.isLoading = true;
    world.messages = [{ role: 'user', id: 'u', content: 'Private question' }];
    await act(async () => commands.resume(undefined, 'existing'));
    expect(sheets()).toHaveLength(2);
    act(() => commands.minimize());
    expect(sheets()).toHaveLength(0);
    expect(minimized).toMatchObject({ mode: 'reply', text: '', phraseId: 'answering' });
    world.messages = [
      { role: 'assistant', id: 'm', content: `prefix${'🌼'.repeat(140)} `, isStreaming: true },
    ];
    act(() => renderer?.update(app()));
    expect(minimized).toMatchObject({ mode: 'reply', text: '🌼'.repeat(140), phraseId: 'm' });
    expect(world.detached).not.toHaveBeenCalled();
    act(() => commands.ask());
    expect(sheets()).toHaveLength(2);
    expect(minimized).toBeNull();
    expect(world.appended).toEqual([]);
    act(() => commands.minimize());
    world.isLoading = false;
    act(() => renderer?.update(app()));
    expect(minimized).toBeNull();
    expect(sheets()).toHaveLength(0);
    expect(world.stopped).not.toHaveBeenCalled();
  });
});

describe('a call replaces dictation', () => {
  it("draws the composer — dictation's only door — until a call starts, and the call bar instead of it during one", async () => {
    mount();
    expect(world.composer.mounts).toBe(1);
    expect(renderer?.root.findAllByType('VoiceCall' as never)).toHaveLength(0);

    await press();

    // Unmounted, not hidden: an unmounted `useDictation` is what lets go of the microphone.
    expect(world.composer.unmounts).toBe(1);
    expect(renderer?.root.findAllByType('VoiceCall' as never)).toHaveLength(1);
  });

  it('keeps the draft across the call', async () => {
    mount();
    act(() => composer().onValueChange('dictado a medias'));
    await press();

    expect(draftOf()?.text).toBe('dictado a medias');
    expect(world.call).not.toBeNull();
  });

  it('is not offered where the host made the chat text-only', () => {
    mount({ voice: false });
    expect(composer().emptyAction).toBeUndefined();
  });

  it('is not offered by the text-only entry, which has no call to draw, whatever `voice` says', () => {
    act(() => {
      renderer = TestRenderer.create(
        <DataProvider store={new Store()}>
          <TextChatContent conversationId="c1" voice={{}} />
        </DataProvider>,
      );
    });
    expect(world.composer.mounts).toBe(1);
    expect(composer().emptyAction).toBeUndefined();
    expect(world.startVoice).toBeNull();
  });
});

describe('the ambient field behind the chat', () => {
  it('is exactly one layer, and it runs while the screen is on show', () => {
    mount();
    expect(renderer?.root.findAllByType('AmbientField' as never)).toHaveLength(1);
    expect(world.field.at(-1)?.paused).toBe(false);
  });

  it('pauses while another route covers the screen', () => {
    mount({ isFocused: false });
    expect(world.field.at(-1)?.paused).toBe(true);
  });

  it('is the screen’s shape unless the frame is a sheet', () => {
    mount();
    expect(world.field.at(-1)?.layout).toBe('screen');
    update({ layout: 'sheet' });
    expect(world.field.at(-1)?.layout).toBe('sheet');
  });

  it('gives the empty chat the field at its full strength, and a conversation the quiet one', () => {
    mount();
    expect(world.field.at(-1)?.intensity).toBe(1);
    world.messages = [{ id: 'm1', role: 'user', content: 'hi' }];
    update();
    expect(world.field.at(-1)?.intensity).toBe(0.4);
  });
});

describe("Alia's questions", () => {
  const asked = {
    id: 'a1',
    role: 'assistant',
    content: '',
    toolInvocations: [
      {
        toolCallId: 't1',
        toolName: 'askUserQuestion',
        state: 'result',
        args: {
          questions: [{ question: 'Which one?', options: [{ label: 'A' }, { label: 'B' }] }],
        },
      },
    ],
  };

  it('are asked above the composer, and the answer is sent as the next message', () => {
    world.messages = [asked];
    mount();

    const questions = composer().questions as { items: unknown[]; onSubmit: (m: string) => void };
    expect(questions.items).toHaveLength(1);
    questions.onSubmit('A');
    expect(world.appended).toEqual([
      {
        message: { role: 'user', content: 'A' },
        options: { mcpServerId: null, skillNames: [] },
      },
    ]);
  });

  it('are not asked while she is still answering, or once anything follows them', () => {
    world.messages = [asked];
    world.isLoading = true;
    mount();
    expect(composer().questions.items).toHaveLength(0);

    world.isLoading = false;
    world.messages = [asked, { id: 'u2', role: 'user', content: 'A' }];
    update();
    expect(composer().questions.items).toHaveLength(0);
  });
});

describe('rewriting a question', () => {
  const thread = [
    { id: 'u1', role: 'user', content: 'first question' },
    { id: 'a1', role: 'assistant', content: 'first answer' },
  ];
  const startEdit = () =>
    act(() => {
      const store = useComposerDraftStore.getState();
      store.startEdit(store.address('c1'), {
        messageId: 'u1',
        text: 'first question',
        diffComments: [],
        mcpServerId: null,
        skillNames: [],
      });
    });

  it('draws the strip of what is happening in place of the tab, and a placeholder that says so', () => {
    world.messages = thread;
    mount({ composerStatus: React.createElement('Project') });
    expect(composer().status).toEqual(React.createElement('Project'));

    startEdit();

    expect(composer().status).not.toEqual(React.createElement('Project'));
    expect(composer().placeholder).toBe('Edit your message');
  });

  it('is left by Escape, as its Cancel does, and the composer is a new turn again', () => {
    world.messages = thread;
    mount();
    startEdit();
    const preventDefault = vi.fn();

    act(() => composer().onKeyPress({ nativeEvent: { key: 'Escape' }, preventDefault }));

    expect(preventDefault).toHaveBeenCalled();
    expect(draftOf()?.editing).toBeUndefined();
  });
});

describe('a turn refused for the usage limit', () => {
  const limit = new UsageLimitError({ type: 'daily' } as never);

  it('closes the composer and hands the host what to say, with the way to dismiss it', () => {
    world.error = limit;
    const renderUsageLimit = vi.fn(() => null);
    mount({ renderUsageLimit });

    expect(composer().disabled).toBe(true);
    expect(composer().placeholder).toBe('Usage limit reached');
    const [{ error, dismiss }] = renderUsageLimit.mock.calls[0] as unknown as [
      { error: Error; dismiss: () => void },
    ];
    expect(error).toBe(limit);
    dismiss();
    expect(world.clearError).toHaveBeenCalledTimes(1);
  });

  it('draws its own notice, with the way to dismiss it, when the host brings none', () => {
    world.error = new UsageLimitError({
      type: 'credits',
      code: 'INSUFFICIENT_CREDITS',
      message: "You've run out of credits.",
      retryable: false,
      suggestedAction: 'upgrade',
    });
    mount();

    expect(composer().disabled).toBe(true);
    const notice = composer().approval as React.ReactElement<{
      error: UsageLimitError;
      onDismiss: () => void;
    }>;
    expect(notice.type).toBe(UsageLimitNotice);
    expect(notice.props.error).toBe(world.error);
    notice.props.onDismiss();
    expect(world.clearError).toHaveBeenCalledTimes(1);
  });

  it('leaves the composer open for every other error', () => {
    world.error = new Error('boom');
    const renderUsageLimit = vi.fn(() => null);
    mount({ renderUsageLimit });

    expect(composer().disabled).toBe(false);
    expect(renderUsageLimit).not.toHaveBeenCalled();
  });
});

describe('sending', () => {
  it('sends the draft with the options it was written with, and empties it', async () => {
    mount();
    act(() => {
      const store = useComposerDraftStore.getState();
      store.setText(store.address('c1'), '  hello  ');
      store.updateTurn(store.address('c1'), (turn) => ({ ...turn, skillNames: ['digest'] }));
    });

    await act(async () => composer().onSubmit());

    expect(world.appended).toEqual([
      {
        message: { role: 'user', content: 'hello' },
        options: { mcpServerId: null, skillNames: ['digest'] },
      },
    ]);
    // Cleared at once; a failed send would hand it back.
    expect(draftOf()?.text ?? '').toBe('');
  });

  it('asks a signed-out person to sign in instead, and keeps their draft', async () => {
    world.signedIn = false;
    const onSignInRequired = vi.fn();
    mount({ onSignInRequired });
    act(() => composer().onValueChange('hello'));

    await act(async () => composer().onSubmit());

    expect(onSignInRequired).toHaveBeenCalledTimes(1);
    expect(world.appended).toEqual([]);
    expect(draftOf()?.text).toBe('hello');
  });

  it('sends nothing while the composer is closed or a turn is running', async () => {
    mount();
    act(() => composer().onValueChange('hello'));
    world.isLoading = true;
    update();

    await act(async () => composer().onSubmit());
    expect(world.appended).toEqual([]);
  });
});

describe('the power level', () => {
  it('is selectable only where the host can keep the choice', () => {
    mount({ model: 'pro' });
    expect(composer().modes).toBeUndefined();

    const onModelChange = vi.fn();
    update({ model: 'pro', onModelChange });
    expect(composer().modes).toEqual([{ id: 'auto' }]);
    expect(composer().mode).toBe('pro');
    composer().onModeChange('ultra');
    expect(onModelChange).toHaveBeenCalledWith('ultra');
  });
});

// Identity comes from the opened conversation even while the profile is unavailable.
describe('the next stretch of a thread', () => {
  const accept = () => {
    const offer = renderer?.root.findByType('Thread' as never).props.newConversationOffer as
      | { onAccept: () => void }
      | undefined;
    act(() => offer?.onAccept());
  };

  it('continues Alia’s thread by its row, never as a loose chat with her', () => {
    world.suggested = 'a new topic';
    mount({ gemieThread: { gemieId: 'alia-gemie', threadId: 'thread-1' } });
    accept();
    expect(world.created).toEqual([{ threadId: 'thread-1' }]);
  });

  it('continues any other gemie’s thread by its agent, by handle or by id', () => {
    world.suggested = 'a new topic';
    mount({ agent: { id: 'pepe-1' }, threadHandle: 'pepe' });
    accept();
    update({ agent: { id: 'pepe-1' }, gemieThread: { gemieId: 'pepe-1', threadId: null } });
    accept();
    expect(world.created).toEqual([{ agentId: 'pepe-1' }, { agentId: 'pepe-1' }]);
  });

  it('offers search on a thread addressed by id, as on one addressed by handle', () => {
    const states: GemieChatState[] = [];
    const chrome = (state: GemieChatState) => {
      states.push(state);
      return {};
    };
    mount({ gemieThread: { gemieId: 'alia-gemie', threadId: 'thread-1' }, chrome });
    expect(states.at(-1)?.openSearch).toBeTypeOf('function');
    update({ chrome });
    expect(states.at(-1)?.openSearch).toBeUndefined();
  });
});

describe('moving around a long thread', () => {
  /** `count` turns: a question and its answer each. */
  const turns = (count: number) =>
    Array.from({ length: count }, (_, i) => [
      { id: `u${i}`, role: 'user', content: `question ${i}` },
      { id: `a${i}`, role: 'assistant', content: i === 1 ? 'a **bold** word' : `answer ${i}` },
    ]).flat();
  const states: GemieChatState[] = [];
  const chrome = (state: GemieChatState) => {
    states.push(state);
    return {};
  };
  const thread = () => renderer?.root.findByType('Thread' as never).props as Record<string, any>;
  const all = (type: string) => renderer?.root.findAllByType(type as never) ?? [];

  beforeEach(() => {
    states.length = 0;
  });

  it('offers neither find nor the list of turns on an empty chat', () => {
    mount({ chrome });
    expect(states.at(-1)?.openFind).toBeUndefined();
    expect(states.at(-1)?.openTurns).toBeUndefined();
  });

  it('marks the match find is on and asks the thread to show it', () => {
    world.messages = turns(3);
    mount({ chrome });
    act(() => states.at(-1)?.openFind?.());

    const bar = () => all('FindBar')[0]?.props.find;
    expect(bar().total).toBe(0);
    expect(thread().jumpTo).toBeNull();

    act(() => bar().setQuery('bold word'));
    expect(bar().total).toBe(1);
    expect(thread().highlightedId).toBe('a1');
    expect(thread().jumpTo).toEqual({ id: 'a1', request: 1 });

    act(() => bar().close());
    expect(all('FindBar')).toHaveLength(0);
    expect(thread().highlightedId).toBeNull();
  });

  it('jumps to the turn picked from the list, and closes it', () => {
    world.messages = turns(3);
    mount({ chrome });
    act(() => states.at(-1)?.openTurns?.());

    const list = all('TurnList')[0]?.props as Record<string, any>;
    expect(list.turns.map((turn: { id: string }) => turn.id)).toEqual(['u0', 'u1', 'u2']);
    act(() => list.onJump('u1'));

    expect(thread().jumpTo).toEqual({ id: 'u1', request: 1 });
    expect(all('TurnList')).toHaveLength(0);
  });

  it('draws the way to the list on a long thread only', () => {
    world.messages = turns(5);
    mount();
    expect(all('TurnsButton')).toHaveLength(0);
    world.messages = turns(6);
    update();
    expect(all('TurnsButton')).toHaveLength(1);
  });
});

describe('a message that is not in an answered turn yet', () => {
  afterEach(() => useConversationStore.getState().clearPendingInitialMessage());

  const pending = (conversationId: string) => ({
    conversationId,
    content: 'hi',
    text: 'hi',
    attachments: [],
    mcpServerId: null,
    skillNames: [],
  });

  it('says nothing when nothing waits, even while a reply streams', () => {
    world.isLoading = true;
    mount();
    expect(composer().followUp).toBeUndefined();
  });

  it('is not about a first message waiting for another conversation', () => {
    useConversationStore.getState().setPendingInitialMessage(pending('other'));
    mount();
    expect(composer().followUp).toBeUndefined();
  });

  it('says a first message is queued until its thread takes it', () => {
    // A thread that already has messages does not send it, so it stays queued to be seen.
    world.messages = [{ id: 'm1', role: 'user', content: 'earlier' }];
    useConversationStore.getState().setPendingInitialMessage(pending('c1'));
    mount();
    expect(composer().followUp.props.state).toBe('queued');

    act(() => useConversationStore.getState().clearPendingInitialMessage());
    expect(composer().followUp).toBeUndefined();
  });
});

describe('a reply while the agent waits on a permission question (ADR 0043 §5)', () => {
  const ask = (extra: Record<string, unknown> = {}) => ({
    requestId: 'r-1',
    agentId: 'a-1',
    tool: 'Bash',
    summary: 'bun test',
    expiresAt: '2026-11-26T12:00:00.000Z',
    options: [
      { id: 'allow', kind: 'allow' },
      { id: 'deny', kind: 'deny' },
      { id: 'cancel', kind: 'cancel' },
    ],
    outcome: 'pending',
    ...extra,
  });
  const decide = vi.fn(async () => {});

  function mountAsking(host: Record<string, unknown> = { onApprovalDecision: decide }) {
    act(() => {
      renderer = TestRenderer.create(
        <GemieRuntimeProvider apiUrl="http://api.test" host={host}>
          {tree()}
        </GemieRuntimeProvider>,
      );
    });
  }

  beforeEach(() => {
    decide.mockClear();
    world.approvals = [ask()];
    world.isLoading = true;
  });

  it('docks the question above the composer, and the thread shows it too', () => {
    mountAsking();
    expect(composer().approval).toBeDefined();
    const thread = renderer?.root.findByType('Thread' as never);
    expect(thread?.props.approvals.entries).toHaveLength(1);
  });

  it('shows no bar once nothing waits', () => {
    world.approvals = [ask({ outcome: 'ended' })];
    mountAsking();
    expect(composer().approval).toBeUndefined();
  });

  it('says that writing a reply declines, in the field itself', () => {
    mountAsking();
    expect(composer().placeholder).toBe('Decline and tell Alia why…');
  });

  it('keeps Stop while there is nothing to reply, and offers send once there is', () => {
    mountAsking();
    expect(composer().busy).toBe(true);
    act(() => composer().onValueChange('use bun, not npm'));
    expect(composer().busy).toBe(false);
  });

  it('says the reply is on its way into the turn while it is being sent, and only then', async () => {
    let arrive: () => void = () => {};
    decide.mockImplementationOnce(() => new Promise<void>((resolve) => (arrive = resolve)));
    mountAsking();
    expect(composer().followUp).toBeUndefined();

    act(() => composer().onValueChange('use bun, not npm'));
    await act(async () => composer().onSubmit());
    expect(composer().followUp.props.state).toBe('steering');

    await act(async () => arrive());
    expect(composer().followUp).toBeUndefined();
  });

  it('declines the question with the reply as feedback, and empties the field once it is sent', async () => {
    mountAsking();
    act(() => composer().onValueChange('  use bun, not npm  '));

    await act(async () => composer().onSubmit());

    expect(decide).toHaveBeenCalledExactlyOnceWith('r-1', 'a-1', 'deny', {
      optionId: 'deny',
      feedback: 'use bun, not npm',
    });
    expect(world.settleApproval).toHaveBeenCalledWith('r-1', 'deny', 'use bun, not npm');
    // The reply answered the question; it is not also a new message.
    expect(world.appended).toEqual([]);
    expect(draftOf()?.text ?? '').toBe('');
  });

  it('keeps the words when the answer could not be sent', async () => {
    decide.mockRejectedValueOnce(new Error('network'));
    mountAsking();
    act(() => composer().onValueChange('use bun'));

    await act(async () => composer().onSubmit());

    expect(world.settleApproval).not.toHaveBeenCalled();
    expect(draftOf()?.text).toBe('use bun');
  });

  it('does nothing for an empty reply', async () => {
    mountAsking();
    await act(async () => composer().onSubmit());
    expect(decide).not.toHaveBeenCalled();
  });

  it('is an ordinary turn when nothing is asked, or the host cannot carry an answer', async () => {
    world.approvals = [];
    world.isLoading = false;
    mountAsking();
    act(() => composer().onValueChange('hello'));
    await act(async () => composer().onSubmit());
    expect(world.appended).toHaveLength(1);
    act(() => renderer?.unmount());

    world.approvals = [ask()];
    world.isLoading = true;
    mountAsking({});
    act(() => composer().onValueChange('hello'));
    expect(composer().busy).toBe(true);
    expect(composer().placeholder).not.toBe('Decline and tell Alia why…');
  });

  it('cannot be a reply when the question offers no decline, only a stop', async () => {
    world.approvals = [ask({ options: [{ id: 'cancel', kind: 'cancel' }] })];
    mountAsking();
    act(() => composer().onValueChange('wait'));
    expect(composer().busy).toBe(true);
    await act(async () => composer().onSubmit());
    expect(decide).not.toHaveBeenCalled();
  });

  it('stops the turn when the answer is a cancel', async () => {
    mountAsking();
    const bar = composer().approval as React.ReactElement<{
      approvals: {
        decide: (entry: unknown, decision: string, details: unknown) => Promise<boolean>;
        pending: unknown;
      };
    }>;
    await act(async () => {
      await bar.props.approvals.decide(bar.props.approvals.pending, 'cancel', {
        optionId: 'cancel',
      });
    });
    expect(decide).toHaveBeenCalledWith('r-1', 'a-1', 'cancel', { optionId: 'cancel' });
    expect(world.stopped).toHaveBeenCalledTimes(1);
  });
});

describe('comments on diff lines', () => {
  const PATCH =
    'diff --git a/src/a.ts b/src/a.ts\n--- a/src/a.ts\n+++ b/src/a.ts\n@@ -1,2 +1,2 @@\n a\n-b\n+c\n';
  const comment = (line: number, words: string) => {
    const selection = selectDiffLines(PATCH, {
      from: { side: 'new', line },
      to: { side: 'new', line },
    });
    if (selection === null) throw new Error('not a line of the patch');
    return createDiffComment('src/a.ts', selection, words);
  };
  const add = (...comments: ReturnType<typeof comment>[]) =>
    act(() => {
      for (const one of comments) world.diffDraft?.add(one);
    });
  const send = () => act(async () => composer().onSubmit());
  const sent = () => world.appended.map(({ message }) => splitTurnText(String(message.content)));

  beforeEach(() => {
    world.messages = [{ id: 'm1', role: 'user', content: 'hi' }];
  });

  it('puts a comment from the thread over the composer, and sends it with the next message', async () => {
    mount();
    const first = comment(1, 'Rename this');
    add(first);
    expect(composer().diffComments).toEqual([first]);

    act(() => composer().onValueChange('Two things'));
    await send();

    expect(sent()).toEqual([
      { text: 'Two things', diffComments: [{ ...first, id: expect.any(String) }] },
    ]);
    expect(String(world.appended[0]?.message.content)).toContain('```diff\n a\n```');
    // Sent: the draft holds it no longer.
    expect(composer().diffComments).toEqual([]);
  });

  it('sends comments with no words of their own', async () => {
    mount();
    add(comment(1, 'One'), comment(2, 'Two'));
    await send();
    expect(sent()[0]?.text).toBe('');
    expect(sent()[0]?.diffComments.map((c) => c.text)).toEqual(['One', 'Two']);
  });

  it('takes a comment out of the message from its chip', async () => {
    mount();
    const gone = comment(1, 'Gone');
    add(gone, comment(2, 'Kept'));
    act(() => composer().onRemoveDiffComment(gone.id));
    expect(composer().diffComments.map((c: { text: string }) => c.text)).toEqual(['Kept']);

    await send();
    expect(sent()[0]?.diffComments.map((c) => c.text)).toEqual(['Kept']);
  });

  it('gives the words and the chips back when the send fails', async () => {
    world.outcome = 'failed';
    mount();
    add(comment(1, 'Rename this'));
    act(() => composer().onValueChange('Please'));
    await send();

    expect(composer().value).toBe('Please');
    expect(composer().diffComments.map((c: { text: string }) => c.text)).toEqual(['Rename this']);
  });

  it('loads a sent turn’s comments back as chips when it is edited', async () => {
    mount();
    add(comment(1, 'Rename this'));
    await send();
    const content = String(world.appended[0]?.message.content);
    world.messages = [{ id: 'u9', role: 'user', content }];
    update();
    add(comment(2, 'Waiting'));

    const thread = renderer?.root.findByType('Thread' as never);
    act(() => thread?.props.onStartEdit('u9'));
    expect(composer().value).toBe('');
    expect(composer().diffComments.map((c: { text: string }) => c.text)).toEqual(['Rename this']);

    // Cancelling the edit gives back what was waiting.
    act(() => useComposerDraftStore.getState().cancelEdit({ account: 'u1', target: 'c1' }));
    expect(composer().diffComments.map((c: { text: string }) => c.text)).toEqual(['Waiting']);
  });
});
