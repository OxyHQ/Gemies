import { Platform } from 'react-native';
import { MessageSelectionTopToolbar, useMessageSelection } from './thread/MessageSelection';
import { MessageSelectionContext } from './thread/message-selection-context';
import { useConversationActionApprovals } from '../runtime/action-approvals';
import { optionOfKind } from '../runtime/approvals';
import { useApprovalActions } from '../runtime/use-approval-actions';
import { ApprovalBar } from './ApprovalBar';
/**
 * The conversation: top toolbar, thread and composer, with its voice call. The one screen of the
 * bottom sheet, `GemieChatScreen` and the Alia app — they are frames around this.
 *
 * It is the top of three layers, each depending only on the one before it: the runtime
 * (`useConversationThread`, the stream, the cache), the hooks that turn it into what a person does
 * (`useChatComposer`, `useChatVoice`, `useThreadView`), and this, which draws it — the thread
 * (`GemieThread`) and the agent's history behind it, the composer with its levels, suggestions and
 * questions, and the voice call: the button that opens it, the bar that replaces the composer, the
 * notices and the transcript in the thread. The call itself is not imported here: the entry that
 * bundles it hands it down (`VoiceCallContext`, `withVoiceCall`), so the text-only entries
 * (`@gemies/sdk/text`, `@gemies/sdk/ask/text`) never reach its modules.
 *
 * What a host brings is data and places: the conversation to show, the chrome around it
 * (`chrome`), its rows in the add menu, its words (`labels`), where the thought panel and a
 * scheduled task open (`runtime`), and a few gates (`voice`, `onSignInRequired`,
 * `renderUsageLimit`).
 */

import { getAccountDisplayName } from '@oxy.so/core';
import { useOxy } from '@oxy.so/services/ui/client';
import { AiChatContainer, type AiChatThreadHandle } from '@oxy.so/bloom/ai-chat';
import {
  AvatarFlightLayer,
  type AvatarFlights,
  useAvatarFlights,
} from '@oxy.so/bloom/avatar-flight';
import { Button } from '@oxy.so/bloom/button';
import { ScrollToBottomButton } from '@oxy.so/bloom/chat-screen';
import { RiEditLine } from '@oxy.so/bloom/icons/RiEditLine';
import { toast } from '@oxy.so/bloom/toast';
import { Text } from '@oxy.so/bloom/typography';
import {
  type ReactNode,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
} from 'react';
import { View } from 'react-native';
import type { SharedValue } from 'react-native-reanimated';
import { useAmbientWave } from '../hooks/useAmbientWave';
import { useAtBottom } from '../hooks/useAtBottom';
import { type GemieTurn, useChatComposer, useChatComposerInput } from '../hooks/useChatComposer';
import { useFindShortcut } from '../hooks/useFindShortcut';
import { latestAliaVoiceCaption, type AliaVoiceActivity } from '../hooks/useAliaVoicePresentation';
import { type GemieVoiceOptions, useChatVoice } from '../hooks/useChatVoice';
import { useAttachMenu } from '../hooks/useAttachMenu';
import { usePendingQuestions } from '../hooks/usePendingQuestions';
import { useThreadNavigation } from '../hooks/useThreadNavigation';
import { useThreadView } from '../hooks/useThreadView';
import { useTTS } from '../hooks/useTTS';
import { BubblesProvider } from '../lib/bubbles';
import { ALIA_GEMIE_ID, isDirectGemie, isGemieCall } from '../lib/alia-gemie';
import { GemieConversationOpenerProvider } from '../lib/gemie-conversation-opener';
import type { GemieAddMenu } from '../lib/add-menu';
import { GemieFlightsProvider } from '../lib/flights';
import {
  type GemieChatParticipants,
  type GemieParticipant,
  groupParticipants,
  leadOf,
} from '../lib/participants';
import { type GemieToolRenderers, GemieToolRenderersProvider } from '../lib/tool-renderers';
import { type GemieChartCards, GemieChartCardsProvider } from './charts/chart-cards';
import { DiffCommentsProvider, type DiffCommentsDraft } from './diff/diff-comments-context';
import { type GemieFileDiffRenderer, GemieFileDiffRendererProvider } from './diff/diff-renderer';
import { KeyboardSafeAreaFloor } from '../lib/keyboard';
import { type GemieChatLabels, GemieChatLabelsProvider, useLabels } from '../lib/labels';
import { type DeviceModel, buildPowerLevelOptions } from '../lib/power-level-options';
import { normalizePowerPreference } from '../runtime/power-levels';
import { GEMIE_FEATURES, featureOffer, useAgentFeatures, useAgentProfile } from '../runtime/agents';
import { type GemieRuntimeHost, GemieRuntimeProvider, useGemieRuntime } from '../runtime/config';
import { type GemieHostTools, APP_SLUG } from '../runtime/host-tools';
import { useConversationStore } from '../runtime/conversation-store';
import { useCreateConversation } from '../runtime/conversations';
import { usePollVote } from '../runtime/use-poll-vote';
import { useRefreshGemieThread } from '../runtime/use-gemie-thread';
import type { GemieThreadAddress } from '../runtime/routes';
import type { Message } from '../runtime/types';
import { useAgentActivity } from '../runtime/use-agent-activity';
import { useConversationThread } from '../runtime/use-conversation-thread';
import { UsageLimitError } from '../runtime/usage-limit-error';
import type { GemieSuggestion } from '../types';
import type { GemieAvatarState } from './GemieAvatar';
import { ConversationInput, type ConversationInputProps } from './ConversationInput';
import { GemieGroupWelcome } from './GemieGroupWelcome';
import { GemieWelcomeMessage } from './GemieWelcomeMessage';
import { AmbientField } from './AmbientField';
import { GemieBetweenGemies } from './GemieBetweenGemies';
import { GemieConversationFrame } from './GemieConversationFrame';
import { FollowUpStatus } from './thread/FollowUpStatus';
import { GemieThread } from './thread/GemieThread';
import { ThreadFindBar } from './thread/ThreadFindBar';
import { ThreadSearch } from './thread/ThreadSearch';
import { GemieVoiceButton } from './GemieVoiceButton';
import { LONG_THREAD_TURNS, ThreadTurnList, ThreadTurnsButton } from './thread/ThreadTurns';
import { VoiceCallContext } from './voice/VoiceCallContext';
import { createTokenStyles } from '@oxy.so/bloom/theme';

/** The agent a chat is opened on: its lead instead of Alia. */
export interface GemieChatAgentRef {
  id: string;
}

