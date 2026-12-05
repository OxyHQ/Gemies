import React from 'react';
import { ALIA_GEMIE_ID } from '@gemies/sdk/model';
import { act, create, type ReactTestRenderer } from 'react-test-renderer';
import { beforeEach, describe, expect, it, vi } from 'vitest';

/**
 * What the app composes around the SDK's conversation: the one screen behind `/`, `/c/:id` and
 * `/@agent`. The conversation itself (its thread, composer and call) is the SDK's and pinned
 * there; here is only what the app decides — which power level a turn is sent with, what the
 * person's own devices add to the selector, the breadcrumb and its actions, the project crumb, the
 * sign-in a signed-out send asks for, and the dialog for a usage limit.
 */

const world = vi.hoisted(() => ({
  focused: true,
  props: null as null | Record<string, any>,
  globalLevel: 'high',
  setGlobalLevel: vi.fn(),
  ghostMode: false,
  creditsFallback: false,
  authenticated: true,
  powerEntitlement: undefined as boolean | undefined,
  signIn: vi.fn(() => Promise.resolve()),
  title: undefined as string | undefined,
  devices: [] as { id: string; name: string; deviceLabel: string }[],
  deviceIdsLoading: false,
  projects: [] as { name: string; conversationIds: string[] }[],
  folders: [] as { name: string; conversationIds: string[] }[],
  setChatId: vi.fn(),
  setGhostMode: vi.fn(),
}));

