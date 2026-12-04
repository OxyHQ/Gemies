/**
 * The host side of a voice call, shared by every surface that offers one.
 *
 * It owns whether a call is open, the state it reports back (for the ambient
 * wave, the sound effects and the transcript), the gate before one opens (plan,
 * credits, sign-in: the host answers, the SDK tells the person), and the end of
 * a call that is no longer the screen's — another screen on show, another
 * conversation, another account. `sessionProps` is everything `VoiceSession`
 * needs; the sheet, `GemieChatScreen` and the Alia app all spread it.
 *
 * The ringback cue is independent of the live microphone and its audio engine.
 */

import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { toast } from '@oxy.so/bloom/toast';
import { canonicalGemieId, isGemieCall } from '../lib/alia-gemie';
import { startGemieRingback } from '../lib/gemie-ringback';
import { useLabels, type VoiceBlockReason } from '../lib/labels';
import { isRequestFor, useVoiceCallRequests } from '../lib/voice-call-request';
import type { VoiceNotice, VoiceSessionProps, VoiceSessionState } from '../types';

export interface UseVoiceLauncherOptions {
  /** Gemies API base URL. */
  apiUrl?: string;
  /** The conversation open on this screen, which is where the call lives. */
  conversationId?: string;
  /**
   * Called after the gate, when no conversation is open: creates (and shows) the one the call
   * will live in and returns its id, or `undefined` when it could not be made (the call then
   * does not open). Every call has a conversation, so its transcript has a home. The call opens
   * on the screen that shows that conversation: this one, or the one the host navigates to.
   * A resolver that navigates should call beforeOpen(id) first and honour a cancelled attempt.
   */
  resolveConversation?: (beforeOpen: (id: string) => boolean) => Promise<string | undefined>;
  /** Whose call it would be. A live call ends when the account, or the open conversation, changes. */
  accountId?: string | null;
  /** The agent the call talks to; omitted, Alia. */
  agentId?: string;
  /** Native telephony owns the route: wait for its audio session before playing the ringback. */
  deferRingbackUntilAudioActive?: boolean;
  /** Language spoken (BCP-47); omitted, the platform's. */
  locale?: string;
  /** Which of the product's two voices answers. */
  voice?: 'male' | 'female';
  /** Alia stored messages of the call in the conversation: refresh the thread. */
  onMessagesSaved?: VoiceSessionProps['onMessagesSaved'];
  /**
   * The gate before a call opens: why it may not (no account, no plan, no credits), or `null`.
   * The person is told (`labels.voiceBlocked`); `onVoiceBlocked` adds what only the host can do.
   */
  canStartVoice?: () => VoiceBlockReason | null;
  /** The call was not opened for `reason`: sign the person in, open the plans… */
  onVoiceBlocked?: (reason: VoiceBlockReason) => void;
  /** Where the call's notices go; omitted, Bloom's toast. */
  onNotice?: (notice: VoiceNotice) => void;
  /** A call is over, however it ended: refresh credits, the thread… */
  onCallEnded?: () => void;
  /** Whether the screen holding the call is the one on show. A live call ends when it is not. */
  isFocused?: boolean;
}

export interface VoiceLauncher {
  /** A call is open (or being opened). */
  isActive: boolean;
  /** The dialling screen is visible while the new conversation is being created. */
  isPreparing: boolean;
  /** What the call reports back; `null` until it is under way. */
  state: VoiceSessionState | null;
  /** Open a call, after the gate. Does nothing while one is open or the screen is not on show. */
  start: () => Promise<void>;
  /** End the call. */
  end: () => void;
  /** Spread onto `VoiceSession` (or `GemieVoiceCall`). */
  sessionProps: VoiceSessionProps;
}

/** Bloom's toast, by kind: the default home of a call's notices. */
export function toastNotice({ kind, text }: VoiceNotice): void {
  if (kind === 'error') toast.error(text);
  else if (kind === 'warning') toast.warning(text);
  else toast.info(text);
}