/** What the chat tells its chrome: whether there is a conversation to act on, who takes part, what the lead is doing. */
export interface GemieChatState {
  /** The conversation open, or `undefined` before the first turn creates one. */
  conversationId: string | undefined;
  hasMessages: boolean;
  /** Begin a new conversation. Nothing is deleted: the old one stays in the list. */
  startOver: () => void;
  /** Empty the open conversation, on the server and on screen. */
  clearMessages: () => Promise<unknown>;
  /** What the lead is doing; the top toolbar's avatar shows it. */
  markState: GemieAvatarState;
  /**
   * Who is in the conversation — the lead, and the agents it consulted once they have joined.
   * Pass it to `gemieParticipantsTitle` wherever the chrome puts the conversation's title.
   */
  participants: GemieChatParticipants;
  /** Top toolbar action for a one-to-one Gemie call. Alia offers voice in her composer. */
  startVoice?: () => void;
  /** Keep the call action visible but disabled until this chat is ready to place a call. */
  voiceBusy?: boolean;
  /** Search what was said in the agent's thread. Present only on a thread (`threadHandle`, `gemieThread`). */
  openSearch: (() => void) | undefined;
  /** Find words in the conversation on screen (⌘F / Ctrl+F on web). Present once there is something to find. */
  openFind: (() => void) | undefined;
  /** The list of the conversation's turns, each a jump to it. Present once there is a turn. */
  openTurns: (() => void) | undefined;
  /** The conversation as it stands now, for an export. Read when called, not when rendered. */
  getMessages: () => readonly Message[];
}

/** What the container draws around the thread. */
export interface GemieChatChrome {
  /** The top bar. */
  topToolbar?: ReactNode;
  /** The crumb of the container's breadcrumb row. */
  title?: string;
  /** The project the chat is filed under, in the breadcrumb. */
  project?: string;
  /** The chat's own actions, at the end of the breadcrumb row. */
  actions?: ReactNode;
  /** The host supplies the Gemie call action in its top toolbar or top toolbar actions. */
  voiceInTopToolbar?: boolean;
}

