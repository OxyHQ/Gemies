import { DataProvider, Store } from '@oxy.so/bloom-data';
import React from 'react';
import TestRenderer, { act } from 'react-test-renderer';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

/**
 * What the conversation stands on and speaks through, whoever mounts it: the ambient field behind
 * it, the composer or the call bar in front, the questions docked above the composer, the strip
 * of a question being rewritten, the closed composer of a usage limit.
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
  /** The questions a coding CLI is asking, as the stream holds them. */
  approvals: [] as Record<string, unknown>[],
  settleApproval: vi.fn(),
  stopped: vi.fn(),
}));

vi.mock('react-native', async () => ({
  ...(await import('../support/style-stubs')).reactNativeStyles,
  View: 'View',
  Text: 'Text',
}));
vi.mock('react-native-reanimated', () => ({}));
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
  AgentAvatar: () => null,
  avatarBodyHex: () => '#00c972',
  resolveAvatarCharacter: (character: unknown) => character,
}));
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
vi.mock('../../src/components/thread/GemieThread', () => ({
  GemieThread: (props: Record<string, unknown>) => React.createElement('Thread', props),
}));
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
vi.mock('../../src/components/GemieComposer', () => ({
  GemieComposer: (props: Record<string, any>) => {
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
  useAmbientWave: () => ({ waveAmplitude: 0, agentState: 'idle', intensity: 0.4 }),
}));
vi.mock('../../src/hooks/useFocusWhenPresented', () => ({ useFocusWhenPresented: () => {} }));
vi.mock('../../src/hooks/useImagePicker', () => ({
  useImagePicker: () => ({ pickImage: async () => [] }),
}));
vi.mock('../../src/hooks/useSoundEffects', () => ({ useVoiceSoundEffects: () => {} }));
vi.mock('../../src/hooks/useComposerSuggestions', () => ({
  useComposerSuggestions: () => ({ completions: [], selected: -1, onKeyPress: () => {} }),
  useSuggestionQuery: () => '',
}));
vi.mock('../../src/lib/image-data-url', () => ({ imageUriToDataUrl: async (u: string) => u }));
vi.mock('../../src/runtime/use-agent-activity', () => ({ useAgentActivity: () => ({}) }));
vi.mock('../../src/runtime/use-conversation-stream', () => ({
  useConversationStream: () => ({
    messages: world.messages,
    append: async (message: { role: string; content: unknown }, options?: unknown) => {
      world.appended.push({ message, options });
      return 'sent';
    },
    isLoading: world.isLoading,
    error: world.error,
    clearError: world.clearError,
    setMessages: () => {},
    stop: world.stopped,
    suggestedNewConversation: world.suggested,
    dismissSuggestedNewConversation: () => {},
    agentRun: null,
    approvals: world.approvals,
    settleApproval: world.settleApproval,
    failedTurn: null,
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
  world.isLoading = false;
  world.error = null;
  world.appended = [];
  world.signedIn = true;
  world.startVoice = null;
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
});
afterEach(() => {
  act(() => renderer?.unmount());
  renderer = undefined;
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
