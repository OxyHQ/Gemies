import { ALIA_GEMIE_ID } from '../../src/lib/alia-gemie';
import { DataProvider, Store } from '@oxy.so/bloom-data';
import React from 'react';
import TestRenderer, { act } from 'react-test-renderer';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { GemieAgentProfile } from '../../src/runtime/agents';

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
 * lock: dictation lives in the composer (`useDictation` inside `ConversationInput`), and a call REPLACES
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
  threadRenders: 0,
  detail: { value: undefined as Record<string, unknown> | undefined, isLoading: false },
  isLoading: false,
  streamLayout: undefined as string | undefined,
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
  /** The mic button the composer was given while no call is open. */
  startVoice: null as null | (() => void),
  composer: { mounts: 0, unmounts: 0, props: null as null | Record<string, any> },
  field: [] as Record<string, unknown>[],
  call: null as null | Record<string, unknown>,
  /** What the gemie suggested this turn: a new stretch of its thread, or nothing. */
  suggested: null as null | string,
  /** Every conversation the chat asked to create, by what it named. */
  created: [] as Record<string, unknown>[],
  profile: undefined as GemieAgentProfile | undefined,
  agentRun: null as { turnId: string; agentId: string } | null,
  /** The questions a coding CLI is asking, as the stream holds them. */
  approvals: [] as Record<string, unknown>[],
  settleApproval: vi.fn(),
  stopped: vi.fn(),
}));