export function useVoiceLauncher(options: UseVoiceLauncherOptions = {}): VoiceLauncher {
  const labels = useLabels();
  const {
    apiUrl,
    conversationId,
    resolveConversation,
    accountId = null,
    agentId,
    deferRingbackUntilAudioActive = false,
    locale,
    voice,
    onMessagesSaved,
    canStartVoice,
    onVoiceBlocked,
    onNotice,
    onCallEnded,
    isFocused = true,
  } = options;
  const [isActive, setIsActive] = useState(false);
  const [isPreparing, setIsPreparing] = useState(false);
  const [state, setState] = useState<VoiceSessionState | null>(null);
  const latest = useRef({
    canStartVoice,
    onVoiceBlocked,
    onNotice,
    onCallEnded,
    resolveConversation,
    labels,
  });
  latest.current = {
    canStartVoice,
    onVoiceBlocked,
    onNotice,
    onCallEnded,
    resolveConversation,
    labels,
  };

  const notify = useCallback((notice: VoiceNotice) => {
    (latest.current.onNotice ?? toastNotice)(notice);
  }, []);

  const actorId = canonicalGemieId(agentId ?? null);
  const openedIn = useRef<{
    conversationId: string;
    accountId: string | null;
    actorId: string;
  } | null>(null);
  const creating = useRef<AbortController | null>(null);
  const ringback = useRef<(() => void) | null>(null);
  const awaitingRingback = useRef(false);
  const playRingback = useCallback(() => {
    if (!awaitingRingback.current) return;
    awaitingRingback.current = false;
    ringback.current = startGemieRingback();
  }, []);
  const stopRingback = useCallback(() => {
    awaitingRingback.current = false;
    ringback.current?.();
    ringback.current = null;
  }, []);
  useEffect(
    () => () => {
      stopRingback();
      openedIn.current = null;
    },
    [stopRingback],
  );

  const open = useCallback(() => {
    if (openedIn.current !== null || conversationId === undefined) return;
    openedIn.current = { conversationId, accountId, actorId };
    awaitingRingback.current = isGemieCall(agentId);
    if (!deferRingbackUntilAudioActive) playRingback();
    setIsActive(true);
  }, [conversationId, accountId, agentId, actorId, deferRingbackUntilAudioActive, playRingback]);

  const end = useCallback(() => {
    const wasOpen = openedIn.current !== null;
    creating.current?.abort();
    creating.current = null;
    setIsPreparing(false);
    stopRingback();
    openedIn.current = null;
    setIsActive(false);
    setState(null);
    if (wasOpen) latest.current.onCallEnded?.();
  }, [stopRingback]);

  const start = useCallback(async () => {
    if (isActive || creating.current || !isFocused) return;
    const reason = latest.current.canStartVoice?.() ?? null;
    if (reason !== null) {
      notify({
        kind: reason === 'credits-exhausted' ? 'error' : 'info',
        text: latest.current.labels.voiceBlocked(reason),
      });
      latest.current.onVoiceBlocked?.(reason);
      return;
    }
    // An existing conversation can dial in the press itself, while browsers allow audio playback.
    if (conversationId !== undefined) {
      open();
      return;
    }
    const attempt = new AbortController();
    creating.current = attempt;
    setIsPreparing(isGemieCall(agentId));
    let handedOff = false;
    const beforeOpen = (id: string) => {
      if (attempt.signal.aborted) return false;
      if (!handedOff) {
        handedOff = true;
        useVoiceCallRequests.getState().ask(id, accountId, actorId);
      }
      return true;
    };
    try {
      const home = await latest.current.resolveConversation?.(beforeOpen);
      if (home !== undefined && !handedOff) beforeOpen(home);
    } finally {
      if (creating.current === attempt) {
        creating.current = null;
        setIsPreparing(false);
      }
    }
  }, [isActive, isFocused, conversationId, accountId, agentId, actorId, notify, open]);

  // A request already handed to the destination survives the screen change. A pending one
  // belongs to the original account and screen, including while the server creates its thread.
  useEffect(() => {
    setIsPreparing(false);
    return () => {
      creating.current?.abort();
      creating.current = null;
    };
  }, [accountId, actorId, conversationId, isFocused]);

  const request = useVoiceCallRequests((store) => store.request);
  useEffect(() => {
    if (isActive || !isFocused || !isRequestFor(request, conversationId, accountId, actorId))
      return;
    useVoiceCallRequests.getState().clear();
    open();
  }, [request, isActive, isFocused, conversationId, accountId, actorId, open]);

  // A call belongs to one account and one conversation, on the screen that shows it: it ends when
  // the screen goes out of focus, the account changes, or the screen moves to another conversation.
  useEffect(() => {
    const call = openedIn.current;
    if (
      call &&
      (!isFocused ||
        call.accountId !== accountId ||
        call.conversationId !== conversationId ||
        call.actorId !== actorId)
    )
      end();
  }, [isFocused, accountId, conversationId, actorId, end]);

  const sessionProps = useMemo<VoiceSessionProps>(
    () => ({
      ...(isPreparing && !isActive ? { waitingForConversation: true } : {}),
      ...(apiUrl === undefined ? {} : { apiUrl }),
      ...(conversationId === undefined ? {} : { conversationId }),
      ...(agentId === undefined ? {} : { agentId }),
      ...(locale === undefined ? {} : { locale }),
      ...(voice === undefined ? {} : { voice }),
      ...(onMessagesSaved === undefined ? {} : { onMessagesSaved }),
      onAudioActivated: playRingback,
      onAnswered: stopRingback,
      onNotice: notify,
      onStateChange: setState,
      onEnd: end,
    }),
    [
      apiUrl,
      isActive,
      isPreparing,
      conversationId,
      agentId,
      locale,
      voice,
      onMessagesSaved,
      notify,
      end,
      playRingback,
      stopRingback,
    ],
  );

  return { isActive, isPreparing, state, start, end, sessionProps };
}
