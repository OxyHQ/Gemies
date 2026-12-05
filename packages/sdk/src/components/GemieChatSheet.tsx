import { AvatarFlightLayer, useAvatarFlights } from '@oxy.so/bloom/avatar-flight';
import { AgentAvatarProvider } from '@oxy.so/bloom/agent-avatar';
import { BottomSheet, type BottomSheetRef } from '@oxy.so/bloom/bottom-sheet';
import {
  forwardRef,
  useCallback,
  useEffect,
  useImperativeHandle,
  useMemo,
  useRef,
  useState,
} from 'react';
import { AliaConversationSheet, type AliaConversationSheetRef } from './AliaConversationSheet';
import type { AliaSheetVoice } from '../hooks/useAliaVoicePresentation';
import { isGemieCall } from '../lib/alia-gemie';
import type { GemieSheetOrigin } from './AliaSheetSurface';
import { useTheme } from '@oxy.so/bloom/theme';
import { useWindowDimensions, View, StyleSheet } from 'react-native';
import { useSharedValue } from 'react-native-reanimated';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { BREAKPOINTS } from '@oxy.so/bloom/styles';
import { GemieChatLabelsProvider, type GemieChatLabels } from '../lib/labels';
import type { GemieToolRenderers } from '../lib/tool-renderers';
import type { GemieChartCards } from './charts/chart-cards';
import { useShareHandler } from '../hooks/useShareHandler';
import type { GemieRuntimeHost } from '../runtime/config';
import type { GemieHostTools } from '../runtime/host-tools';
import type { GemieConversationShare } from '../runtime/sharing';
import { useThoughtStore } from '../runtime/thought-store';
import type { GemieTurn } from '../hooks/useChatComposer';
import {
  type GemieChatAgentRef,
  GemieChatContent,
  type GemieChatContentProps,
} from './GemieChatContent';
import { GemieChatTopToolbar } from './GemieChatTopToolbar';
import { GemieRecentConversations } from './GemieRecentConversations';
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

export interface GemieChatSheetProps {
  /** The current Alia session, including while its sheet is minimized. */
  onAliaVoiceChange?: (voice: AliaSheetVoice | null) => void;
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
  /** Alia's full-height welcome feed. Its cards can insert a draft into this sheet's composer. */
  renderWelcomeScreen?: GemieChatContentProps['renderWelcomeScreen'];
  /** What the host found for the typed text, shown over the composer (see `onSuggestionQuery`). */
  suggestionMatches?: GemieSuggestion[];
  /** The typed text, once typing has settled, for the host to search suggestions with. */
  onSuggestionQuery?: (query: string) => void;
  /** Dark-mode flag — forwarded to the ambient wave overlay (defaults to the sheet's own color scheme). */
  isDarkMode?: boolean;
  /** The chat's voice call: on by default, `false` for text only, an object for the host's callbacks. */
  voice?: GemieChatContentProps['voice'];
  /** Overrides for the chat's own copy (top toolbar, composer, plan, research…); omitted, English. */
  labels?: Partial<GemieChatLabels>;
  /**
   * Draws the top toolbar's share button once there is a conversation; omitted, no share button.
   * Pressed, the conversation's read-only link is minted and handed here for the app to show.
   */
  onShare?: (share: GemieConversationShare) => void;
  /** More rows for the top toolbar's menu (`DropdownMenuItem`s from `@oxy.so/bloom/dropdown-menu`). */
  topToolbarMenu?: React.ReactNode;
  /** The person's latest conversations with the lead, under the greeting. Default `true`. */
  recentConversations?: boolean;
}

export type { GemieSheetOrigin } from './AliaSheetSurface';

export interface GemieChatSheetRef {
  /**
   * Opens the sheet. Given a `turn`, the conversation opens over it with that message already
   * sent (an "ask Alia about this" button: a profile, a post, a file); without one, the sheet
   * opens on its welcome, with the composer focused. An Alia opening without a turn can prepare
   * an editable draft in that composer.
   */
  present: (turn?: GemieTurn, origin?: GemieSheetOrigin, draft?: string) => void;
  /** Opens the sheet on a stored conversation with its lead, where the person left it. */
  resume: (conversationId: string) => void;
  /** Closes the sheet and what is stacked on it, stopping a turn still being written. */
  dismiss: () => void;
}

export const GemieChatSheet = forwardRef<GemieChatSheetRef, GemieChatSheetProps>(
  function GemieChatSheet(props, ref) {
    return (
      <GemieChatLabelsProvider labels={props.labels}>
        <GemieChatSheetBody {...props} ref={ref} />
      </GemieChatLabelsProvider>
    );
  },
);

