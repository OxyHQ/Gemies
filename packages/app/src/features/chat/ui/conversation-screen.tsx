import { useEntitlements } from '@/features/billing/runtime/use-billing';
import {
  type GemieChatChrome,
  type GemieChatState,
  GemieChatContent,
  gemieParticipantsTitle,
  type GemieParticipant,
  type GemieSuggestion,
  GemieVoiceButton,
} from '@gemies/sdk';
import { ALIA_GEMIE_ID, isGemieCall } from '@gemies/sdk/model';
import { type GemieThreadAddress, useConversation } from '@gemies/sdk/runtime';
import { ComposerPanelStatusTab } from '@oxy.so/bloom/composer-panel';
import { useAuth } from '@oxy.so/services/ui/client';
import { useRouter } from 'expo-router';
import { useCallback, useEffect, useMemo, useState } from 'react';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { ShellPageHeader } from '@/shared/ui/page-chrome';
import { useCreditsFallbackNotice } from '@/features/billing/runtime/credits-fallback';
import { CreditsFallbackBanner } from '@/features/billing/ui/credits-fallback-banner';
import { UsageLimitDialog } from '@/features/billing/ui/usage-limit-dialog';
import { useStore } from '@/features/chat/runtime/global-store';
import { useUIStore } from '@/features/chat/runtime/ui-store';
import { useOpenAgentEditor } from '@/features/chat/runtime/use-open-agent-editor';
import { useModelStore } from '@/features/chat/runtime/model-store';
import { useAppVoiceOptions } from '@/features/chat/runtime/use-app-voice-options';
import { useCreditWarnings } from '@/features/chat/runtime/use-credit-warnings';
import {
  type Suggestion,
  useRecordSuggestionUsage,
  useSearchSuggestions,
  useWelcomeSuggestions,
} from '@/features/chat/runtime/use-suggestions';
import { KeyboardFrame } from '@/features/chat/ui/chat-workspace';
import { AliaWelcomeHeader, renderAliaWelcome } from './alia-welcome';
import { useComposerMenu } from '@/features/chat/ui/composer/use-alia-composer';
import { useModeSelection } from '@/features/chat/ui/composer/power-level-options';
import { ConversationActions } from '@/features/chat/ui/conversation-actions';
import { fileDiffRenderer } from '@/features/chat/ui/diff/file-diff-renderer';
import { NotificationsBell } from '@/features/notifications/ui/notifications-bell';
import { useLocalModelOptions } from '@/features/local-models/runtime/use-local-runtimes';
import { useAccountCollections } from '@/features/projects/runtime/collections';
import { useTranslation } from '@/shared/i18n/use-translation';
import { useColorScheme } from '@/shared/platform/useColorScheme';
import { useScreenOnShow } from '@/shared/platform/use-screen-on-show';

interface ConversationScreenProps {
  /** The conversation open, or omitted on the new-chat screen: the first turn creates it. */
  conversationId?: string;
  /** The agent answering, when this thread belongs to one. */
  agentId?: string;
  /** The agent's name, for the breadcrumb when the chat has no title yet. */
  agentName?: string;
  /**
   * The thread this is, when it is one: by the gemie's handle, or by its id when it has none.
   *
   * It is what the history behind the conversation is paged from, and what is re-read when a new
   * stretch is started: the route shows the ACTIVE stretch, and starting one makes a different
   * conversation active. Absent on `/c/:id`, which is a single conversation with no thread behind
   * it, and on the new-chat screen.
   */
  thread?: GemieThreadAddress;
  /**
   * The route is still resolving which conversation this is (an agent's thread is looked up by its
   * handle). The frame, the header and the composer are drawn at once and the thread shows its
   * skeleton, rather than a page that waits.
   */
  loading?: boolean;
  /** The conversation's members when it is a group (two or more); the route reads them. */
  group?: readonly GemieParticipant[];
}

/** The SDK keys a suggestion by `id` and calls a fill-in-the-blanks one a `template`. */
const asSuggestions = (
  suggestions: readonly Suggestion[] | undefined,
): GemieSuggestion[] | undefined =>
  suggestions?.map((suggestion) => ({
    id: suggestion.suggestionId,
    text: suggestion.text,
    template: suggestion.isTemplate,
  }));

/**
 * One open conversation — the whole of it, wherever it was reached from.
 *
 * There are three doors: `/` (the new-chat screen: no conversation yet), `/c/:id`, a chat in the
 * sidebar, and `/a/:username`, the permanent thread with one agent. They are the SAME screen
 * behind different doors, so it lives here rather than in any route: a chat that gains voice or
 * loses a dialog has to gain or lose it in all of them.
 *
 * The conversation is the SDK's (`GemieChatContent`, the same one the bottom sheet mounts). What
 * is here is the app around it: which power level and which of the person's own devices, the add
 * menu with its skills and connected apps, the plan and credits behind a call, the breadcrumb and
 * its actions, the project the chat is filed under, and the dialogs and toasts that belong to the
 * account rather than to the conversation.
 */