const openAgentEditor = vi.hoisted(() => vi.fn());
const router = vi.hoisted(() => ({
  canGoBack: vi.fn(),
  back: vi.fn(),
  push: vi.fn(),
  replace: vi.fn(),
}));
vi.mock('expo-router', () => ({ useRouter: () => router }));
vi.mock('@/features/chat/runtime/use-open-agent-editor', () => ({
  useOpenAgentEditor: () => openAgentEditor,
}));
vi.mock('@/features/notifications/ui/notifications-bell', () => ({
  NotificationsBell: () => null,
}));
vi.mock('@gemies/sdk', async () => {
  const ReactModule = await import('react');
  return {
    GemieChatContent: (props: Record<string, unknown>) => {
      world.props = props;
      return ReactModule.createElement('GemieChatContent', null);
    },
    GemieVoiceButton: 'GemieVoiceButton',
    gemieParticipantsTitle: (
      participants: { leadPending?: boolean; lead: { name: string } } | undefined,
      { title, onPress }: { title?: string; onPress?: () => void },
    ) => {
      const visible = participants && !participants.leadPending;
      return {
        title: title ?? (visible ? participants.lead.name : undefined),
        titleVisual: visible
          ? ReactModule.createElement('Participants', { participants })
          : undefined,
        onPressTitle: visible ? onPress : undefined,
        titleAlign: 'center',
        titleLayout: 'stacked',
      };
    },
  };
});
vi.mock('@/shared/ui/page-chrome', async () => {
  const ReactModule = await import('react');
  return {
    ShellTopToolbar: (props: object) => ReactModule.createElement('ShellTopToolbar', props),
  };
});
vi.mock('@gemies/sdk/model', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@gemies/sdk/model')>()),
  // The real rule, kept small: a level is sent as itself, a connected device model too.
  resolveModeSelection: (stored: string | null | undefined, ids: string[] | undefined) => {
    const ok =
      typeof stored === 'string' &&
      (!stored.startsWith('local/') || ids?.includes(stored) !== false);
    return { shown: ok ? stored : 'auto', send: ok ? stored : 'auto', source: 'requested' };
  },
}));
vi.mock('@gemies/sdk/runtime', () => ({
  useConversation: () => ({
    value: world.title === undefined ? undefined : { title: world.title },
  }),
}));
vi.mock('@oxy.so/services/ui/client', () => ({
  useAuth: () => ({ isAuthenticated: world.authenticated, signIn: world.signIn }),
}));
vi.mock('@oxy.so/bloom/composer-panel', () => ({
  ComposerPanelStatusTab: (props: object) => React.createElement('StatusTab', props),
}));
vi.mock('@oxy.so/bloom/button', async () =>
  (await import('@/shared/testing/bloom-button-stub')).buttonModule(),
);
vi.mock('@oxy.so/bloom/icons/RiPhoneLine', () => ({ RiPhoneLine: () => null }));
vi.mock('react-native-safe-area-context', () => ({
  useSafeAreaInsets: () => ({ top: 24, bottom: 34, left: 0, right: 0 }),
}));
vi.mock('@/features/billing/runtime/use-billing', () => ({
  useEntitlements: () => ({ data: { features: { 'power-selector': world.powerEntitlement } } }),
}));
vi.mock('@/features/billing/runtime/credits-fallback', () => ({
  useCreditsFallbackNotice: () => world.creditsFallback,
}));
vi.mock('@/features/billing/ui/credits-fallback-banner', () => ({
  CreditsFallbackBanner: () => React.createElement('CreditsFallbackBanner'),
}));
vi.mock('@/features/billing/ui/usage-limit-dialog', () => ({
  UsageLimitDialog: (props: object) => React.createElement('UsageLimitDialog', props),
}));
// The screen tells the UI store which conversation is on show; the store persists to device storage.
vi.mock('@react-native-async-storage/async-storage', () => ({
  default: {
    getItem: vi.fn(async () => null),
    setItem: vi.fn(async () => {}),
    removeItem: vi.fn(async () => {}),
  },
}));
vi.mock('@/features/chat/runtime/global-store', () => {
  const state = {
    get ghostMode() {
      return world.ghostMode;
    },
    setChatId: world.setChatId,
    setGhostMode: world.setGhostMode,
  };
  const useStore = Object.assign((select: (s: typeof state) => unknown) => select(state), {
    getState: () => state,
  });
  return { useStore };
});
vi.mock('@/features/chat/runtime/model-store', () => ({
  useModelStore: (select: (s: Record<string, unknown>) => unknown) =>
    select({ selectedLevel: world.globalLevel, setSelectedLevel: world.setGlobalLevel }),
}));
vi.mock('@/features/chat/runtime/use-app-voice-options', () => ({
  useAppVoiceOptions: () => ({ canStartVoice: () => null }),
}));
vi.mock('@/features/chat/runtime/use-credit-warnings', () => ({ useCreditWarnings: () => {} }));
vi.mock('@/features/chat/runtime/use-suggestions', () => ({
  useWelcomeSuggestions: () => ({
    data: [{ suggestionId: 's1', text: 'Plan my week', isTemplate: false }],
  }),
  useSearchSuggestions: () => ({
    data: [{ suggestionId: 's2', text: 'Write to [name]', isTemplate: true }],
  }),
  useRecordSuggestionUsage: () => ({ mutate: vi.fn() }),
}));
vi.mock('@/features/chat/ui/alia-welcome', () => ({
  renderAliaWelcome: () => null,
  AliaWelcomeTopToolbar: () => null,
}));
vi.mock('@/features/chat/ui/composer/use-alia-composer', () => ({
  useComposerMenu: (options: object) => ({ groups: [], onSelect: () => {}, options }),
}));
vi.mock('@/features/chat/ui/composer/power-level-options', () => ({
  useModeSelection: (stored: string) => ({ shown: stored, send: stored, source: 'requested' }),
}));
vi.mock('@/features/chat/ui/conversation-actions', () => ({
  ConversationActions: (props: object) => React.createElement('ConversationActions', props),
}));
vi.mock('@/features/local-models/runtime/use-local-runtimes', () => ({
  useLocalModelOptions: () => ({
    options: world.devices,
    ids: world.devices.map((d) => d.id),
    loading: world.deviceIdsLoading,
  }),
}));
vi.mock('@/features/projects/runtime/collections', () => ({
  useAccountCollections: () => ({ projects: world.projects, folders: world.folders }),
}));
vi.mock('@/shared/i18n/use-translation', () => ({
  useTranslation: () => ({ t: (key: string) => key, locale: 'en' }),
}));
vi.mock('@/shared/platform/useColorScheme', () => ({
  useColorScheme: () => ({ isDarkColorScheme: true }),
}));
vi.mock('@/shared/platform/use-screen-on-show', () => ({ useScreenOnShow: () => world.focused }));
// The web's drawing of a patch needs the DOM and web workers: only its hand-over is under test here.
vi.mock('@/features/chat/ui/diff/file-diff-renderer', () => ({
  fileDiffRenderer: { layouts: ['unified', 'split'] },
}));