const GemieChatSheetBody = forwardRef<GemieChatSheetRef, GemieChatSheetProps>(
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
      renderWelcomeScreen,
      suggestionMatches,
      onSuggestionQuery,
      isDarkMode,
      voice,
      labels,
      onShare,
      topToolbarMenu,
      recentConversations = true,
      onAliaVoiceChange,
    },
    ref,
  ) => {
    // Bloom's resolved mode, not the system's scheme.
    const { isDark } = useTheme();
    const alia = !isGemieCall(agent?.id);
    const aliaRef = useRef<AliaConversationSheetRef>(null);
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

    const registerMainDetach = useCallback((stop: (() => void) | null) => {
      mainDetachRef.current = stop;
    }, []);
    const registerConversationDetach = useCallback((stop: (() => void) | null) => {
      conversationDetachRef.current = stop;
    }, []);

    const startConversation = useCallback((turn: GemieTurn) => {
      setConversation((current) => ({ key: (current?.key ?? 0) + 1, turn }));
    }, []);
    const resumeConversation = useCallback((conversationId: string) => {
      setConversation((current) => ({ key: (current?.key ?? 0) + 1, conversationId }));
    }, []);
    // The chat inside follows its conversation (a first turn creates it, "start over" leaves it).
    const followConversation = useCallback((conversationId: string | undefined) => {
      setConversation((current) => (current ? { ...current, conversationId } : current));
    }, []);
    useEffect(() => {
      if (conversation) conversationRef.current?.present();
    }, [conversation]);

    // Back, and the menu's Clear: close the conversation, back to the main screen underneath.
    const closeConversation = useCallback(() => {
      if (aliaRef.current) {
        aliaRef.current.showWelcome();
        return;
      }
      conversationDetachRef.current?.();
      conversationRef.current?.dismiss();
    }, []);
    const onConversationDismissAttempt = useCallback(() => {
      conversationDetachRef.current?.();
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
      conversationRef.current?.dismiss();
      mainRef.current?.dismiss();
      closeThought();
    }, [closeThought]);

    useImperativeHandle(
      ref,
      () => ({
        present: (turn, nextOrigin, draft) => {
          if (aliaRef.current) return aliaRef.current.present(turn, nextOrigin, draft);
          mainRef.current?.present();
          if (turn) startConversation(turn);
        },
        resume: (conversationId) => {
          if (aliaRef.current) return aliaRef.current.resume(conversationId);
          mainRef.current?.present();
          resumeConversation(conversationId);
        },
        dismiss: () => (aliaRef.current ? aliaRef.current.dismiss() : handleDismiss()),
      }),
      [handleDismiss, startConversation, resumeConversation],
    );

    // Closing the main sheet (a drag, backdrop press, Back or Escape) closes what is stacked on it.
    const onMainDismissAttempt = useCallback(() => {
      mainDetachRef.current?.();
      conversationDetachRef.current?.();
      conversationRef.current?.dismiss();
      closeThought();
      return true;
    }, [closeThought]);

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
    const conversationChrome = useCallback<NonNullable<GemieChatContentProps['chrome']>>(
      ({ participants, conversationId, startVoice, voiceBusy }) => ({
        voiceInTopToolbar: startVoice !== undefined,
        topToolbar: (
          <View style={styles.topToolbar}>
            <GemieChatTopToolbar
              participants={participants}
              hasMessages
              onClear={closeConversation}
              onBack={closeConversation}
              startVoice={startVoice}
              voiceBusy={voiceBusy}
              onShare={
                share && conversationId !== undefined ? () => share(conversationId) : undefined
              }
              menu={topToolbarMenu}
            />
          </View>
        ),
      }),
      [closeConversation, share, topToolbarMenu],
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

    // The provider wraps the sheets AND the flight layer: both draw avatars, and Bloom's avatars
    // share one capability map only under the same provider.
    return (
      <AgentAvatarProvider>
        {alia ? (
          <AliaConversationSheet
            ref={aliaRef}
            detached={detached}
            style={sheetStyle}
            closeThought={closeThought}
            onAliaVoiceChange={onAliaVoiceChange}
            recentConversations={recentConversations}
            chat={{
              ...shared,
              chrome: conversationChrome,
              welcomeGreeting,
              welcomeSubtitle,
              welcomeSuggestions,
              renderWelcomeScreen,
              suggestionMatches,
              onSuggestionQuery,
            }}
          />
        ) : (
          <>
            <BottomSheet
              ref={mainRef}
              detached={detached}
              scrollable={false}
              manualActivation
              animatedProgress={mainProgress}
              onDismissAttempt={onMainDismissAttempt}
              onDismiss={() => setConversation(null)}
              style={sheetStyle}
            >
              {/* The main screen: the greeting, the suggestions and the composer. A first turn opens
              the conversation in its own sheet over this one, so this chat stays empty. */}
              <GemieChatContent
                {...shared}
                welcomeGreeting={welcomeGreeting}
                welcomeSubtitle={welcomeSubtitle}
                welcomeSuggestions={welcomeSuggestions}
                suggestionMatches={suggestionMatches}
                onSuggestionQuery={onSuggestionQuery}
                welcomeAccessory={
                  recentConversations ? (
                    <GemieRecentConversations agentId={agent?.id} onOpen={resumeConversation} />
                  ) : undefined
                }
                presentedProgress={mainProgress}
                onDetachReady={registerMainDetach}
                onStart={startConversation}
              />
            </BottomSheet>

            {conversation ? (
              <BottomSheet
                key={conversation.key}
                ref={conversationRef}
                detached={detached}
                scrollable={false}
                manualActivation
                animatedProgress={conversationProgress}
                onDismissAttempt={onConversationDismissAttempt}
                onDismiss={() => setConversation(null)}
                style={sheetStyle}
              >
                <GemieChatContent
                  {...shared}
                  initialTurn={conversation.turn}
                  conversationId={conversation.conversationId}
                  onConversationChange={followConversation}
                  presentedProgress={conversationProgress}
                  onDetachReady={registerConversationDetach}
                  chrome={conversationChrome}
                />
              </BottomSheet>
            ) : null}
          </>
        )}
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
  topToolbar: { paddingTop: 32 },
});
