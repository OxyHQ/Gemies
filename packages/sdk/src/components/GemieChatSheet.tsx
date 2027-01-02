import { AvatarFlightLayer, useAvatarFlights } from '@oxy.so/bloom/avatar-flight';
import { AgentAvatarProvider } from '@oxy.so/bloom/agent-avatar';
import { BottomSheet, type BottomSheetRef } from '@oxy.so/bloom/bottom-sheet';
import { Button } from '@oxy.so/bloom/button';
import { RiArrowDownSLine } from '@oxy.so/bloom/icons/RiArrowDownSLine';
import {
  type ReactNode,
  forwardRef,
  useCallback,
  useEffect,
  useImperativeHandle,
  useMemo,
  useRef,
  useState,
  useSyncExternalStore,
} from 'react';
import { useTheme } from '@oxy.so/bloom/theme';
import { AppState, useWindowDimensions, View, StyleSheet } from 'react-native';
import { useSharedValue } from 'react-native-reanimated';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { BREAKPOINTS } from '@oxy.so/bloom/styles';
import { GemieChatLabelsProvider, type GemieChatLabels, useLabels } from '../lib/labels';
import type { AskLauncher, AskLauncherOrigin } from './ask-launcher';
import type { AskMode, AskSession, AskSessionControls } from './ask-session';
import type { GemieToolRenderers } from '../lib/tool-renderers';
import type { GemieChartCards } from './charts/chart-cards';
import { useShareHandler } from '../hooks/useShareHandler';
import { type GemieRuntimeHost, GemieRuntimeProvider, useLeadId } from '../runtime/config';
import type { GemieHostTools } from '../runtime/host-tools';
import type { GemieConversationShare } from '../runtime/sharing';
import type { GemieSupport } from '../runtime/support';
import { useThoughtStore } from '../runtime/thought-store';
import type { GemieTurn } from '../hooks/useChatComposer';
import {
  type GemieChatAgentRef,
  GemieChatContent,
  type GemieChatContentProps,
} from './GemieChatContent';
import { GemieChatHeader } from './GemieChatHeader';
import { GemieRecentConversations } from './GemieRecentConversations';
import { SupportLabelsProvider } from './SupportLabels';
import { ThoughtPanel } from './thought/ThoughtPanel';
import type { GemieSuggestion } from '../types';

/**
 * TODO(bloom): drop this once Bloom's sheet is rounder by default. Its detached
 * sheet hardcodes `radius: 24` (`BottomSheetBase.tsx`, not a design token) and
 * the web fork draws a plain `border-radius`, so 24 reads squarer than the
 * native `smooth` curve it is meant to match. Remove `SHEET_RADIUS` and the
 * `borderRadius` in `style` below when that lands.
 */
const SHEET_RADIUS = 40;

/** How much of the screen's height the sheet of a turn's work takes. */
const THOUGHT_SHEET_HEIGHT = 0.7;

/** The sheet floats (detached) from tablet width up; on a phone it is flush with the screen edges. */
const DETACHED_FROM = BREAKPOINTS.md;
const noLauncher = () => false;
const noSubscription = () => () => {};

function inBackground() {
  return typeof document !== 'undefined'
    ? document.visibilityState === 'hidden'
    : AppState.currentState === 'background';
}