import { ConversationScreen } from '@/features/chat/ui/conversation-screen';

Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });

let renderer: ReactTestRenderer | undefined;
function mount(props: React.ComponentProps<typeof ConversationScreen> = {}) {
  act(() => {
    renderer = create(<ConversationScreen {...props} />);
  });
  return (renderer as unknown as ReactTestRenderer).root;
}
const content = () => world.props as Record<string, any>;
const topToolbarOf = (chat: object = {}) =>
  content().chrome(chat).topToolbar as
    | React.ReactElement<
        React.ComponentProps<typeof import('@/shared/ui/page-chrome').ShellTopToolbar>
      >
    | undefined;

beforeEach(() => {
  world.focused = true;
  world.powerEntitlement = undefined;
  world.props = null;
  world.globalLevel = 'high';
  world.ghostMode = false;
  world.creditsFallback = false;
  world.authenticated = true;
  world.title = undefined;
  world.devices = [];
  world.deviceIdsLoading = false;
  world.projects = [];
  world.folders = [];
  world.setGlobalLevel.mockClear();
  world.setChatId.mockClear();
  world.setGhostMode.mockClear();
  world.signIn.mockClear();
  openAgentEditor.mockClear();
  router.canGoBack.mockReset();
  router.back.mockClear();
  router.push.mockClear();
  router.replace.mockClear();
  act(() => renderer?.unmount());
  renderer = undefined;
});

describe('the conversation the screen names', () => {
  it('passes the conversation, its agent and its thread to the SDK screen as they are', () => {
    mount({ conversationId: 'c1', agentId: 'a1', thread: { handle: 'pepe' } });
    expect(content()).toMatchObject({
      conversationId: 'c1',
      agent: { id: 'a1' },
      threadHandle: 'pepe',
    });
  });

  it('hands the SDK the app’s drawing of the files an agent changed', () => {
    mount({ conversationId: 'c1', agentId: 'a1' });
    expect(content().fileDiffRenderer).toEqual({ layouts: ['unified', 'split'] });
  });

  it('passes a thread addressed by its gemie’s id as the SDK’s gemie thread', () => {
    mount({ conversationId: 'c1', agentId: 'g1', thread: { gemieId: 'g1' } });
    expect(content()).toMatchObject({ gemieThread: { gemieId: 'g1', threadId: null } });
    expect(content().threadHandle).toBeUndefined();
  });

  it('names none on the new-chat screen, which is what makes its first turn create one', () => {
    mount();
    expect(content().conversationId).toBeUndefined();
  });

  it('lights its row in the sidebar, and none on the new-chat screen', () => {
    mount({ conversationId: 'c1' });
    expect(world.setChatId).toHaveBeenLastCalledWith({ id: 'c1', from: 'url' });
    mount();
    expect(world.setChatId).toHaveBeenLastCalledWith(null);
  });

  it('restores the sidebar and canvas when a retained conversation regains focus', () => {
    world.focused = false;
    mount({ conversationId: 'retained' });
    expect(world.setChatId).not.toHaveBeenCalled();
    world.focused = true;
    act(() => renderer!.update(<ConversationScreen conversationId="retained" />));
    expect(world.setChatId.mock.calls).toEqual([[{ id: 'retained', from: 'url' }]]);
  });

  it('starts every chat saved: ghost mode is a choice for the conversation about to begin', () => {
    mount();
    expect(world.setGhostMode).toHaveBeenCalledWith(false);
  });

  it('stores nothing while ghost mode is on', () => {
    world.ghostMode = true;
    mount();
    expect(content().ephemeral).toBe(true);
  });
});