vi.mock('../../src/lib/clipboard', () => ({ copyText: vi.fn(async () => true) }));
vi.mock('@oxy.so/bloom/chat-screen', () => ({
  ChatTopToolbar: () => null,
  ScrollToBottomButton: () => null,
}));
vi.mock('react-native', async () => ({
  ...(await import('../support/style-stubs')).reactNativeStyles,
  View: 'View',
  Text: 'Text',
}));
vi.mock('react-native-reanimated', () => ({}));
vi.mock('@oxy.so/bloom/theme', async (original) => ({
  ...(await original<typeof import('@oxy.so/bloom/theme')>()),
  useTheme: () => ({ isDark: false }),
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
  useAgentProfile: () => ({ value: world.profile, isLoading: true }),
  useAgentFeatures: () => ({ value: undefined, isLoading: false }),
}));
vi.mock('../../src/runtime/oxy-files', () => ({ useDocumentUpload: () => async () => 'file-1' }));
vi.mock('@oxy.so/bloom/agent-avatar', () => ({
  AgentAvatar: () => null,
  avatarBodyHex: () => '#00c972',
  resolveAvatarCharacter: (character: unknown) => character,
}));
vi.mock('@oxy.so/bloom/icons/RiPhoneLine', () => ({ RiPhoneLine: () => null }));
vi.mock('@oxy.so/bloom/icons/RiFileTextLine', () => ({ RiFileTextLine: () => null }));
vi.mock('@oxy.so/services/ui/client', async () => ({
  ...(await import('../support/app-assertion-host')).hostWithoutAppAssertion,
  useOxy: () => ({
    user: world.signedIn ? { id: 'u1' } : null,
    isAuthenticated: world.signedIn,
  }),
}));
vi.mock('@oxy.so/core', () => ({ getAccountDisplayName: () => 'Nate' }));
vi.mock('@oxy.so/bloom/toast', () => ({
  toast: { error: vi.fn(), info: vi.fn(), warning: vi.fn() },
}));
vi.mock('../../src/components/GemieBetweenGemies', () => ({
  GemieBetweenGemies: (props: Record<string, unknown>) => React.createElement('Exchange', props),
}));
vi.mock('../../src/components/GemieParticipants', () => ({
  GemieParticipants: () => null,
  groupFirstSend: () => [],
}));
vi.mock('@oxy.so/bloom/button', () => ({
  Button: (props: { onPress?: () => void; accessibilityLabel?: string }) => {
    if (props.accessibilityLabel === 'Start voice') world.startVoice = props.onPress ?? null;
    return React.createElement('Button', props);
  },
}));
vi.mock('@oxy.so/bloom/blur', () => ({
  ScreenUnderlay: ({
    content,
    children,
  }: {
    content: React.ReactNode;
    children: React.ReactNode;
  }) => React.createElement(React.Fragment, null, content, children),
}));
vi.mock('@oxy.so/bloom/ai-chat', () => ({
  AiChatContainer: ({
    composer,
    background,
    children,
  }: {
    composer: React.ReactNode;
    background: React.ReactNode;
    children: React.ReactNode;
  }) => React.createElement('Container', null, background, children, composer),
}));
vi.mock('@oxy.so/bloom/avatar-flight', () => ({
  AvatarFlightLayer: () => null,
  useAvatarJoin: ({ arrivals }: { arrivals: Array<{ agent: unknown }> }) =>
    arrivals.map((arrival) => arrival.agent),
  useAvatarFlights: () => ({ launch: async () => {}, anchor: () => undefined }),
}));
vi.mock('@oxy.so/bloom/top-toolbar', () => ({ TopToolbar: 'TopToolbar' }));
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
  const { useOpenGemieConversation } = await import('../../src/lib/gemie-conversation-opener');
  const { useBubbles } = await import('../../src/lib/bubbles');
  return {
    GemieThread: function Thread(props: Record<string, unknown>) {
      world.threadRenders++;
      world.diffDraft = useDiffCommentsDraft();
      return React.createElement('Thread', {
        ...props,
        bubbles: useBubbles(),
        openExchange: useOpenGemieConversation(),
      });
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
vi.mock('../../src/components/thread/FollowUpStatus', () => ({ FollowUpStatus: () => null }));
vi.mock('../../src/components/GemieWelcomeMessage', () => ({ GemieWelcomeMessage: () => null }));
vi.mock('../../src/components/ConversationInput', () => ({
  ConversationInput: (props: Record<string, any>) => {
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
  IDLE_INTENSITY: 0.13,
  useAmbientWave: () => ({ waveAmplitude: 0, agentState: 'idle', intensity: 0.4 }),
}));
vi.mock('../../src/hooks/useFocusWhenPresented', () => ({ useFocusWhenPresented: () => {} }));
vi.mock('../../src/hooks/useImagePicker', () => ({
  useImagePicker: () => ({ pickImage: async () => [] }),
}));
vi.mock('../../src/hooks/useSoundEffects', () => ({ useVoiceSoundEffects: () => {} }));
vi.mock('../../src/lib/image-data-url', () => ({ imageUriToDataUrl: async (u: string) => u }));
vi.mock('../../src/runtime/use-agent-activity', () => ({
  useAgentActivity: (turnId: string | null, agentId?: string) => ({ turnId, agentId }),
}));
vi.mock('../../src/runtime/use-conversation-stream', () => ({
  useConversationStream: ({ replyLayout }: { replyLayout?: string }) => {
    world.streamLayout = replyLayout;
    return {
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
      suggestedNewConversation: world.suggested,
      dismissSuggestedNewConversation: () => {},
      agentRun: world.agentRun,
      approvals: world.approvals,
      settleApproval: world.settleApproval,
      failedTurn: null,
      retryFailedTurn: async () => 'sent',
      clearFailedTurn: () => {},
      turnOptionsOf: () => undefined,
    };
  },
}));
vi.mock('../../src/runtime/conversations', () => ({
  useConversation: () => ({ ...world.detail, error: null, isFetching: false }),
  useCreateConversation: () => ({
    run: async (params: Record<string, unknown>) => {
      world.created.push(params);
      return { id: 'made' };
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
import { UsageLimitError } from '../../src/runtime/usage-limit-error';
import { useVoiceCallRequests } from '../../src/lib/voice-call-request';
import { useConversationStore } from '../../src/runtime/conversation-store';
import {
  createDiffComment,
  selectDiffLines,
  splitTurnText,
} from '../../src/runtime/thread/diff-comments';
import { GemieRuntimeProvider } from '../../src/runtime/config';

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
  world.detail = { value: undefined, isLoading: false };
  world.isLoading = false;
  world.streamLayout = undefined;
  world.error = null;
  world.appended = [];
  world.outcome = 'sent';
  world.diffDraft = null;
  world.signedIn = true;
  world.startVoice = null;
  world.composer = { mounts: 0, unmounts: 0, props: null };
  world.field = [];
  world.call = null;
  world.suggested = null;
  world.created = [];
  world.profile = undefined;
  world.agentRun = null;
  world.approvals = [];
  world.settleApproval.mockReset();
  world.stopped.mockReset();
  world.clearError.mockClear();
  useVoiceCallRequests.getState().clear();
  useComposerDraftStore.setState({ account: 'u1', drafts: {} });
});
afterEach(() => {
  act(() => renderer?.unmount());
  renderer = undefined;
});

it('keeps ordinary edits to a populated draft out of the message history', () => {
  world.messages = Array.from({ length: 100 }, (_, index) => ({
    id: String(index),
    role: 'user',
    content: 'A previous message',
  }));
  mount({ agent: { id: 'pepe' } });
  const initial = world.threadRenders;
  let text = '';
  for (const letter of 'Hello Gemies') {
    text += letter;
    act(() => composer().onValueChange(text));
  }
  expect(composer().value).toBe(text);
  expect(world.threadRenders - initial).toBe(0);
});

it('reserves a pending lead before its profile loads and uses the cached identity while refreshing', () => {
  const chrome = vi.fn((_chat: GemieChatState) => ({}));
  const props = { agent: { id: 'pepe' }, chrome };
  mount(props);
  expect(chrome.mock.lastCall?.[0].participants.leadPending).toBe(true);

  world.profile = {
    id: 'pepe',
    name: 'Pepe',
    starters: [],
    features: [],
    character: { preset: 'blue_beret' },
  };
  update(props);
  expect(chrome.mock.lastCall?.[0].participants).toMatchObject({
    lead: { id: 'pepe', name: 'Pepe', character: { preset: 'blue_beret' }, isAlia: false },
  });
  expect(chrome.mock.lastCall?.[0].participants.leadPending).toBeUndefined();
});

it('opens an existing group without greeting or suggesting a first turn during hydration', () => {
  const props = { group: [], welcomeSuggestions: [{ id: 'hello', text: 'Say hello' }] };
  const group = { id: 'c1', lastMessage: 'Already here' };
  const message = { id: 'm1', role: 'assistant', content: group.lastMessage };
  const thread = () => renderer?.root.findByType('Thread' as never).props;
  world.detail = { value: group, isLoading: true };
  mount(props);
  expect(thread()?.conversationLoading).toBe(true);
  expect(composer().suggestions.completions).toHaveLength(0);

  world.detail = { value: { ...group, messages: [message] }, isLoading: false };
  update(props);
  expect(thread()).toMatchObject({ conversationLoading: false, messages: [message] });
  expect(composer().suggestions.completions).toHaveLength(0);
  world.messages = [message];
  update(props);
  expect(thread()).toMatchObject({ conversationLoading: false, messages: [message] });

  world.messages = [];
  world.detail.value = { id: 'c1', messages: [] };
  update(props);
  expect(thread()?.conversationLoading).toBe(false);
  expect(composer().suggestions.completions).toHaveLength(1);
});

it('uses the same bubble layout for an embedded Gemie’s stream, composer and rows', () => {
  const props = { agent: { id: 'pepe' } };
  world.profile = { id: 'pepe', name: 'Pepe', starters: [], features: [] };
  mount(props);
  const thread = () => renderer?.root.findByType('Thread' as never).props;
  expect(world.streamLayout).toBe('bubbles');
  expect(composer().layout).toBe('chat');
  expect(thread()).toMatchObject({ bubbles: true, defaultAuthor: { name: 'Pepe' } });

  update({ ...props, bubbles: false });
  expect(world.streamLayout).toBeUndefined();
  expect(thread()?.bubbles).toBe(false);

  update();
  expect(composer().layout).toBe('pill');
  expect(thread()?.defaultAuthor?.id).toBe('pepe');
  expect(thread()?.bubbles).toBe(false);
  expect(world.streamLayout).toBeUndefined();
});

it('shows the direct Gemie’s run in the thread and leaves another Gemie’s run in its own chat', () => {
  const props = { agent: { id: 'pepe' } };
  world.agentRun = { turnId: 'consulted-turn', agentId: 'peer' };
  mount(props);
  expect(renderer?.root.findByType('Thread' as never).props.agentActivity).toBeNull();

  world.agentRun = { turnId: 'own-turn', agentId: 'pepe' };
  update(props);
  expect(renderer?.root.findByType('Thread' as never).props.agentActivity).toEqual(world.agentRun);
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

  it('keeps Alia in the composer for her implicit, canonical and legacy identities', () => {
    const chrome = vi.fn((_chat: GemieChatState) => ({ voiceInTopToolbar: true }));
    for (const id of [undefined, ALIA_GEMIE_ID, 'alia']) {
      const props = { chrome, agent: id === undefined ? undefined : { id } };
      if (renderer) update(props);
      else mount(props);
      expect(composer().layout).toBe('pill');
      expect(composer().emptyAction).toBeDefined();
      expect(chrome.mock.lastCall?.[0].startVoice).toBeUndefined();
    }
  });

  it('starts a direct Gemie call from the top toolbar and leaves its composer free', async () => {
    const actions = vi.fn((_chat: GemieChatState) => ({ voiceInTopToolbar: true }));
    world.profile = { id: 'pepe', name: 'Pepe', starters: [], features: [] };
    mount({ chrome: actions, agent: { id: 'pepe' } });
    expect(composer().layout).toBe('chat');
    expect(composer().emptyAction).toBeUndefined();
    expect(renderer?.root.findAllByType('VoiceCall' as never)).toHaveLength(0);
    const start = actions.mock.lastCall?.[0].startVoice;
    expect(start).toBeTypeOf('function');
    expect(actions.mock.lastCall?.[0].voiceBusy).toBe(false);
    await act(async () => start?.());

    expect(renderer?.root.findAllByType('VoiceCall' as never)).toHaveLength(1);
    expect(actions.mock.lastCall?.[0]).toMatchObject({ startVoice: start, voiceBusy: true });
  });

  it('offers no topToolbar call in a group', () => {
    const chrome = vi.fn((_chat: GemieChatState) => ({}));
    mount({
      chrome,
      group: [
        { id: 'first', name: 'First', character: { preset: 'first' } as never },
        { id: 'second', name: 'Second', character: { preset: 'second' } as never },
      ],
    });
    expect(chrome.mock.lastCall?.[0].startVoice).toBeUndefined();
    expect(composer().expandOnFocus).toBe(false);
    expect(composer().layout).toBe('chat');
    expect(composer().emptyAction).toBeUndefined();
  });

  it('keeps voice in the top toolbar but guards the action during a reply and a read-only exchange', async () => {
    const chrome = vi.fn((_chat: GemieChatState) => ({ voiceInTopToolbar: true }));
    world.profile = { id: 'pepe', name: 'Pepe', starters: [], features: [] };
    const direct = { chrome, agent: { id: 'pepe' } };
    mount(direct);
    const startVoice = chrome.mock.lastCall?.[0].startVoice;
    expect(startVoice).toBeTypeOf('function');

    world.isLoading = true;
    update(direct);
    expect(chrome.mock.lastCall?.[0]).toMatchObject({ startVoice, voiceBusy: true });
    expect(composer().emptyAction).toBeUndefined();
    await act(async () => startVoice?.());
    expect(renderer?.root.findAllByType('VoiceCall' as never)).toHaveLength(0);

    world.isLoading = false;
    update({ ...direct, isFocused: false });
    expect(chrome.mock.lastCall?.[0]).toMatchObject({ startVoice, voiceBusy: true });
    await act(async () => startVoice?.());
    expect(renderer?.root.findAllByType('VoiceCall' as never)).toHaveLength(0);

    update({ ...direct, isFocused: true });
    expect(chrome.mock.lastCall?.[0]).toMatchObject({ startVoice, voiceBusy: false });
    const thread = renderer?.root.findByType('Thread' as never);
    act(() => thread?.props.openExchange({ conversationId: 'pair', chainId: 'exchange' }));
    expect(chrome.mock.lastCall?.[0]).toMatchObject({ startVoice, voiceBusy: true });
    await act(async () => startVoice?.());
    expect(renderer?.root.findAllByType('VoiceCall' as never)).toHaveLength(0);

    const exchange = renderer?.root.findByType('Exchange' as never);
    act(() => exchange?.props.onBack());
    expect(chrome.mock.lastCall?.[0]).toMatchObject({ startVoice, voiceBusy: false });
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
  it('gives a directly opened exchange one resting field that pauses off screen', async () => {
    const { GemieExchangeFrame } = await vi.importActual<
      typeof import('../../src/components/GemieBetweenGemies')
    >('../../src/components/GemieBetweenGemies');
    const exchange = (focused: boolean) => (
      <GemieExchangeFrame isFocused={focused}>{null}</GemieExchangeFrame>
    );
    act(() => {
      renderer = TestRenderer.create(exchange(true));
    });
    const field = renderer?.root.findByType('AmbientField' as never);
    expect(field?.props).toMatchObject({ layout: 'screen', intensity: 0.13, paused: false });
    act(() => renderer?.update(exchange(false)));
    expect(renderer?.root.findByType('AmbientField' as never)).toBe(field);
    expect(field?.props.paused).toBe(true);
  });

  it('is exactly one layer, and it runs while the screen is on show', () => {
    mount();
    expect(renderer?.root.findAllByType('AmbientField' as never)).toHaveLength(1);
    expect(world.field.at(-1)?.paused).toBe(false);
  });

  it('pauses while another route covers the screen', () => {
    mount({ isFocused: false });
    expect(world.field.at(-1)?.paused).toBe(true);
  });

  it('keeps the same backdrop and draft while an exchange replaces the chat foreground', () => {
    mount();
    if (!renderer) throw new Error('Chat did not mount');
    const root = renderer.root;
    const find = (type: string) => root.findByType(type as never);
    const boundary = () => root.findByProps({ testID: 'inert-when' });
    const foreground = root.findByProps({ testID: 'gemie-conversation-foreground' });
    const backdrop = find('AmbientField');
    const thread = find('Thread');
    act(() => composer().onValueChange('Unfinished draft'));
    act(() => thread.props.openExchange({ conversationId: 'pair', chainId: 'exchange' }));

    expect(find('AmbientField')).toBe(backdrop);
    expect(find('Thread')).toBe(thread);
    expect(boundary().props.accessibilityElementsHidden).toBe(true);
    expect(foreground.props.pointerEvents).toBe('none');
    expect(foreground.props.style).toContainEqual({ opacity: 0 });
    const exchange = find('Exchange');
    expect(exchange.props).toMatchObject({
      conversationId: 'pair',
      chainId: 'exchange',
      surface: false,
    });
    expect(world.composer.unmounts).toBe(0);

    act(() => exchange.props.onBack());
    expect(root.findAllByType('Exchange' as never)).toHaveLength(0);
    expect(find('AmbientField')).toBe(backdrop);
    expect(boundary().props.accessibilityElementsHidden).toBe(false);
    expect(draftOf()?.text).toBe('Unfinished draft');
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

describe('replying to a bubble', () => {
  const quote = {
    messageId: 'a1',
    segmentIndex: 1,
    role: 'assistant',
    authorName: 'Mira',
    text: 'Second bubble',
  } as const;
  const selectReply = () => renderer?.root.findByType('Thread' as never).props.onReplyTarget(quote);

  it('keeps the existing text, cancels the quote with Escape and submits a structured reply', async () => {
    world.messages = [{ id: 'a1', role: 'assistant', content: quote.text }];
    mount();
    act(() => composer().onValueChange('My draft'));
    act(selectReply);
    expect(composer().value).toBe('My draft');
    expect(composer().replyTo).toEqual(quote);

    const preventDefault = vi.fn();
    act(() => composer().onKeyPress({ nativeEvent: { key: 'Escape' }, preventDefault }));
    expect(preventDefault).toHaveBeenCalled();
    expect(composer().value).toBe('My draft');
    expect(composer().replyTo).toBeUndefined();

    act(selectReply);
    await act(async () => composer().onSubmit());
    expect(world.appended).toHaveLength(1);
    expect(world.appended[0]?.message.content).toBe('My draft');
    expect(world.appended[0]?.options).toMatchObject({ replyTo: quote });
    expect(composer().replyTo).toBeUndefined();
  });

  it('keeps a selected bubble across an empty submit, then cancels it without changing the draft', async () => {
    world.messages = [{ id: 'a1', role: 'assistant', content: quote.text }];
    mount();
    act(selectReply);
    await act(async () => composer().onSubmit());
    expect(world.appended).toEqual([]);
    expect(composer().replyTo).toEqual(quote);
    act(() => composer().onValueChange('Continue typing'));
    act(() => composer().onCancelReply());
    expect(composer().replyTo).toBeUndefined();
    expect(composer().value).toBe('Continue typing');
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
  const onModelChange = vi.fn();

  it('keeps sheets and explicit bubble hosts compact', () => {
    mount({ layout: 'sheet' });
    expect(composer().expandOnFocus).toBe(false);
    update({ bubbles: true });
    expect(composer().expandOnFocus).toBe(false);
  });

  it('offers the selector to a paid Alia account when the host can save its choice', () => {
    mount({ model: 'pro', canSelectPowerLevel: true });
    expect(composer().modes).toBeUndefined();

    update({ model: 'pro', onModelChange, canSelectPowerLevel: true });
    expect(composer().modes).toEqual([{ id: 'auto' }]);
    expect(composer().mode).toBe('pro');
    expect(composer().expandOnFocus).toBe(true);
    composer().onModeChange('ultra');
    expect(onModelChange).toHaveBeenCalledWith('ultra');
    update({ model: 'instant', onModelChange, canSelectPowerLevel: true });
    expect(composer().mode).toBe('auto');
  });

  it('keeps a regular Gemie on Auto even with the Alia entitlement', () => {
    mount({ agent: { id: 'pepe' }, model: 'pro', onModelChange, canSelectPowerLevel: true });
    expect(composer().expandOnFocus).toBe(false);
    expect(composer().modes).toBeUndefined();
    expect(composer().onModeChange).toBeUndefined();
  });

  it.each([
    [true, false],
    [true, undefined],
    [false, true],
  ] as const)('hides the selector for auth=%s and permission=%s', (signedIn, permission) => {
    world.signedIn = signedIn === true;
    mount({ model: 'ultra', onModelChange, canSelectPowerLevel: permission });
    expect(composer().modes).toBeUndefined();
    expect(composer().onModeChange).toBeUndefined();
    expect(composer().mode).not.toBe('ultra');
    expect(composer().expandOnFocus).toBe(true);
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