export interface GemieChatSheetProps {
  /**
   * Opens the sheet as a support desk: on this one gemie, with nothing but the conversation, for a
   * signed-in person or, with a `credential`, for a visitor with no account and no `OxyProvider`.
   * `agent`, `model`, `voice`, `hostTools` and `onShare` do nothing beside it.
   */
  support?: GemieSupport;
  /** The agent the sheet opens on, any agent the person can reach; omitted, Alia. */
  agent?: GemieChatAgentRef;
  /** App context injected into system prompt */
  clientContext?: string;
  /** The Oxy app this chat is embedded in, by its slug (see `GemieChatContentProps.app`). */
  app?: string;
  /** The UI effects this app performs for the lead (see `GemieChatContentProps.hostTools`). */
  hostTools?: GemieHostTools;
  /** The app's own drawing of catalogue tools' results, keyed `<app>:<tool>`. */
  toolRenderers?: GemieToolRenderers;
  /** The chart cards the conversation draws with (see `GemieChatContentProps.chartCards`). */
  chartCards?: GemieChartCards;
  /** The lead's feature gate refused something: show the app's upsell for `key`. */
  onFeatureLocked?: (key: string) => void;
  /** The power level (`auto`, `instant`, `medium`, `high`, `xhigh`, `pro`, `ultra`) or an exact `publisher/model` every turn is sent with; omitted, the server picks. */
  model?: string;
  /** API URL override */
  apiUrl?: string;
  /** Welcome screen greeting */
  welcomeGreeting?: string;
  /** Welcome screen subtitle */
  welcomeSubtitle?: string;
  /** Welcome screen suggestions */
  welcomeSuggestions?: GemieSuggestion[];
  /** What the host found for the typed text, shown over the composer (see `onSuggestionQuery`). */
  suggestionMatches?: GemieSuggestion[];
  /** The typed text, once typing has settled, for the host to search suggestions with. */
  onSuggestionQuery?: (query: string) => void;
  /** Dark-mode flag — forwarded to the ambient wave overlay (defaults to the sheet's own color scheme). */
  isDarkMode?: boolean;
  /** The chat's voice call: on by default, `false` for text only, an object for the host's callbacks. */
  voice?: GemieChatContentProps['voice'];
  /**
   * Overrides for the chat's own copy (header, composer, plan, research…), and its language:
   * `{ locale }`, a BCP 47 tag. English and Spanish; a support chat (`support`) speaks 15 languages.
   */
  labels?: Partial<GemieChatLabels>;
  /**
   * Draws the header's share button once there is a conversation; omitted, no share button.
   * Pressed, the conversation's read-only link is minted and handed here for the app to show.
   */
  onShare?: (share: GemieConversationShare) => void;
  /** More rows for the header's menu (`DropdownMenuItem`s from `@oxy.so/bloom/dropdown-menu`). */
  headerMenu?: React.ReactNode;
  /** The person's latest conversations with the lead, under the greeting. Default `true`. */
  recentConversations?: boolean;
  /** The main sheet has fully closed, including when dismissed by a gesture or Back. */
  onDismiss?: () => void;
  /** Internal. The Ask provider supplies one account-scoped launcher for Alia. */
  launcher?: AskLauncher;
  /** Internal. Only the main Ask sheet can substitute a scrolling welcome stack. */
  renderWelcomeCards?: AskSession['renderWelcomeCards'];
}

export interface GemieChatSheetRef {
  /**
   * Opens the sheet. Given a `turn`, the conversation opens over it with that message already
   * sent (an "ask Alia about this" button: a profile, a post, a file); without one, the sheet
   * opens on its welcome, with the composer focused.
   */
  present: (turn?: GemieTurn, origin?: AskLauncherOrigin) => void;
  /** Opens the sheet on a stored conversation with its lead, where the person left it. */
  resume: (conversationId: string) => void;
  /** Closes the sheet and what is stacked on it, stopping a turn still being written. */
  dismiss: () => void;
  startVoice?: () => void;
  endVoice?: () => void;
  toggleMute?: () => void;
  minimize?: () => void;
}

export const GemieChatSheet = forwardRef<GemieChatSheetRef, GemieChatSheetProps>(
  function GemieChatSheet({ support, ...props }, ref) {
    const LabelsProvider = support === undefined ? GemieChatLabelsProvider : SupportLabelsProvider;
    const body = (
      <LabelsProvider labels={props.labels}>
        <GemieChatSheetBody
          {...props}
          {...(support
            ? {
                onShare: undefined,
                voice: false,
                launcher: undefined,
                renderWelcomeCards: undefined,
              }
            : {})}
          ref={ref}
        />
      </LabelsProvider>
    );
    if (support === undefined) return body;
    // Around every sheet, so the greeting, the conversation and the work panel share one session.
    return (
      <GemieRuntimeProvider apiUrl={props.apiUrl} support={support}>
        {body}
      </GemieRuntimeProvider>
    );
  },
);