describe('the power level', () => {
  it('is the person’s standing choice, and choosing changes it, on the new-chat screen', () => {
    mount();
    expect(content().model).toBe('high');
    content().onModelChange('ultra');
    expect(world.setGlobalLevel).toHaveBeenCalledWith('ultra');
  });

  it('is kept by the conversation once chosen there, and leaves the standing choice alone', () => {
    mount({ conversationId: 'c1' });
    expect(content().model).toBe('high');

    act(() => content().onModelChange('pro'));

    expect(content().model).toBe('pro');
    expect(world.setGlobalLevel).not.toHaveBeenCalled();
  });

  it('offers the person’s own devices after the levels', () => {
    world.devices = [{ id: 'local/ollama/llama3', name: 'llama3', deviceLabel: 'Laptop' }];
    mount();
    expect(content().deviceModels).toEqual(world.devices);
  });
});

describe('the breadcrumb', () => {
  it('draws the conversation’s own title, then the agent’s name, then "new chat"', () => {
    world.title = 'Trip to Lugo';
    mount({ conversationId: 'c1', agentName: 'Atlas' });
    expect(content().chrome({}).title).toBe('Trip to Lugo');

    world.title = undefined;
    mount({ conversationId: 'c1', agentName: 'Atlas' });
    expect(content().chrome({}).title).toBe('Atlas');

    mount({ conversationId: 'c1' });
    expect(content().chrome({}).title).toBe('chat.newChat');
  });

  it('uses the SDK’s centered, stacked identity and keeps the chat actions in the top toolbar', () => {
    mount({ conversationId: 'c1', agentName: 'Atlas' });
    const participants = { lead: { id: 'a1', name: 'Atlas' }, joined: [] };
    const chat = { participants, hasMessages: true };
    const topToolbar = topToolbarOf(chat);
    expect(topToolbar?.props).toMatchObject({
      title: 'Atlas',
      titleAlign: 'center',
      titleLayout: 'stacked',
      navigationButton: 'back',
      titleVisual: { props: { participants } },
    });
    const slot = topToolbar?.props.actions;
    const actions =
      typeof slot === 'function'
        ? (slot({ compact: false, spacious: true }) as React.ReactElement<React.PropsWithChildren>)
            .props.children
        : null;
    expect(React.Children.toArray(actions).at(-1)).toMatchObject({ props: { chat } });
  });

  it('uses the group’s saved name with its available profiles and without any', () => {
    world.title = 'Trip to Lugo';
    const group = [
      { id: 'a1', name: 'Atlas' },
      { id: 'a2', name: 'Nadia' },
    ] as never;
    const participants = { lead: { id: 'a1', name: 'Atlas' }, joined: [] };
    mount({ conversationId: 'c1', group });
    expect(topToolbarOf({ participants })?.props).toMatchObject({
      title: 'Trip to Lugo',
      titleVisual: { props: { participants } },
    });

    mount({ conversationId: 'c1', group: [] });
    expect(topToolbarOf({ participants })?.props).toMatchObject({
      title: 'Trip to Lugo',
      titleVisual: undefined,
    });
    expect(content().group).toEqual([]);
  });

  it('opens the lead’s editor from the top toolbar avatar: an agent’s, Alia’s on her gemie, no group’s', () => {
    const participants = { lead: { id: 'a1', name: 'Atlas' }, joined: [] };
    mount({ conversationId: 'c1', agentId: 'a1', agentName: 'Atlas' });
    topToolbarOf({ participants })?.props.onPressTitle?.();
    expect(openAgentEditor).toHaveBeenCalledWith('a1');

    mount({ conversationId: 'c1' });
    topToolbarOf({ participants })?.props.onPressTitle?.();
    // Her identity locked, the person's own accounts on her (ADR 0035).
    expect(openAgentEditor).toHaveBeenLastCalledWith(ALIA_GEMIE_ID);

    mount({ conversationId: 'c1', group: [{ id: 'a1', name: 'Atlas' }] as never });
    expect(topToolbarOf({ participants })?.props.onPressTitle).toBeUndefined();
  });

  it('returns to the preceding route or takes a direct link back to the app', () => {
    mount({ conversationId: 'c1' });
    const onBack = topToolbarOf()?.props.onBack;
    expect(onBack).toBeDefined();
    router.canGoBack.mockReturnValueOnce(true);
    onBack?.();
    expect(router.back).toHaveBeenCalledOnce();
    expect(router.replace).not.toHaveBeenCalled();
    router.canGoBack.mockReturnValueOnce(false);
    onBack?.();
    expect(router.replace).toHaveBeenCalledWith('/(app)');
  });

  it('starts the available SDK voice call from the trailing button and retains compact actions', () => {
    const startVoice = vi.fn();
    mount({ conversationId: 'c1', agentId: 'a1' });
    const chat = { startVoice };
    const chrome = content().chrome(chat);
    const slot = topToolbarOf(chat)?.props.actions;
    expect(typeof slot).toBe('function');
    const actions = (slot as (options: object) => React.ReactElement<React.PropsWithChildren>)({
      compact: true,
      spacious: false,
    });
    const items = React.Children.toArray(actions.props.children) as React.ReactElement<
      Record<string, any>
    >[];
    expect(items).toHaveLength(2);
    expect(items[0]?.props.chat).toBe(chat);
    expect(items[0]?.props.compact).toBe(true);
    items[0]?.props.onOpenNotifications();
    expect(router.push).toHaveBeenCalledWith('/notifications');
    const phone = items[1]!;
    expect(phone.type).toBe('GemieVoiceButton');
    expect(phone.props).toMatchObject({
      agentId: 'a1',
      testID: 'conversation-start-voice',
    });
    phone.props.onPress();
    expect(chrome.voiceInTopToolbar).toBe(true);
    expect(startVoice).toHaveBeenCalledOnce();
    expect(content().chrome({}).voiceInTopToolbar).toBe(false);
    mount();
    expect(content().chrome(chat).voiceInTopToolbar).toBe(false);
  });

  it('shows the phone in the top toolbar before the first turn of a direct Gemie chat', () => {
    mount({ agentId: 'a1', agentName: 'Atlas' });
    const chat = { hasMessages: false, startVoice: vi.fn() };
    expect(topToolbarOf(chat)).toBeDefined();
    expect(content().chrome(chat).voiceInTopToolbar).toBe(true);
    mount();
    expect(topToolbarOf({ hasMessages: false })?.props).toMatchObject({ reading: false });
    expect(content().chrome({ hasMessages: false }).voiceInTopToolbar).toBe(false);
  });

  it('keeps the phone in the same position when the SDK reports a busy conversation', () => {
    mount({ conversationId: 'c1', agentId: 'a1' });
    const startVoice = vi.fn();
    const trailingButton = (voiceBusy: boolean) => {
      const chat = { startVoice, voiceBusy };
      expect(content().chrome(chat).voiceInTopToolbar).toBe(true);
      const slot = topToolbarOf(chat)?.props.actions;
      const actions = (slot as (options: object) => React.ReactElement<React.PropsWithChildren>)({
        compact: true,
        spacious: false,
      });
      return React.Children.toArray(actions.props.children).at(-1) as React.ReactElement<
        Record<string, unknown>
      >;
    };
    const idle = trailingButton(false);
    const busy = trailingButton(true);
    expect(busy.type).toBe(idle.type);
    expect(busy.props).toMatchObject({
      testID: idle.props.testID,
      onPress: idle.props.onPress,
      disabled: true,
    });
    expect(idle.props.disabled).toBe(false);
  });

  it('uses cached participants in the top toolbar while the route resolves the conversation', () => {
    mount({ agentId: 'a1', agentName: 'Atlas', loading: true });
    expect(content().loading).toBe(true);
    const participants = { lead: { id: 'a1', name: 'Atlas' }, joined: [] };
    expect(topToolbarOf({ participants })?.props.titleVisual).toMatchObject({
      props: { participants },
    });
  });

  it('uses the known route name until there is an agent id', () => {
    mount({ agentName: 'Atlas', loading: true });
    const topToolbar = content().chrome({ hasMessages: false }).topToolbar as React.ReactElement<{
      title: unknown;
    }>;
    expect(topToolbar.props.title).toBe('Atlas');
  });

  it('hands a group’s members to the chat and does not offer to share it', () => {
    const group = [
      { id: 'a1', name: 'Atlas' },
      { id: 'a2', name: 'Nadia' },
    ];
    mount({ conversationId: 'c1', group: group as never });
    expect(content().group).toBe(group);
    const actions = content().chrome({ hasMessages: true }).actions as React.ReactElement<{
      children: React.ReactElement<{ shareable: boolean }>[];
    }>;
    expect(actions.props.children[1].props.shareable).toBe(false);
  });

  it('offers sharing on an ordinary chat only, never on an agent’s thread', () => {
    const shareableOf = (props: Parameters<typeof mount>[0]) => {
      mount(props);
      const actions = content().chrome({ hasMessages: true }).actions as React.ReactElement<{
        children: React.ReactElement<{ shareable: boolean }>[];
      }>;
      return actions.props.children[1].props.shareable;
    };
    expect(shareableOf({ conversationId: 'c1' })).toBe(true);
    expect(shareableOf({ conversationId: 'c1', agentId: 'a1', agentName: 'Atlas' })).toBe(false);
  });

  it('has no participants topToolbar on the empty chat: its greeting carries the mark', () => {
    mount({ agentName: 'Atlas' });
    const participants = { lead: { id: 'a1', name: 'Atlas' }, joined: [] };
    expect(content().chrome({ participants, hasMessages: false }).topToolbar).toBeUndefined();
  });

  it('has the top toolbar from the first frame of an open conversation, before its messages load', () => {
    mount({ conversationId: 'c1', agentName: 'Atlas' });
    const participants = { lead: { id: 'a1', name: 'Atlas' }, joined: [] };
    expect(content().chrome({ participants, hasMessages: false }).topToolbar).toBeDefined();
  });

  it('files a chat under the project that holds it, else its folder, else the tree', () => {
    world.projects = [{ name: 'Trips', conversationIds: ['c1'] }];
    mount({ conversationId: 'c1' });
    expect(content().chrome({}).project).toBe('Trips');
    expect(content().composerStatus).toMatchObject({ props: { project: 'Trips' } });

    world.projects = [];
    world.folders = [{ name: 'Inbox', conversationIds: ['c1'] }];
    mount({ conversationId: 'c1' });
    expect(content().chrome({}).project).toBe('Inbox');
    expect(content().composerStatus).toMatchObject({ props: { project: 'Inbox' } });

    world.folders = [];
    mount({ conversationId: 'c1' });
    expect(content().chrome({}).project).toBe('sidebar.chats');
  });

  it('puts the credits notice over the composer, in place of the project tab, while a turn runs on the fallback', () => {
    world.projects = [{ name: 'Trips', conversationIds: ['c1'] }];
    world.creditsFallback = true;
    mount({ conversationId: 'c1' });
    expect((content().composerStatus as { type: { name: string } }).type.name).toBe(
      'CreditsFallbackBanner',
    );

    world.creditsFallback = false;
    mount({ conversationId: 'c1' });
    expect(content().composerStatus).toMatchObject({ props: { project: 'Trips' } });
  });

  it('puts no tab on the composer for a chat filed nowhere: "Chats" is the breadcrumb’s word, not a project', () => {
    mount({ conversationId: 'c1', agentId: 'a1', agentName: 'Atlas' });
    expect(content().chrome({}).project).toBe('sidebar.chats');
    expect(content().composerStatus).toBeUndefined();
  });

  it('files the new-chat screen under nothing, and still offers it the menu: starting a group needs no stored chat', () => {
    mount();
    expect(content().chrome({}).project).toBeUndefined();
    expect(content().chrome({}).actions).toBeDefined();
    expect(content().composerStatus).toBeUndefined();
  });

  it('wires the actions to what the chat tells it, once there is a conversation', () => {
    mount({ conversationId: 'c1', agentId: 'a1', agentName: 'Atlas', thread: { handle: 'pepe' } });
    const chat = { conversationId: 'c1' };
    // The actions are the bell and the chat's own menu; the menu is the child that carries the chat.
    const actions = content().chrome(chat).actions as React.ReactElement<{
      children: React.ReactNode;
    }>;
    const menu = React.Children.toArray(actions.props.children).find(
      (child): child is React.ReactElement<Record<string, unknown>> =>
        React.isValidElement(child) && 'chat' in (child.props as object),
    );
    expect(menu?.props).toMatchObject({
      chat,
      agentName: 'Atlas',
      agentId: 'a1',
      thread: { handle: 'pepe' },
    });
  });
});