export interface GemieChatContentProps {
  // ── Which conversation ──
  /**
   * The conversation to show. Given, the host owns which one is open (a route) and learns of a new
   * one through `onConversationChange`; omitted, the chat keeps its own — unless the host
   * navigates (`runtime.openConversation`), which then decides: the chat starts empty and
   * creates its conversation with the first turn, or the first call.
   */
  conversationId?: string;
  /**
   * The agent this chat is with, any agent the person can reach: it leads the conversation — its
   * greeting, name, character and starters, and the top toolbar's first avatar. Omitted, Alia.
   */
  agent?: GemieChatAgentRef;
  /**
   * The handle of the agent's permanent thread, when this conversation is the active stretch of
   * one: the conversations behind it are paged in above, and the thread can be searched. Omitted,
   * the chat is one conversation with nothing behind it.
   */
  threadHandle?: string;
  /**
   * The same, for a thread addressed by its gemie's id — Alia's, whose account has no handle yet
   * (ADR 0034): what `useGemieThread` answers. `threadId` is her thread row, so the next stretch the
   * chat offers stays in the thread instead of becoming a loose chat. Give one of `threadHandle` and
   * `gemieThread`; the handle wins if both are given.
   */
  gemieThread?: { readonly gemieId: string; readonly threadId: string | null };
  /** The chat opened a conversation (a new one, from a first turn or a call) or left it (`undefined`). */
  onConversationChange?: (conversationId: string | undefined) => void;
  /** The host's side of the conversation runtime: navigation, artifacts, credits… */
  runtime?: GemieRuntimeHost;
  /**
   * Nothing is stored: the first turn is sent without creating a conversation, so the whole chat
   * lives on this screen (ghost mode).
   */
  ephemeral?: boolean;
  apiUrl?: string;
  /**
   * The Oxy app this chat is embedded in, by its slug (`homiio`, `mercaria`). A conversation the
   * chat starts is labelled with it, so the app can list only its own
   * (`useConversations({ app })`), and its `hostTools` are this app's. Omitted, the chat is
   * Alia's own (`docs/agent-embedding.md` §6).
   */
  app?: string;
  /** App context injected into the system prompt. */
  clientContext?: string;
  /**
   * The UI effects this app's client performs for the lead (`docs/agent-embedding.md` §2). Declared
   * with every turn under the chat's `app`, which a chat with host tools must name; an action the
   * stream asks for is performed once, by `execute`, and its outcome reaches the model with the
   * next turn.
   */
  hostTools?: GemieHostTools;
  /** The app's own drawing of a catalogue tool's result, keyed `<app>:<tool>`, before the generic card. */
  toolRenderers?: GemieToolRenderers;
  /**
   * The chart cards the conversation draws with, over the entry's own (Bloom's). Only
   * `@gemies/sdk/ask/lean` comes without them, so a host on it passes its own here.
   */
  chartCards?: GemieChartCards;
  /**
   * How the patch of a file an agent changed is drawn, over the SDK's plain lines. The app brings
   * syntax highlighting and a split layout on the web; the SDK depends on neither.
   */
  fileDiffRenderer?: GemieFileDiffRenderer;
  /**
   * The lead's feature gate refused something (`attachments.documents`…): the host shows its own
   * upsell. Also called for a locked row of the attach menu.
   */
  onFeatureLocked?: (key: string) => void;
  // ── The power level ──
  /**
   * The power level (`auto`, `instant`, `medium`, `high`, `xhigh`, `pro`, `ultra`) or exact
   * `publisher/model` every turn is sent with; omitted, the server's default.
   */
  model?: string;
  /** Makes the level selectable in the composer: the person picked `model`. Omitted, no selector. */
  onModelChange?: (model: string) => void;
  /** Authenticated account's power-selector entitlement. Alia stays on Auto while unknown. */
  canSelectPowerLevel?: boolean;
  /** Models on the person's own devices, offered after the levels in the selector. */
  deviceModels?: readonly DeviceModel[];
  // ── Words ──
  /** Overrides for the chat's own copy; anything omitted is English. */
  labels?: Partial<GemieChatLabels>;
  /** The empty chat's greeting; omitted, the agent's own, or Alia greets the signed-in person by name (`labels`). */
  welcomeGreeting?: string;
  welcomeSubtitle?: string;
  /** The lines offered over the composer on an empty chat; omitted, the agent's starters. */
  welcomeSuggestions?: GemieSuggestion[];
  /** Drawn under the empty chat's greeting — the sheet's recent conversations with its lead. */
  welcomeAccessory?: ReactNode;
  /** Full-height content for an empty conversation. Its actions can prepare an editable draft. */
  renderWelcomeScreen?: (insertDraft: (text: string) => void) => ReactNode;
  /** What the host found for the typed text (see `onSuggestionQuery`). */
  suggestionMatches?: GemieSuggestion[];
  /** The typed text, once typing has settled, for the host to search suggestions with. */
  onSuggestionQuery?: (query: string) => void;
  /** A suggestion was picked (before it is sent, or put in the composer if it is a template). */
  onSuggestionPicked?: (suggestion: GemieSuggestion) => void;
  // ── The frame ──
  /**
   * What the container draws around the thread, from what the chat knows (who took part, whether
   * there is anything to clear, whether it is a searchable thread).
   */
  chrome?: (state: GemieChatState) => GemieChatChrome;
  /**
   * Override the direct chat's layout. Gemies and groups use messaging bubbles and a chat
   * composer by default. Alia uses her prompt composer and plain responses.
   */
  bubbles?: boolean;
  /**
   * The conversation is a GROUP: its members, in the order they answer (two or more). Nobody leads
   * it, so the top toolbar lists them all, the empty chat shows them together, and every reply is a
   * bubble under its author's name. The host reads them from the conversation's `memberAgentIds`.
   */
  group?: readonly GemieParticipant[];
  /**
   * The host is still resolving WHICH conversation this is (an agent's thread is looked up by its
   * handle before its conversation is known). The chat is drawn at once, with the thread's
   * skeleton where the turns will be, and cannot send until the host says what it is talking to.
   */
  loading?: boolean;
  /** Dark-mode flag — forwarded to the ambient wave overlay. */
  isDarkMode?: boolean;
  /** The ambient field's shape: the whole `screen` (default) or a `sheet`'s smaller one. */
  layout?: 'screen' | 'sheet';
  /**
   * Whether the screen holding the chat is the one on show. A screen kept mounted under another
   * pauses its ambient field, and a live call ends when it is not. Default `true`.
   */
  isFocused?: boolean;
  /**
   * Space the composer keeps clear at the bottom edge, in px — the home indicator, when the chat
   * is flush with the screen. It gives way to the keyboard. The ambient background still runs
   * behind it.
   */
  bottomInset?: number;
  // ── The composer ──
  /** The host's rows in the add menu. Omitted, the menu offers photos and files, as the lead takes them. */
  addMenu?: GemieAddMenu;
  /** The tab on the composer's top edge (the project the chat is filed under). Replaced by the edit strip while a question is rewritten. */
  composerStatus?: ReactNode;
  /** Error handler (e.g. toast) */
  onError?: (message: string) => void;
  /**
   * The person is signed out and sent a turn: the host asks them to sign in. The draft stays in
   * the composer. Omitted, the turn is sent and the server's refusal is told.
   */
  onSignInRequired?: () => void;
  /**
   * The turn was refused for the person's usage limit: the composer is closed until `dismiss`,
   * and this draws what the host says about it (a dialog).
   */
  renderUsageLimit?: (limit: { error: UsageLimitError; dismiss: () => void }) => ReactNode;
  /**
   * The chat's voice call. On by default where the call is bundled (the root entry and
   * `@gemies/sdk/ask`); the text-only entries have none. `false` makes the chat text-only. An object brings
   * what only the host knows: the gate before a call (`canStartVoice`, `onVoiceBlocked`), what
   * to refresh when one ends (`onCallEnded`), where its notices go (`onNotice`), the sounds it
   * plays. The call always lives in the chat's conversation, made when it starts if the chat has
   * none.
   */
  voice?: false | GemieVoiceOptions;
  /** A host can present this chat in a dismissible surface while its live room stays mounted. */
  presentContent?: (chat: ReactNode) => ReactNode;
  onAliaVoiceActivity?: (activity: AliaVoiceActivity | null) => void;
  onEndVoicePressed?: () => void;
  // ── The sheet's ──
  /**
   * Hands the first turn of an empty chat to the host instead of sending it here — a sheet opens
   * the conversation in a new sheet over this one. Omitted, the chat sends it itself.
   */
  onStart?: (turn: GemieTurn) => void;
  /**
   * The avatar flights this chat takes part in, when a sheet shares them across its chats (the
   * greeting's avatar flies into a top toolbar in another sheet). Omitted, the chat has its own.
   */
  flights?: AvatarFlights;
  /** A turn sent once as this chat mounts: the conversation a sheet was opened for. */
  initialTurn?: GemieTurn;
  /**
   * The `animatedProgress` of the Bloom sheet this chat is in. The composer takes focus (and on
   * native opens the keyboard) once it reads `1`, so the person can type as soon as the sheet is
   * up. Omitted, the chat is not in a sheet and focus is left alone.
   */
  presentedProgress?: SharedValue<number>;
  /** Internal sheet lifecycle bridge: receives the live request canceller. */
  onStopReady?: (stop: (() => void) | null) => void;
  /** Detach a closed view while its durable answer continues. Never invokes explicit Stop. */
  onDetachReady?: (detach: (() => void) | null) => void;
}

/** No live conversation while the thread looks at a moment of its past, as ONE array. */
const NO_MESSAGES: Message[] = [];

/** A host without renderers, as ONE object, so the thread's rows do not re-render for a new `{}`. */
const NO_RENDERERS: GemieToolRenderers = {};

/** The conversation view: everything of `GemieChatContentProps` that is not about which conversation is open. */
type ConversationViewProps = Omit<
  GemieChatContentProps,
  | 'labels'
  | 'onConversationChange'
  | 'runtime'
  | 'conversationId'
  | 'apiUrl'
  | 'toolRenderers'
  | 'chartCards'
  | 'fileDiffRenderer'
  | 'onFeatureLocked'
> & { conversationId: string | undefined };

function ConversationComposer({
  controller,
  onDecline,
  busy,
  ...props
}: Omit<
  ConversationInputProps,
  'value' | 'onValueChange' | 'onSubmit' | 'onKeyPress' | 'suggestions'
> & {
  controller: ReturnType<typeof useChatComposer>;
  onDecline?: (words: string) => Promise<void>;
}) {
  const field = useChatComposerInput(controller);
  const feedback = field.text.trim();
  const declining = Boolean(onDecline && feedback);
  return (
    <ConversationInput
      {...props}
      value={field.text}
      onValueChange={controller.setText}
      onKeyPress={field.onKeyPress}
      suggestions={field.suggestions}
      busy={busy && !declining}
      onSubmit={() => void (onDecline && feedback ? onDecline(feedback) : field.submit(field.text))}
    />
  );
}