const GemieChatSheetBody = forwardRef<GemieChatSheetRef, Omit<GemieChatSheetProps, 'support'>>(
  (
    {
      agent,
      app,
      clientContext,
      hostTools,
      toolRenderers,
      chartCards,
      onFeatureLocked,
      model,
      apiUrl,
      welcomeGreeting,
      welcomeSubtitle,
      welcomeSuggestions,
      suggestionMatches,
      onSuggestionQuery,
      isDarkMode,
      voice,
      labels,
      onShare,
      headerMenu,
      recentConversations = true,
      onDismiss,
      launcher,
      renderWelcomeCards,
    },
    ref,
  ) => {
    const leadId = useLeadId(agent?.id);
    // Bloom's resolved mode, not the system's scheme.
    const { isDark } = useTheme();
    const { t } = useLabels();
    const phase = useRef<'closed' | 'open' | 'minimized'>('closed');
    const [presentation, setPresentation] = useState(phase.current);
    const mounted = presentation !== 'closed';
    const minimized = presentation === 'minimized';
    // Dismiss callbacks may fire inside the same gesture or after the exit animation.
    const transition = useCallback((next: typeof phase.current) => {
      phase.current = next;
      setPresentation(next);
    }, []);
    const [mode, setMode] = useState<AskMode>(null);
    const [origin, setOrigin] = useState<AskLauncherOrigin>();
    const [startVoice, setStartVoice] = useState(false);
    const onVoiceRequested = useCallback(() => setStartVoice(false), []);
    const mainControls = useRef<AskSessionControls>(null);
    const conversationControls = useRef<AskSessionControls>(null);
    const hasLauncher = useSyncExternalStore(
      launcher?.subscribePresence ?? noSubscription,
      launcher?.visible ?? noLauncher,
      noLauncher,
    );
    // How far each sheet is presented (0 closed, 1 up): its chat takes the composer's focus at 1.
    const mainProgress = useSharedValue(0);
    const conversationProgress = useSharedValue(0);
    const mainRef = useRef<BottomSheetRef>(null);
    const conversationRef = useRef<BottomSheetRef>(null);
    // Closing detaches this sheet's reader; only its explicit Stop cancels the generation.
    const mainDetachRef = useRef<(() => void) | null>(null);
    const conversationDetachRef = useRef<(() => void) | null>(null);

    // The conversation sheet, stacked over the main one while a chat is open: begun by a first
    // turn, or a stored one picked up again. The key makes every opening a fresh chat.
    const [conversation, setConversation] = useState<{
      key: number;
      turn?: GemieTurn;
      conversationId?: string;
    } | null>(null);
    const controls = conversation ? conversationControls : mainControls;
    const endVoice = useCallback(() => {
      setStartVoice(false);
      controls.current?.endVoice();
    }, [controls]);

    const registerMainDetach = useCallback((stop: (() => void) | null) => {
      mainDetachRef.current = stop;
    }, []);
    const registerConversationDetach = useCallback((stop: (() => void) | null) => {
      conversationDetachRef.current = stop;
    }, []);

    const startConversation = useCallback((turn: GemieTurn) => {
      conversationDetachRef.current?.();
      conversationControls.current?.endVoice();
      setConversation((current) => ({ key: (current?.key ?? 0) + 1, turn }));
    }, []);
    const resumeConversation = useCallback((conversationId: string) => {
      conversationDetachRef.current?.();
      conversationControls.current?.endVoice();
      setConversation((current) => ({ key: (current?.key ?? 0) + 1, conversationId }));
    }, []);
    // The chat inside follows its conversation (a first turn creates it, "start over" leaves it).
    const followConversation = useCallback((conversationId: string | undefined) => {
      setConversation((current) => (current ? { ...current, conversationId } : current));
    }, []);
    const finish = useCallback(() => {
      if (phase.current === 'closed') return;
      transition('closed');
      setOrigin(undefined);
      launcher?.publish(null);
      setStartVoice(false);
      setConversation(null);
      setMode(null);
      onDismiss?.();
    }, [launcher, onDismiss, transition]);

    // Back, and the menu's Clear: close the conversation, back to the main screen underneath.
    const closeConversation = useCallback(() => {
      conversationDetachRef.current?.();
      conversationControls.current?.endVoice();
      conversationRef.current?.dismiss();
    }, []);
    const onConversationDismissAttempt = useCallback(() => {
      conversationDetachRef.current?.();
      conversationControls.current?.endVoice();
      return true;
    }, []);

    // What a turn did — its steps, its sources, its reasoning — opens in a sheet over the
    // conversation when the reader asks for it. A turn that begins using tools does not open one by
    // itself: on a phone that would cover the answer being written.
    const thoughtRef = useRef<BottomSheetRef>(null);
    const closeThought = useCallback(() => {
      useThoughtStore.getState().close();
      thoughtRef.current?.dismiss();
    }, []);
    const runtime = useMemo<GemieRuntimeHost>(
      () => ({
        showThought: (opening) => {
          if (opening === 'automatic') return false;
          thoughtRef.current?.present();
          return true;
        },
      }),
      [],
    );

    const handleDismiss = useCallback(() => {
      conversationDetachRef.current?.();
      mainDetachRef.current?.();
      controls.current?.endVoice();
      if (phase.current === 'minimized') {
        finish();
        return;
      }
      conversationRef.current?.dismiss();
      mainRef.current?.dismiss();
      closeThought();
    }, [closeThought, controls, finish]);

    // A hidden window cannot provide a hang-up button. A minimized call also needs at least
    // one visible host control. Both paths dispose the owner, even while a dial is resolving.
    useEffect(() => {
      if (!mounted || (!launcher && voice === false)) return;
      const stop = () => {
        // Also cancel a dial which is still waiting for the conversation to be created.
        endVoice();
        if (phase.current === 'minimized' || mode === 'voice' || startVoice) {
          mainDetachRef.current?.();
          conversationDetachRef.current?.();
          finish();
        }
      };
      if (inBackground() || (minimized && !hasLauncher)) stop();
      if (typeof document !== 'undefined') {
        const visibility = () => {
          if (inBackground()) stop();
        };
        document.addEventListener('visibilitychange', visibility);
        window.addEventListener('pagehide', stop);
        return () => {
          document.removeEventListener('visibilitychange', visibility);
          window.removeEventListener('pagehide', stop);
        };
      }
      const subscription = AppState.addEventListener('change', (state) => {
        if (state === 'background') stop();
      });
      return () => subscription.remove();
    }, [mounted, launcher, voice, minimized, hasLauncher, mode, startVoice, endVoice, finish]);
    useEffect(() => {
      if (minimized && mode === null) finish();
    }, [minimized, mode, finish]);
    useEffect(
      () => () => {
        // An account switch can remove the provider without a dismissal animation.
        conversationDetachRef.current?.();
        mainDetachRef.current?.();
        launcher?.publish(null);
      },
      [launcher],
    );

    const minimize = useCallback(() => {
      const line = controls.current?.read();
      if (!launcher?.visible() || !line || phase.current !== 'open' || inBackground()) return;
      transition('minimized');
      launcher.publish(line);
      // The initial turn was already handed off. Remounting the visible composer must not send it.
      setConversation((current) => (current?.turn ? { ...current, turn: undefined } : current));
      closeThought();
      conversationRef.current?.dismiss();
      mainRef.current?.dismiss();
    }, [controls, launcher, closeThought, transition]);
    const present = useCallback(
      (source?: AskLauncherOrigin) => {
        setOrigin(source);
        transition('open');
        launcher?.publish(null);
        mainRef.current?.present();
        conversationRef.current?.present();
      },
      [launcher, transition],
    );

    useImperativeHandle(
      ref,
      () => ({
        present: (turn, source) => {
          present(source);
          if (turn) startConversation(turn);
        },
        resume: (conversationId) => {
          present();
          resumeConversation(conversationId);
        },
        dismiss: handleDismiss,
        startVoice: () => {
          if (voice === false || inBackground()) {
            if (!mounted) onDismiss?.();
            return;
          }
          present();
          setStartVoice(true);
        },
        minimize,
        endVoice,
        toggleMute: () => controls.current?.toggleMute(),
      }),
      [
        present,
        handleDismiss,
        startConversation,
        resumeConversation,
        voice,
        minimize,
        controls,
        endVoice,
        mounted,
        onDismiss,
      ],
    );

    // Closing the main sheet (a drag, backdrop press, Back or Escape) closes what is stacked on it.
    const onMainDismissAttempt = useCallback(() => {
      mainDetachRef.current?.();
      conversationDetachRef.current?.();
      controls.current?.endVoice();
      conversationRef.current?.dismiss();
      closeThought();
      return true;
    }, [closeThought, controls]);

    const { width, height } = useWindowDimensions();
    const detached = width >= DETACHED_FROM;
    // Flush with the screen edge the sheet runs behind the home indicator: the composer clears it.
    const { bottom } = useSafeAreaInsets();
    const sheetStyle = detached
      ? { maxWidth: 600, alignSelf: 'center' as const, borderRadius: SHEET_RADIUS }
      : undefined;

    // The avatars fly between the two sheets: one controller, one layer.
    const flights = useAvatarFlights();
    // The conversation's bar: back to the main screen, the participants, share and the menu.
    const share = useShareHandler(onShare);
    const minimizeButton = useMemo(
      () =>
        hasLauncher && mode !== null ? (
          <Button
            iconOnly
            leadingIcon={RiArrowDownSLine}
            accessibilityLabel={t(mode === 'voice' ? 'chat.minimizeCall' : 'chat.minimizeReply')}
            onPress={minimize}
          />
        ) : undefined,
      [hasLauncher, mode, t, minimize],
    );
    const conversationChrome = useCallback<NonNullable<GemieChatContentProps['chrome']>>(
      ({ participants, conversationId }) => ({
        header: (
          <View style={styles.header}>
            <GemieChatHeader
              participants={participants}
              hasMessages
              onClear={closeConversation}
              onBack={closeConversation}
              onShare={
                share && conversationId !== undefined ? () => share(conversationId) : undefined
              }
              menu={headerMenu}
              trailing={minimizeButton}
            />
          </View>
        ),
      }),
      [closeConversation, share, headerMenu, minimizeButton],
    );
    const shared = {
      flights,
      layout: 'sheet' as const,
      agent,
      app,
      clientContext,
      hostTools,
      toolRenderers,
      chartCards,
      onFeatureLocked,
      model,
      apiUrl,
      isDarkMode: isDarkMode ?? isDark,
      voice,
      runtime,
      bottomInset: detached ? 0 : bottom,
      labels,
    };

    const session = { minimized, launcher, onModeChange: setMode, startVoice, onVoiceRequested };
    const main = (body: ReactNode) => (
      <BottomSheet
        ref={mainRef}
        {...(origin ? { origin } : {})}
        open={mounted && !minimized}
        detached={detached}
        sizing={renderWelcomeCards ? 'fill' : undefined}
        scrollable={false}
        manualActivation
        animatedProgress={mainProgress}
        onDismissAttempt={onMainDismissAttempt}
        onDismiss={() => {
          if (phase.current === 'open') finish();
          else setOrigin(undefined);
        }}
        style={sheetStyle}
      >
        {body}
      </BottomSheet>
    );
    const stacked = (body: ReactNode) => (
      <BottomSheet
        ref={conversationRef}
        open={!minimized}
        detached={detached}
        scrollable={false}
        manualActivation
        animatedProgress={conversationProgress}
        onDismissAttempt={onConversationDismissAttempt}
        onDismiss={() => {
          if (phase.current === 'open') setConversation(null);
        }}
        style={sheetStyle}
      >
        {body}
      </BottomSheet>
    );

    // The controller owns the room and the stream above each sheet. Bloom still unmounts the
    // entire panel, including the focused input, modal and keyboard, while minimized.
    return (
      <AgentAvatarProvider>
        {mounted ? (
          <GemieChatContent
            {...shared}
            sheetSession={{
              ...session,
              active: !conversation,
              controls: mainControls,
              render: main,
              renderWelcomeCards,
            }}
            isFocused={!minimized && !conversation}
            chrome={
              minimizeButton && !conversation ? () => ({ actions: minimizeButton }) : undefined
            }
            welcomeGreeting={welcomeGreeting}
            welcomeSubtitle={welcomeSubtitle}
            welcomeSuggestions={welcomeSuggestions}
            suggestionMatches={suggestionMatches}
            onSuggestionQuery={onSuggestionQuery}
            welcomeAccessory={
              recentConversations ? (
                <GemieRecentConversations agentId={leadId} onOpen={resumeConversation} />
              ) : undefined
            }
            presentedProgress={mainProgress}
            onDetachReady={registerMainDetach}
            onStart={startConversation}
          />
        ) : (
          main(null)
        )}

        {conversation ? (
          <GemieChatContent
            key={conversation.key}
            {...shared}
            sheetSession={{
              ...session,
              active: true,
              controls: conversationControls,
              render: stacked,
            }}
            isFocused={!minimized}
            initialTurn={conversation.turn}
            conversationId={conversation.conversationId}
            onConversationChange={followConversation}
            presentedProgress={conversationProgress}
            onDetachReady={registerConversationDetach}
            chrome={conversationChrome}
          />
        ) : null}
        <BottomSheet
          ref={thoughtRef}
          detached={detached}
          scrollable={false}
          onDismiss={() => useThoughtStore.getState().close()}
          style={sheetStyle}
        >
          <View style={{ height: height * THOUGHT_SHEET_HEIGHT }}>
            <ThoughtPanel onClose={closeThought} />
          </View>
        </BottomSheet>
        <AvatarFlightLayer flights={flights} />
      </AgentAvatarProvider>
    );
  },
);

GemieChatSheet.displayName = 'GemieChatSheet';

const styles = StyleSheet.create({
  header: { paddingTop: 32 },
});
