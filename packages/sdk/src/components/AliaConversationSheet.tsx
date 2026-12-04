import { AliaSheetTopToolbar } from './AliaSheetTopToolbar';
import { ALIA_GEMIE_ID } from '../lib/alia-gemie';
import type { BottomSheetProps, BottomSheetRef } from '@oxy.so/bloom/bottom-sheet';
import {
  forwardRef,
  useCallback,
  useEffect,
  useImperativeHandle,
  useMemo,
  useRef,
  useState,
} from 'react';
import { useSharedValue } from 'react-native-reanimated';
import { useAliaVoicePresentation, type AliaSheetVoice } from '../hooks/useAliaVoicePresentation';
import type { GemieTurn } from '../hooks/useChatComposer';
import { useComposerDraftStore } from '../runtime/composer-draft-store';
import { AliaSheetSurface } from './AliaSheetSurface';
import { GemieChatContent, type GemieChatContentProps } from './GemieChatContent';
import type { GemieChatSheetRef } from './GemieChatSheet';
import { GemieRecentConversations, useRecentConversations } from './GemieRecentConversations';

interface Props {
  chat: GemieChatContentProps;
  detached: boolean;
  style?: BottomSheetProps['style'];
  recentConversations: boolean;
  onAliaVoiceChange?: (voice: AliaSheetVoice | null) => void;
  closeThought: () => void;
}
export interface AliaConversationSheetRef extends GemieChatSheetRef {
  showWelcome: () => void;
}
interface Scene {
  key: number;
  conversationId?: string;
  initialTurn?: GemieTurn;
}

function WelcomeTopToolbar({
  onOpen,
  onDismiss,
}: {
  onOpen: (id: string) => void;
  onDismiss: () => void;
}) {
  const conversations = useRecentConversations(ALIA_GEMIE_ID);
  return <AliaSheetTopToolbar recentChats={conversations} onOpen={onOpen} onDismiss={onDismiss} />;
}

/** The conversation owns the room. Only its view and controls live in the dismissible modal. */
export const AliaConversationSheet = forwardRef<AliaConversationSheetRef, Props>(
  function AliaConversationSheet(
    { chat, detached, style, recentConversations, onAliaVoiceChange, closeThought },
    ref,
  ) {
    const { origin, setOrigin, minimized, setMinimized, reportVoice, voice } =
      useAliaVoicePresentation(onAliaVoiceChange);
    const [open, setOpen] = useState(false);
    const [scene, setScene] = useState<Scene | null>(null);
    const sheetRef = useRef<BottomSheetRef>(null);
    const detach = useRef<(() => void) | null>(null);
    const registerDetach = useCallback((reader: (() => void) | null) => {
      detach.current = reader;
    }, []);
    const progress = useSharedValue(0);
    const replace = useCallback((initial?: Omit<Scene, 'key'>) => {
      detach.current?.();
      // Explicit turns run once on mount. Browsing history changes the thread
      // in place, keeping Bloom's modal, focus trap and presentation intact.
      setScene((current) => ({
        key: (current?.key ?? 0) + (initial?.initialTurn ? 1 : 0),
        ...initial,
      }));
    }, []);
    // Voice may create its own conversation from the empty composer. Adopt the
    // server id in place so the live room stays with this embedded surface.
    const follow = useCallback((conversationId?: string) => {
      setScene((current) =>
        current && current.conversationId !== conversationId
          ? { ...current, conversationId }
          : current,
      );
    }, []);
    const runtime = useMemo(
      () => ({
        ...chat.runtime,
        openConversation: follow,
        closeConversation: () => follow(undefined),
      }),
      [chat.runtime, follow],
    );
    const showWelcome = useCallback(() => replace(), [replace]);
    const requestClose = useCallback(() => {
      // While speaking the reader and its transcript stay with this conversation.
      if (!voice) detach.current?.();
      closeThought();
      setOpen(false);
      return true;
    }, [voice, closeThought]);
    const didClose = useCallback(() => {
      setOpen(false);
      setMinimized(true);
      if (!voice) setScene(null);
    }, [voice, setMinimized]);
    useEffect(() => {
      // A remote disconnect / credit limit while minimized also releases the chat.
      if (minimized && !voice) setScene(null);
    }, [minimized, voice]);

    const resumeConversation = useCallback(
      (conversationId: string) => replace({ conversationId }),
      [replace],
    );
    useImperativeHandle(
      ref,
      () => ({
        present(turn, nextOrigin, draft) {
          setOrigin(nextOrigin);
          if (!voice || turn) {
            if (!turn && draft) {
              const drafts = useComposerDraftStore.getState();
              drafts.appendSuggestion(drafts.address(null), draft);
            }
            replace(turn ? { initialTurn: turn } : undefined);
          }
          setMinimized(false);
          setOpen(true);
          sheetRef.current?.present();
        },
        resume(conversationId) {
          setOrigin(undefined);
          resumeConversation(conversationId);
          setMinimized(false);
          setOpen(true);
          sheetRef.current?.present();
        },
        dismiss: requestClose,
        showWelcome,
      }),
      [voice, setOrigin, replace, resumeConversation, setMinimized, requestClose, showWelcome],
    );

    const chrome = useCallback<NonNullable<GemieChatContentProps['chrome']>>(
      (state) => {
        if (!voice && (state.hasMessages || state.conversationId))
          return chat.chrome?.(state) ?? {};
        return {
          topToolbar:
            !voice && chat.renderWelcomeScreen && recentConversations ? (
              <WelcomeTopToolbar onOpen={resumeConversation} onDismiss={requestClose} />
            ) : (
              <AliaSheetTopToolbar inVoice={!!voice} onDismiss={requestClose} />
            ),
        };
      },
      [
        chat.chrome,
        chat.renderWelcomeScreen,
        recentConversations,
        resumeConversation,
        voice,
        requestClose,
      ],
    );
    const presentContent = useCallback<NonNullable<GemieChatContentProps['presentContent']>>(
      (content) => (
        <AliaSheetSurface
          ref={sheetRef}
          open={open}
          accessibilityLabel="Alia"
          sizing="fill"
          maxHeightRatio={0.83}
          detached={detached}
          style={style}
          presentationOrigin={origin}
          scrollable={false}
          manualActivation
          animatedProgress={progress}
          onDismissAttempt={requestClose}
          onDismiss={didClose}
        >
          {content}
        </AliaSheetSurface>
      ),
      [open, detached, style, origin, progress, requestClose, didClose],
    );
    if (!scene) return null;
    return (
      <GemieChatContent
        key={scene.key}
        {...chat}
        runtime={runtime}
        conversationId={scene.conversationId}
        initialTurn={scene.initialTurn}
        chrome={chrome}
        onDetachReady={registerDetach}
        onAliaVoiceActivity={reportVoice}
        onEndVoicePressed={origin ? requestClose : undefined}
        presentContent={presentContent}
        presentedProgress={progress}
        welcomeAccessory={
          recentConversations && !chat.renderWelcomeScreen ? (
            <GemieRecentConversations agentId={ALIA_GEMIE_ID} onOpen={resumeConversation} />
          ) : undefined
        }
      />
    );
  },
);