function GemieConversationView({
  clientContext,
  model: requestedModel,
  onModelChange: changeModel,
  canSelectPowerLevel,
  deviceModels,
  conversationId,
  agent,
  hostTools,
  threadHandle,
  gemieThread,
  ephemeral = false,
  onError,
  welcomeGreeting,
  welcomeSubtitle,
  welcomeSuggestions,
  welcomeAccessory,
  renderWelcomeScreen,
  suggestionMatches,
  onSuggestionQuery,
  onSuggestionPicked,
  chrome,
  bubbles,
  group,
  loading = false,
  isDarkMode,
  layout = 'screen',
  isFocused = true,
  bottomInset,
  addMenu,
  composerStatus,
  onSignInRequired,
  renderUsageLimit,
  voice: voiceOptions,
  presentContent,
  onAliaVoiceActivity,
  onEndVoicePressed,
  onStart,
  flights: sharedFlights,
  initialTurn,
  presentedProgress,
  onStopReady,
  onDetachReady,
}: ConversationViewProps) {
  const styles = useStyles();
  const ownFlights = useAvatarFlights();
  const flights = sharedFlights ?? ownFlights;
  const labels = useLabels();
  const { t } = labels;
  const runtime = useGemieRuntime();
  const { user, isAuthenticated } = useOxy();
  const agentId = agent?.id;
  const personalAlia = !group && !isGemieCall(agentId);
  const allowed = personalAlia && isAuthenticated && canSelectPowerLevel === true;
  const onModelChange = allowed ? changeModel : undefined;
  const model =
    changeModel && !allowed
      ? 'auto'
      : changeModel
        ? normalizePowerPreference(requestedModel)
        : requestedModel;
  const usesBubbles = group !== undefined || (bubbles ?? isGemieCall(agentId));

  // ── Who leads: the agent the chat was opened on, or Alia ──
  const { value: profile } = useAgentProfile(agentId);
  const leadPending = group === undefined && isGemieCall(agentId) && profile?.id !== agentId;
  const lead = useMemo(
    () => (group === undefined ? leadOf(profile) : groupParticipants(group).lead),
    [group, profile],
  );
  const { value: features } = useAgentFeatures(agentId);

  // A failure reaches the host's handler when it has one, and Bloom's toast otherwise.
  const reportError = useCallback(
    (message: string, title?: string) => {
      if (onError) onError(title ? `${title}: ${message}` : message);
      else toast.error(title ?? message, title ? { description: message } : undefined);
    },
    [onError],
  );

  // ── The conversation ──
  const groupIds = useMemo(() => group?.map((member) => member.id), [group]);
  const thread = useConversationThread({
    conversationId,
    replyLayout: usesBubbles ? 'bubbles' : undefined,
    queueMessages: group !== undefined || isGemieCall(agentId),
    groupIds,
    ephemeral,
    agentId,
    model,
    clientContext,
    hostTools,
  });
  const {
    messages,
    setMessages,
    isLoading,
    composerPhase,
    conversationLoading,
    error,
    clearError,
    stopGeneration: stop,
    detachGeneration: detach,
    startOver,
    clearConversation,
    suggestedNewConversation,
    dismissSuggestedNewConversation,
    agentRun,
    approvals: approvalEntries,
    settleApproval,
    failedTurn,
    retryFailedTurn,
  } = thread;
  // Who is in it is known when it opens: its lead, or a group's members (ADR 0020 §7).
  const participants = useMemo(
    () => ({
      ...(group === undefined
        ? { lead, joined: [], directGemieId: agentId ?? ALIA_GEMIE_ID }
        : groupParticipants(group)),
      ...(leadPending ? { leadPending } : {}),
      ...(conversationId === undefined ? {} : { conversationId }),
    }),
    [group, lead, agentId, leadPending, conversationId],
  );
  const asked = usePendingQuestions(messages, isLoading);
  const gemieId = gemieThread?.gemieId;
  const votePoll = usePollVote(conversationId, setMessages);
  const threadAddress = useMemo<GemieThreadAddress | undefined>(
    () =>
      threadHandle !== undefined
        ? { handle: threadHandle }
        : gemieId !== undefined
          ? { gemieId }
          : undefined,
    [threadHandle, gemieId],
  );
  const view = useThreadView(threadAddress, conversationId);
  // A conversation between gemies a card in the thread opened (ADR 0042), read-only, drawn over the
  // chat (which stays mounted under it, so its scroll and the draft are as they were on the way back).
  const [betweenGemies, setBetweenGemies] = useState<{
    conversationId: string;
    chainId?: string;
  } | null>(null);
  const closeBetweenGemies = useCallback(() => setBetweenGemies(null), []);
  const openDirectChat = runtime.host.openDirectChat;
  const openExchangeAuthor = useCallback<NonNullable<GemieRuntimeHost['openDirectChat']>>(
    (author) => {
      closeBetweenGemies();
      openDirectChat?.(author);
    },
    [closeBetweenGemies, openDirectChat],
  );
  const visibleRun =
    agentRun && isDirectGemie(agentRun.agentId || null, participants.directGemieId)
      ? agentRun
      : null;
  const agentActivity = useAgentActivity(visibleRun?.turnId ?? null, visibleRun?.agentId);

  // The turn was refused for the usage limit: the composer is closed until the host's dialog is
  // dismissed. Name as well as class — Hermes can break `instanceof` for Error subclasses.
  const usageLimit =
    error instanceof UsageLimitError || error?.name === 'UsageLimitError'
      ? (error as UsageLimitError)
      : null;
  const closed = usageLimit !== null;

  useEffect(() => {
    onStopReady?.(stop);
    return () => onStopReady?.(null);
  }, [onStopReady, stop]);
  useEffect(() => {
    onDetachReady?.(detach);
    return () => onDetachReady?.(null);
  }, [onDetachReady, detach]);

  // ── What the person does: write, send, rewrite, call ──
  // An agent's starters are its welcome suggestions, unless the host brought its own.
  const starters = useMemo<GemieSuggestion[] | undefined>(
    () =>
      lead.starters.length === 0
        ? undefined
        : lead.starters.map((starter, index) => ({
            id: `starter-${index}`,
            text: starter.prompt,
          })),
    [lead.starters],
  );
  const loadingHistory = loading || conversationLoading;
  const composer = useChatComposer({
    conversationId,
    thread,
    loadingHistory,
    ephemeral,
    closed,
    onWrite: view.backToLatest,
    onStart,
    flights,
    group,
    lead,
    initialTurn,
    onSignInRequired,
    reportError,
    welcomeSuggestions: renderWelcomeScreen ? undefined : (welcomeSuggestions ?? starters),
    suggestionMatches,
    onSuggestionQuery,
    onSuggestionPicked,
    presentedProgress,
  });

  // The diff viewers in the thread write their comments into this chat's draft.
  const { diffComments, addDiffComment, removeDiffComment } = composer;
  const diffCommentsDraft = useMemo<DiffCommentsDraft>(
    () => ({ comments: diffComments, add: addDiffComment, remove: removeDiffComment }),
    [diffComments, addDiffComment, removeDiffComment],
  );
  // Without a call handed down (a text-only entry), the chat is text-only whatever `voice` says. A
  // group is too: a call has one gemie, and a group's turns are its members' (the server refuses it).
  const VoiceCall = useContext(VoiceCallContext);
  const voice = useChatVoice({
    options: VoiceCall === null || group !== undefined ? false : voiceOptions,
    conversationId,
    agentId,
    isFocused,
    leadPending,
    ensureConversation: thread.ensureConversation,
    messages: thread.transcriptMessages ?? messages,
    setMessages,
    storedMessages: thread.conversation?.messages,
    isLoading,
  });
  // The default menu offers what the lead takes: Alia every attachment; an agent what its feature
  // answer lists, nothing until it has answered.
  const offers = useMemo(() => {
    const states = agentId === undefined ? undefined : (features ?? []);
    return {
      images: featureOffer(states, GEMIE_FEATURES.images),
      documents: featureOffer(states, GEMIE_FEATURES.documents),
    };
  }, [agentId, features]);
  const attachMenu = useAttachMenu(composer.address, offers, runtime.host.onFeatureLocked);
  const menu = addMenu ?? attachMenu;
  const modes = useMemo(
    () => (onModelChange ? buildPowerLevelOptions(t, deviceModels ?? []) : undefined),
    [onModelChange, t, deviceModels],
  );

  // ── The way back to the newest turn ──
  const threadRef = useRef<AiChatThreadHandle | null>(null);
  const { isAtBottom, onScroll } = useAtBottom();
  const jumpToEnd = useCallback(() => threadRef.current?.scrollToEnd({ animated: false }), []);

  // ── The ambient wave — one persistent overlay across idle, voice, read-aloud and dictation ──
  const tts = useTTS({ apiUrl: runtime.apiUrl, ...runtime.speech });
  const actionApprovals = useConversationActionApprovals(
    isAuthenticated ? user?.id : undefined,
    conversationId,
    isLoading,
  );
  const { state: voiceState } = voice;
  const inVoice =
    VoiceCall !== null && voice.enabled && (voice.isActive || voice.launcher.isPreparing);
  const inGemieCall = inVoice && group === undefined && isGemieCall(agentId) && !leadPending;
  const separateVoice = presentContent !== undefined && !inGemieCall;
  const [liveControls, setLiveControls] = useState<ReactNode>(null);
  const activity = voice.agentState ?? 'idle';
  const amplitude = voice.state?.waveAmplitude;
  const speaker = voice.state?.speaker;
  const transcript = voice.state?.messages;
  const caption = useMemo(
    () => (onAliaVoiceActivity ? latestAliaVoiceCaption(transcript) : undefined),
    [transcript, onAliaVoiceActivity],
  );
  useEffect(() => {
    onAliaVoiceActivity?.(
      inVoice && !inGemieCall
        ? {
            agentState: activity,
            waveAmplitude: amplitude,
            speaker,
            ...(caption ? { caption } : {}),
          }
        : null,
    );
  }, [inVoice, inGemieCall, activity, amplitude, speaker, caption, onAliaVoiceActivity]);
  useEffect(() => () => onAliaVoiceActivity?.(null), [onAliaVoiceActivity]);
  const ambientPaused = !isFocused || inGemieCall;
  const wave = useAmbientWave({
    synthesizeMotion: Platform.OS !== 'web',
    paused: ambientPaused,
    voice: voiceState
      ? {
          isActive: voice.isActive,
          isConnected: voiceState.isConnected,
          agentState: voiceState.agentState,
          waveAmplitude: voiceState.waveAmplitude,
        }
      : undefined,
    isTTSPlaying: tts.playbackState === 'playing',
    ttsWaveAmplitude: tts.ttsWaveAmplitude,
    isGenerating: isLoading,
  });
  // The welcome and a call are the field's moments, so they get the intro's full strength; a
  // conversation being read keeps the hook's subtle one, so the text stays easy to read.
  const ambientIntensity = voice.isActive || composer.firstTurn ? 1 : wave.intensity;
  const background = useMemo(
    () => (
      <AmbientField
        layout={layout}
        ambientMotion={wave.mode === 'thinking' ? 'thinking' : 'idle'}
        waveAmplitude={wave.waveAmplitude}
        agentState={wave.agentState}
        intensity={ambientIntensity}
        isDarkMode={isDarkMode}
        // A screen kept mounted under another does not keep animating back there.
        paused={ambientPaused}
      />
    ),
    [
      layout,
      wave.waveAmplitude,
      wave.agentState,
      wave.mode,
      ambientIntensity,
      isDarkMode,
      ambientPaused,
    ],
  );

  // ── The greeting of an empty chat ──
  const { insertWelcomeDraft } = composer;
  const greeting =
    welcomeGreeting ??
    lead.greeting ??
    (isAuthenticated && user
      ? labels.greetingNamed(getAccountDisplayName(user, labels.locale))
      : labels.greeting);
  // An agent's chat greets as the agent: nothing, rather than Alia, until its profile is read.
  const welcome = useMemo(
    () =>
      leadPending ? null : (
        <View style={styles.welcome}>
          {group === undefined ? (
            <GemieWelcomeMessage greeting={greeting} subtitle={welcomeSubtitle} lead={lead} />
          ) : (
            <GemieGroupWelcome members={group} />
          )}
          {welcomeAccessory}
        </View>
      ),
    [leadPending, greeting, welcomeSubtitle, lead, group, welcomeAccessory, styles],
  );

  // ── The agent's offer to start the next stretch fresh ──
  const { run: createConversation } = useCreateConversation();
  const refreshThread = useRefreshGemieThread();
  /**
   * Take the agent up on its offer: start the next stretch of this thread.
   *
   * The agent cannot do this — its tool emits one frame and writes nothing — so the act is the
   * person's, here. A new conversation with the same agent becomes the most recent, which is the
   * one the thread calls active, so re-reading the thread is what moves the screen onto it. On a
   * chat that is not a thread there is nothing to continue: the offer empties the chat, which is
   * "start a new conversation" on a screen that has no thread.
   *
   * A thread with a row of its own (Alia's: `gemieThread.threadId`) is continued by that row, since
   * a conversation with her that names only her gemie is a loose chat, not her thread's.
   */
  const threadRowId = gemieThread?.threadId ?? null;
  const acceptNewConversation = useCallback(() => {
    dismissSuggestedNewConversation();
    const next =
      threadRowId !== null ? { threadId: threadRowId } : agentId !== undefined ? { agentId } : null;
    if (threadAddress === undefined || next === null) {
      void startOver();
      return;
    }
    // Created, the thread is read again and moves onto it; a refusal was already told.
    createConversation(next).then(
      () => refreshThread(threadAddress),
      () => undefined,
    );
  }, [
    agentId,
    threadAddress,
    threadRowId,
    createConversation,
    refreshThread,
    dismissSuggestedNewConversation,
    startOver,
  ]);
  const newConversationOffer = useMemo(
    () =>
      suggestedNewConversation === null
        ? undefined
        : {
            reason: suggestedNewConversation,
            onAccept: acceptNewConversation,
            onDismiss: dismissSuggestedNewConversation,
          },
    [suggestedNewConversation, acceptNewConversation, dismissSuggestedNewConversation],
  );

  // A coding CLI's question to its own user (ADR 0043 §5): the host carries the answer to Gemies.
  // The thread's card and the composer's bar answer through the same actions.
  const decideApproval = runtime.host.onApprovalDecision;
  const stopTurn = useCallback(() => void stop(), [stop]);
  const approvals = useApprovalActions({
    entries: approvalEntries,
    agentName: lead.name,
    onDecide:
      decideApproval === undefined
        ? undefined
        : (entry, decision, details) =>
            decideApproval(entry.requestId, entry.agentId, decision, details),
    onSettled: settleApproval,
    onStopTurn: stopTurn,
    grants: {
      agentId,
      conversationId,
      list: runtime.host.listApprovalGrants,
      revoke: runtime.host.revokeApprovalGrant,
    },
  });
  // While a question waits, a reply typed in the composer is the answer: it declines the request
  // and the words go to the agent. The composer says so, and sends instead of stopping.
  const decliningOption =
    approvals.canAnswer && approvals.pending !== undefined
      ? optionOfKind(approvals.pending, 'deny')
      : undefined;
  const submitReply = useCallback(
    async (words: string) => {
      const entry = approvals.pending;
      if (!entry || !decliningOption || words === '') return;
      const sent = await approvals.decide(entry, 'deny', {
        optionId: decliningOption.id,
        feedback: words,
      });
      if (sent) composer.setText('');
    },
    [approvals, composer, decliningOption],
  );

  // ── Moving around a long thread: find, and the list of turns ──
  const showsPast = view.jumped;
  const pastMessages = view.history?.messages;
  /** What the thread draws, oldest first: the history behind it, then the conversation. */
  const threadRows = useMemo<Message[]>(
    () => [
      ...(pastMessages ?? []),
      // Nothing live under a window: it is a view of the past.
      ...(showsPast ? [] : messages.filter((m) => m.role === 'user' || m.role === 'assistant')),
    ],
    [pastMessages, showsPast, messages],
  );
  const navigation = useThreadNavigation(threadRows, conversationId);
  const { openFind, openTurns, close: closeNavigation } = navigation;
  const { closeSearch, openSearch: openThreadSearch } = view;
  // One thing over the thread at a time.
  const findInThread = useCallback(() => {
    closeSearch();
    openFind();
  }, [closeSearch, openFind]);
  const listTurns = useCallback(() => {
    closeSearch();
    openTurns();
  }, [closeSearch, openTurns]);
  const searchThread = useCallback(() => {
    closeNavigation();
    openThreadSearch();
  }, [closeNavigation, openThreadSearch]);
  const turnCount = useMemo(
    () => threadRows.reduce((count, m) => (m.role === 'user' ? count + 1 : count), 0),
    [threadRows],
  );
  const canFind = threadRows.length > 0;
  const canList = turnCount > 0;
  useFindShortcut(canFind && isFocused && betweenGemies === null ? findInThread : undefined);

  // A message not yet in a turn being answered: said above the composer while that is so.
  const queued = useConversationStore(
    (s) =>
      conversationId !== undefined && s.pendingInitialMessage?.conversationId === conversationId,
  );
  const followUp = approvals.steering.size > 0 ? 'steering' : queued ? 'queued' : undefined;

  // ── The chrome ──
  const latestMessages = useRef(messages);
  latestMessages.current = messages;
  const hasMessages = messages.length > 0;
  const voiceBusy = voice.enabled
    ? !isFocused ||
      (leadPending && isAuthenticated) ||
      voice.isActive ||
      isLoading ||
      loading ||
      betweenGemies !== null
    : undefined;
  const latestVoiceAction = useRef<(() => void) | undefined>(undefined);
  latestVoiceAction.current = voiceBusy === false ? voice.activate : undefined;
  const activateVoice = useCallback(() => latestVoiceAction.current?.(), []);
  // A stored conversation can still be resolving its identity. The voice gate already excludes groups.
  const voicePlacement =
    !voice.enabled || (loading && agentId === undefined)
      ? undefined
      : isGemieCall(agentId)
        ? 'topToolbar'
        : 'composer';
  const startVoice = voicePlacement === 'topToolbar' ? activateVoice : undefined;
  const state = useMemo<GemieChatState>(
    () => ({
      conversationId,
      hasMessages,
      startOver,
      clearMessages: clearConversation,
      markState: voice.markState,
      participants,
      startVoice,
      voiceBusy,
      openSearch: threadAddress === undefined ? undefined : searchThread,
      openFind: canFind ? findInThread : undefined,
      openTurns: canList ? listTurns : undefined,
      getMessages: () => latestMessages.current,
    }),
    [
      conversationId,
      hasMessages,
      startOver,
      clearConversation,
      voice.markState,
      participants,
      startVoice,
      voiceBusy,
      threadAddress,
      searchThread,
      canFind,
      findInThread,
      canList,
      listTurns,
    ],
  );
  const frame = useMemo(() => chrome?.(state) ?? {}, [chrome, state]);

  // ── The composer ──
  const { editing, edit } = composer;
  const voiceButton =
    voicePlacement === 'composer' && !voice.isActive ? (
      <GemieVoiceButton
        agentId={agentId}
        placement="composer"
        onPress={activateVoice}
        disabled={voiceBusy}
      />
    ) : undefined;
  const status: ReactNode =
    editing !== undefined ? (
      // What is happening while a question is rewritten, and the way out of it. Drawn as the
      // status tab it replaces: the thread scrolls behind the composer, and a strip without the
      // tab's surface printed its words over the transcript's.
      <View style={styles.editingBar}>
        <RiEditLine size="sm" />
        <Text style={styles.editingLabel} numberOfLines={1}>
          {t('composer.editingMessage')}
        </Text>
        <Button appearance="subtle" tone="accent" size="xs" onPress={edit.cancel}>
          {t('composer.cancelEdit')}
        </Button>
      </View>
    ) : (
      composerStatus
    );

  const session =
    inVoice && VoiceCall ? (
      <VoiceCall
        {...voice.launcher.sessionProps}
        {...(inGemieCall ? { participant: lead, systemCalls: voice.systemCalls } : {})}
        onControlsChange={separateVoice ? setLiveControls : undefined}
        onEndPressed={separateVoice ? onEndVoicePressed : undefined}
      />
    ) : null;
  const composerNode = (
    <>
      {separateVoice ? (inVoice ? liveControls : null) : session}
      {!inVoice || inGemieCall ? (
        <ConversationComposer
          controller={composer}
          onDecline={decliningOption ? submitReply : undefined}
          // A different account is a different composer: reads in flight for the last one are
          // aborted rather than landing here.
          key={composer.address.account ?? ''}
          layout={usesBubbles ? 'chat' : 'pill'}
          expandOnFocus={personalAlia && layout === 'screen' && !usesBubbles}
          richMessageScope={conversationId ?? agentId}
          onSendRichMessage={editing ? undefined : composer.submitRichMessage}
          apiUrl={runtime.apiUrl}
          speechLanguage={runtime.speech.language}
          dictationDisabled={inGemieCall}
          inputRef={composer.inputRef}
          disableKeyboardAvoidance
          // Asked beside the field, not in the thread: the card docks above the composer.
          questions={{
            items: asked.questions,
            onSubmit: (message) => void composer.sendTurn(message, undefined, composer.turnOptions),
            onDismiss: asked.dismiss,
            autoFocus: isFocused,
          }}
          replyTo={editing ? undefined : composer.replyTo}
          onCancelReply={composer.cancelReply}
          // Stop gives way to send while a reply would decline the question the agent waits on.
          busy={isLoading}
          followUp={
            followUp === undefined ? undefined : (
              <FollowUpStatus state={followUp} agent={lead.name} />
            )
          }
          approval={
            approvals.pending === undefined ? undefined : (
              <ApprovalBar approvals={approvals} isFocused={isFocused} />
            )
          }
          loaderPhase={composerPhase}
          disabled={closed || loading}
          onStop={stop}
          emptyAction={voiceButton}
          accessory={
            <ScrollToBottomButton
              visible={!isAtBottom}
              onPress={jumpToEnd}
              accessibilityLabel={t('chat.bloom.scrollToLatest')}
            />
          }
          placeholder={
            closed
              ? t('usageLimit.inputDisabledPlaceholder')
              : editing !== undefined
                ? t('composer.editPlaceholder')
                : approvals.pending !== undefined && decliningOption !== undefined
                  ? t('chat.approval.replyPlaceholder', { agent: lead.name })
                  : group === undefined
                    ? labels.placeholder(lead.name)
                    : labels.composerMessage
          }
          inputLabel={group && !closed && !editing ? t('chat.groupPlaceholder') : undefined}
          status={status}
          // The mode selector is the power level: how much power this turn gets.
          {...(modes === undefined
            ? {}
            : { modes, mode: model ?? 'auto', onModeChange: onModelChange })}
          addMenu={menu.groups}
          onAddMenuSelect={menu.onSelect}
          diffComments={diffComments}
          onRemoveDiffComment={removeDiffComment}
          attachments={composer.photos}
          onAddAttachment={composer.addAttachment}
          onRemoveAttachment={composer.removeAttachment}
          attachmentKinds={addMenu === undefined ? attachMenu.kinds : undefined}
          onError={onError}
        />
      ) : null}
      {layout === 'sheet' && bottomInset !== undefined && bottomInset > 0 ? (
        <KeyboardSafeAreaFloor inset={bottomInset} />
      ) : null}
    </>
  );

  const selection = useMessageSelection(
    JSON.stringify([composer.address.account, agentId, conversationId, showsPast]),
    showsPast ? NO_MESSAGES : messages,
    view.history?.messages,
  );
  const chat = (
    <GemieFlightsProvider value={flights}>
      <GemieConversationFrame
        background={background}
        readOnlyContent={
          betweenGemies === null ? undefined : (
            <GemieBetweenGemies
              {...betweenGemies}
              onBack={closeBetweenGemies}
              onOpenDirectChat={openDirectChat ? openExchangeAuthor : undefined}
              surface={false}
            />
          )
        }
      >
        <MessageSelectionContext.Provider value={selection}>
          <AiChatContainer
            topToolbar={
              selection.parts.size ? (
                <MessageSelectionTopToolbar selection={selection} />
              ) : (
                frame.topToolbar
              )
            }
            title={frame.title}
            project={frame.project}
            actions={
              startVoice && frame.topToolbar == null && !frame.voiceInTopToolbar ? (
                <>
                  {frame.actions}
                  <GemieVoiceButton agentId={agentId} disabled={voiceBusy} onPress={startVoice} />
                </>
              ) : (
                frame.actions
              )
            }
            composer={composerNode}
            composerKeyboard={layout === 'screen' ? 'follow' : 'host'}
            composerBottomInset={bottomInset}
            composerScrimExtent={usesBubbles ? 'edge' : undefined}
            // The thread scrolls behind the top toolbar and composer, which fade in over it.
            floatingChrome
            // The shared conversation frame paints the backdrop behind both transcripts.
            surface={false}
          >
            <BubblesProvider value={usesBubbles}>
              <GemieConversationOpenerProvider value={setBetweenGemies}>
                <DiffCommentsProvider value={diffCommentsDraft}>
                  <GemieThread
                    // Nothing live under a window: it is a view of the past, and the conversation being
                    // streamed into is not below it in the thread.
                    messages={showsPast ? NO_MESSAGES : messages}
                    conversationId={conversationId}
                    participants={participants}
                    defaultAuthor={group === undefined && !leadPending ? lead : undefined}
                    autoFollow={betweenGemies === null}
                    showActivity={!showsPast}
                    isAtBottom={isAtBottom}
                    isLoading={isLoading}
                    conversationLoading={loadingHistory}
                    history={view.history}
                    focusCursor={view.focusCursor}
                    jumpTo={navigation.jump}
                    highlightedId={navigation.highlightedId}
                    failedTurn={failedTurn}
                    onRetryTurn={retryFailedTurn}
                    onRegenerate={composer.regenerate}
                    onStartEdit={edit.start}
                    newConversationOffer={newConversationOffer}
                    approvals={approvals}
                    actionApprovals={showsPast ? undefined : actionApprovals}
                    agentActivity={visibleRun === null ? null : agentActivity}
                    call={voice.isActive ? { agentState: voice.agentState } : undefined}
                    empty={welcome}
                    emptyScreen={
                      composer.firstTurn && !showsPast && !inVoice
                        ? renderWelcomeScreen?.(insertWelcomeDraft)
                        : undefined
                    }
                    threadRef={threadRef}
                    onScroll={onScroll}
                    onReplyTarget={composer.startReply}
                    onVotePoll={votePoll}
                    onReactionChange={thread.applyReaction}
                  />
                </DiffCommentsProvider>
              </GemieConversationOpenerProvider>
            </BubblesProvider>
            {!showsPast ? null : (
              <View style={styles.backToLatest} pointerEvents="box-none">
                <Button appearance="outline" tone="neutral" size="sm" onPress={view.backToLatest}>
                  {t('chat.backToLatest')}
                </Button>
              </View>
            )}
            {!view.searchOpen || threadAddress === undefined ? null : (
              <ThreadSearch thread={threadAddress} onJump={view.jump} onClose={view.closeSearch} />
            )}
            {navigation.panel === 'find' ? (
              <ThreadFindBar find={navigation} partial={view.history?.loadMore !== undefined} />
            ) : null}
            {navigation.panel === 'turns' ? (
              <ThreadTurnList
                turns={navigation.turns}
                onJump={navigation.jumpToTurn}
                onLoadEarlier={view.history?.loadMore}
                onClose={navigation.close}
              />
            ) : null}
            {navigation.panel === null && !view.searchOpen && turnCount >= LONG_THREAD_TURNS ? (
              <ThreadTurnsButton onPress={listTurns} />
            ) : null}
          </AiChatContainer>
        </MessageSelectionContext.Provider>
        {sharedFlights ? null : <AvatarFlightLayer flights={ownFlights} />}
      </GemieConversationFrame>
      {usageLimit === null ? null : renderUsageLimit?.({ error: usageLimit, dismiss: clearError })}
    </GemieFlightsProvider>
  );
  if (!presentContent) return chat;
  return (
    <>
      {separateVoice ? session : null}
      {presentContent(chat)}
    </>
  );
}