describe('what the account decides', () => {
  it.each([true, false, undefined])(
    'passes power-selector entitlement %s to the conversation',
    (entitled) => {
      world.powerEntitlement = entitled;
      mount();
      expect(content().canSelectPowerLevel).toBe(entitled === true);
    },
  );

  it('sends the signed-out to sign in, and leaves the signed-in to send', () => {
    world.authenticated = false;
    mount();
    content().onSignInRequired();
    expect(world.signIn).toHaveBeenCalledTimes(1);

    world.authenticated = true;
    mount();
    expect(content().onSignInRequired).toBeUndefined();
  });

  it('shows the usage limit as the app’s dialog, with the SDK’s way to dismiss it', () => {
    mount();
    const dismiss = vi.fn();
    const dialog = content().renderUsageLimit({
      error: new Error('limit'),
      dismiss,
    }) as React.ReactElement<{ onDismiss: () => void }>;
    expect(dialog.props.onDismiss).toBe(dismiss);
  });

  it('uses the welcome stack on Alia’s empty screen and omits composer suggestions', () => {
    mount();
    expect(content().renderWelcomeScreen).toEqual(expect.any(Function));
    expect(content().welcomeSuggestions).toBeUndefined();
    expect(content().onSuggestionQuery).toBeUndefined();
  });

  it('hands a Gemie its plan gate and its own conversation suggestions', () => {
    mount({ agentId: 'a1' });
    expect(content().renderWelcomeScreen).toBeUndefined();
    expect(content().voice.canStartVoice()).toBeNull();
    expect(content().welcomeSuggestions).toEqual([
      { id: 's1', text: 'Plan my week', template: false },
    ]);
    expect(content().suggestionMatches).toEqual([
      { id: 's2', text: 'Write to [name]', template: true },
    ]);
  });
});

describe('the frame', () => {
  it('draws an agent’s thread as chat bubbles, and Alia’s own chat plain', () => {
    mount({ conversationId: 'c1', agentId: 'a1', agentName: 'Atlas' });
    expect(content()).toMatchObject({ bubbles: true });
    mount({ conversationId: 'c1' });
    expect(content()).toMatchObject({ bubbles: false });
    mount({ conversationId: 'c1', agentId: ALIA_GEMIE_ID });
    expect(content()).toMatchObject({ bubbles: false });
  });

  it('stands the chat in the safe area, running only while on show', () => {
    mount();
    expect(content()).toMatchObject({
      isFocused: true,
      isDarkMode: true,
    });
  });
});