export const ConversationScreen = ({
  conversationId,
  agentId,
  agentName,
  thread,
  loading = false,
  group,
}: ConversationScreenProps) => {
  const { t } = useTranslation();
  const { isAuthenticated, signIn } = useAuth();
  const router = useRouter();
  const { isDarkColorScheme } = useColorScheme();
  const insets = useSafeAreaInsets();
  const isFocused = useScreenOnShow();
  const { value: conversationDetails } = useConversation(conversationId);

  // The sidebar highlights the open conversation, and none on the new-chat screen.
  useEffect(() => {
    useStore
      .getState()
      .setChatId(conversationId === undefined ? null : { id: conversationId, from: 'url' });
    // Its canvas is its own: what was written in another conversation is not in this one's panel.
    useUIStore.getState().showConversation(conversationId ?? null);
  }, [conversationId]);
  // A fresh chat starts saved: ghost mode is a choice made for the conversation about to begin.
  useEffect(() => {
    useStore.getState().setGhostMode(false);
  }, []);
  const ephemeral = useStore((s) => s.ghostMode);

  useCreditWarnings(true);

  // ── The power level ──
  // A conversation keeps its own level once one is chosen here, and follows the person's standing
  // choice until then. The new-chat screen has no conversation to keep it in: its choice IS the
  // standing one. The stored choice is resolved against the connected devices, since sending a
  // device that is not connected would be a 400 — on the FIRST turn too.
  const globalLevel = useModelStore((s) => s.selectedLevel);
  const setGlobalLevel = useModelStore((s) => s.setSelectedLevel);
  const [conversationLevel, setConversationLevel] = useState<string | null>(null);
  const { data: entitlements } = useEntitlements();
  const { send: model } = useModeSelection(
    conversationId === undefined ? globalLevel : (conversationLevel ?? globalLevel),
  );
  const { options: deviceModels } = useLocalModelOptions();

  const addMenu = useComposerMenu({
    target: conversationId ?? null,
    offerGhost: true,
  });

  // ── Suggestions over the composer ──
  const [suggestionQuery, setSuggestionQuery] = useState('');
  const [readingWelcome, setReadingWelcome] = useState(false);
  const renderWelcome = useCallback(
    (insertDraft: (text: string) => void) => renderAliaWelcome(insertDraft, setReadingWelcome),
    [],
  );
  const showAliaWelcome = group === undefined && !isGemieCall(agentId);
  const { data: welcome } = useWelcomeSuggestions(agentId, !showAliaWelcome);
  const { data: matches } = useSearchSuggestions(showAliaWelcome ? '' : suggestionQuery);
  const welcomeSuggestions = useMemo(() => asSuggestions(welcome), [welcome]);
  const suggestionMatches = useMemo(() => asSuggestions(matches), [matches]);
  const { mutate: recordSuggestionUsage } = useRecordSuggestionUsage();
  const handleSuggestionPicked = useCallback(
    (suggestion: GemieSuggestion) => recordSuggestionUsage(suggestion.id),
    [recordSuggestionUsage],
  );

  const voice = useAppVoiceOptions();
  const handleSignIn = useCallback(() => {
    signIn().catch(() => {});
  }, [signIn]);

  // ── The breadcrumb: where the sidebar's tree files the chat, and its actions ──
  const { projects, folders } = useAccountCollections();
  // Where the sidebar files this chat: its project or folder, or nowhere.
  const filedIn = conversationId
    ? (projects.find((p) => p.conversationIds.includes(conversationId))?.name ??
      folders.find((f) => f.conversationIds.includes(conversationId))?.name)
    : undefined;
  // The breadcrumb names a chat that is filed nowhere "Chats", as the sidebar's own list does.
  const projectName = conversationId ? (filedIn ?? t('sidebar.chats')) : undefined;
  const savedTitle = conversationDetails?.title?.trim();
  const title = savedTitle || agentName;
  const groupTitle = group === undefined ? undefined : savedTitle || undefined;
  // Pressing the participants opens the lead's editor: an agent's, or Alia's on her gemie's id (her
  // identity locked, her accounts the person's own: ADR 0035). A group has no one lead to open.
  const openAgentEditor = useOpenAgentEditor();
  const openAgent = useMemo(
    () => (group !== undefined ? undefined : () => openAgentEditor(agentId ?? ALIA_GEMIE_ID)),
    [agentId, group, openAgentEditor],
  );
  const goBack = useCallback(() => {
    if (router.canGoBack()) router.back();
    else router.replace('/(app)');
  }, [router]);
  const openNotifications = useCallback(() => router.push('/(app)/notifications'), [router]);
  const chrome = useCallback(
    (chat: GemieChatState): GemieChatChrome => {
      const showHeader =
        chat.hasMessages ||
        conversationId !== undefined ||
        loading ||
        (agentId !== undefined && chat.startVoice !== undefined);
      const participants =
        group?.length === 0 || (loading && agentId === undefined) ? undefined : chat.participants;
      const headerTitle =
        group === undefined
          ? !participants || participants.leadPending
            ? agentName
            : undefined
          : (groupTitle ?? (group.length === 0 ? t('sidebar.create.group') : undefined));
      // The menu is there from the first screen: starting a group, editing an agent and the panel
      // need no stored conversation; what needs one (search, share, export, clear, delete) is
      // left out of it until there is one.
      const actions = (compact = false) => (
        <ConversationActions
          chat={chat}
          agentName={agentName}
          agentId={agentId}
          thread={thread}
          contextAvailable={isAuthenticated}
          compact={compact}
          onOpenNotifications={compact && isAuthenticated ? openNotifications : undefined}
          // Only an ordinary chat is shared: an agent's thread is a view over several
          // conversations, and a temporary chat is never stored.
          shareable={!ephemeral && agentId === undefined && group === undefined}
        />
      );
      return {
        // An open conversation shows Bloom's header immediately, even while its messages load.
        // A direct Gemie's call belongs here from the greeting. Alia keeps her voice control in the composer.
        header: showHeader ? (
          <ShellPageHeader
            {...gemieParticipantsTitle(participants, { title: headerTitle, onPress: openAgent })}
            navigationButton="back"
            onBack={goBack}
            testID="conversation-page-header"
            actions={({ compact }) => (
              <>
                {compact ? null : <NotificationsBell />}
                {actions(compact)}
                {chat.startVoice ? (
                  <GemieVoiceButton
                    agentId={agentId}
                    disabled={chat.voiceBusy}
                    onPress={chat.startVoice}
                    testID="conversation-start-voice"
                  />
                ) : null}
              </>
            )}
          />
        ) : showAliaWelcome && (agentName === undefined || agentId === ALIA_GEMIE_ID) ? (
          <AliaWelcomeHeader reading={readingWelcome} actions={actions(true)} />
        ) : undefined,
        voiceInHeader: showHeader && chat.startVoice !== undefined,
        title: title || t('chat.newChat'),
        project: projectName,
        // The container's own row (the empty chat) carries the bell beside the actions.
        actions: (
          <>
            <NotificationsBell />
            {actions()}
          </>
        ),
      };
    },
    [
      title,
      t,
      isAuthenticated,
      projectName,
      conversationId,
      loading,
      agentName,
      agentId,
      group,
      groupTitle,
      thread,
      ephemeral,
      openAgent,
      goBack,
      openNotifications,
      showAliaWelcome,
      readingWelcome,
    ],
  );

  const creditsFallback = useCreditsFallbackNotice();
  const agent = useMemo(() => (agentId === undefined ? undefined : { id: agentId }), [agentId]);

  return (
    <KeyboardFrame>
      <GemieChatContent
        conversationId={conversationId}
        agent={agent}
        // An agent's thread is drawn as chat bubbles; Alia's own chat keeps its plain replies.
        bubbles={isGemieCall(agentId)}
        // The files an agent changed: highlighted and splittable on the web, plain lines on native.
        fileDiffRenderer={fileDiffRenderer}
        loading={loading}
        group={group}
        {...(thread === undefined
          ? {}
          : 'handle' in thread
            ? { threadHandle: thread.handle }
            : { gemieThread: { gemieId: thread.gemieId, threadId: null } })}
        ephemeral={ephemeral}
        model={model}
        canSelectPowerLevel={entitlements?.features['power-selector'] === true}
        onModelChange={conversationId === undefined ? setGlobalLevel : setConversationLevel}
        deviceModels={deviceModels}
        addMenu={addMenu}
        // The composer's status tab names the project a chat is filed in. A chat filed nowhere has
        // none to name: "Chats" is the breadcrumb's word for that, not a project, and a tab saying
        // it over every composer is noise.
        composerStatus={
          creditsFallback ? (
            <CreditsFallbackBanner />
          ) : filedIn ? (
            <ComposerPanelStatusTab project={filedIn} />
          ) : undefined
        }
        welcomeSuggestions={showAliaWelcome ? undefined : welcomeSuggestions}
        renderWelcomeScreen={showAliaWelcome ? renderWelcome : undefined}
        suggestionMatches={showAliaWelcome ? undefined : suggestionMatches}
        onSuggestionQuery={showAliaWelcome ? undefined : setSuggestionQuery}
        onSuggestionPicked={handleSuggestionPicked}
        chrome={chrome}
        isDarkMode={isDarkColorScheme}
        isFocused={isFocused}
        bottomInset={insets.bottom}
        voice={voice}
        onSignInRequired={isAuthenticated ? undefined : handleSignIn}
        renderUsageLimit={({ error, dismiss }) => (
          <UsageLimitDialog error={error} onDismiss={dismiss} />
        )}
      />
    </KeyboardFrame>
  );
};