/**
 * The chat: top toolbar, thread and composer, with the host's labels in reach of all of it.
 *
 * It is a conversation view over the shared runtime. The conversation open in it is the host's
 * when `conversationId` is given, and its own otherwise.
 */
export function GemieChatContent({
  labels,
  conversationId: controlledId,
  onConversationChange,
  runtime,
  apiUrl,
  app,
  toolRenderers,
  chartCards,
  fileDiffRenderer,
  onFeatureLocked,
  ...props
}: GemieChatContentProps) {
  const [ownId, setOwnId] = useState<string | undefined>(undefined);
  const parent = useGemieRuntime();
  const chatApp = app ?? parent.app;
  if (chatApp !== undefined && !APP_SLUG.test(chatApp)) {
    throw new Error(
      `GemieChatContent: app "${chatApp}" is not an app slug (^[a-z][a-z0-9-]{0,31}$)`,
    );
  }
  if (props.hostTools !== undefined && chatApp === undefined) {
    throw new Error(
      "GemieChatContent: hostTools are an app's, so a chat with hostTools names its app",
    );
  }
  // Who decides which conversation is open: a host that navigates (a route) does; with none, the
  // chat does (the sheet). Either way the host hears of it first, then `onConversationChange`.
  const hostOpens = runtime?.openConversation ?? parent.host.openConversation;
  const hostCloses = runtime?.closeConversation ?? parent.host.closeConversation;
  const hostNavigates = hostOpens !== undefined;
  const host = useMemo<GemieRuntimeHost>(
    () => ({
      ...runtime,
      ...(onFeatureLocked === undefined ? {} : { onFeatureLocked }),
      openConversation: (id) => {
        hostOpens?.(id);
        if (!hostNavigates) setOwnId(id);
        onConversationChange?.(id);
      },
      closeConversation: () => {
        hostCloses?.();
        if (!hostNavigates) setOwnId(undefined);
        onConversationChange?.(undefined);
      },
    }),
    [runtime, onFeatureLocked, hostOpens, hostCloses, hostNavigates, onConversationChange],
  );

  return (
    <GemieChatLabelsProvider labels={labels}>
      <GemieRuntimeProvider apiUrl={apiUrl ?? parent.apiUrl} host={host} app={chatApp}>
        <GemieToolRenderersProvider value={toolRenderers ?? NO_RENDERERS}>
          <GemieFileDiffRendererProvider value={fileDiffRenderer ?? null}>
            {chartCards === undefined ? (
              <GemieConversationView {...props} conversationId={controlledId ?? ownId} />
            ) : (
              <GemieChartCardsProvider value={chartCards}>
                <GemieConversationView {...props} conversationId={controlledId ?? ownId} />
              </GemieChartCardsProvider>
            )}
          </GemieFileDiffRendererProvider>
        </GemieToolRenderersProvider>
      </GemieRuntimeProvider>
    </GemieChatLabelsProvider>
  );
}

const useStyles = createTokenStyles((t) => ({
  welcome: { alignItems: 'center', gap: 32 },
  editingBar: {
    marginHorizontal: 28,
    height: 34,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    borderTopLeftRadius: 16,
    borderTopRightRadius: 16,
    backgroundColor: t.popover,
    paddingHorizontal: 8,
    paddingVertical: 4,
  },
  editingLabel: {
    flexGrow: 1,
    flexShrink: 1,
    flexBasis: '0%',
    fontSize: 12,
    color: t.mutedForeground,
    lineHeight: 16,
  },
  backToLatest: { position: 'absolute', insetInline: 0, top: 64, zIndex: 10, alignItems: 'center' },
}));
