import { useOxy } from '@oxy.so/services/ui/client';
import { useCallback, useEffect, useMemo, useRef } from 'react';
import type { GemieAvatarState } from '../components/GemieAvatar';
import { callThread } from '../lib/call-thread';
import { turnActivityState } from '../lib/turn-state';
import { useGemieRuntime } from '../runtime/config';
import { useRefreshConversation } from '../runtime/conversations';
import type { GemieSystemCallAdapter } from '../types';
import type { Message } from '../runtime/types';
import { type SoundSources, useVoiceSoundEffects } from './useSoundEffects';
import { type UseVoiceLauncherOptions, useVoiceLauncher } from './useVoiceLauncher';

/** What a host tells the chat about its voice call (see {@link UseVoiceLauncherOptions}). */
export type GemieVoiceOptions = Omit<
  UseVoiceLauncherOptions,
  | 'apiUrl'
  | 'conversationId'
  | 'agentId'
  | 'accountId'
  | 'resolveConversation'
  | 'isFocused'
  | 'deferRingbackUntilAudioActive'
> & {
  /** The cues played as the call thinks, uses tools, connects and ends. Omitted, the call is silent. */
  sounds?: SoundSources;
  /** Native telephony for outgoing Gemie calls on supported devices. */
  systemCalls?: GemieSystemCallAdapter;
};

export interface UseChatVoiceOptions {
  /** The host's say: on by default, `false` for a text-only chat, an object for its callbacks. */
  options: false | GemieVoiceOptions | undefined;
  conversationId: string | undefined;
  agentId: string | undefined;
  /** A Gemie call requires its resolved participant before it can open. */
  leadPending: boolean;
  /** Whether the screen holding the chat is the one on show. A live call ends when it is not. */
  isFocused: boolean;
  /** Makes the conversation a call lives in when none is open (after the gate). */
  ensureConversation: NonNullable<UseVoiceLauncherOptions['resolveConversation']>;
  messages: Message[];
  setMessages: (messages: Message[]) => void;
  /** The conversation's stored messages: a call message shows as stored once it is. */
  storedMessages: readonly Message[] | undefined;
  /** A text turn is in flight. */
  isLoading: boolean;
}

/**
 * The chat's voice call.
 *
 * The launcher owns whether a call is open, the gate before one opens and what it reports back
 * (for the ambient wave, the cues and the transcript); the call itself loads on the first one.
 * The transcript is merged into the thread: the text messages the chat held when the call
 * started, then the call's, so the conversation reads as one. And what Alia is doing — the
 * top toolbar's mark — follows the call while one is open and the text turn otherwise.
 */
export function useChatVoice({
  options,
  conversationId,
  agentId,
  leadPending,
  isFocused,
  ensureConversation,
  messages,
  setMessages,
  storedMessages,
  isLoading,
}: UseChatVoiceOptions) {
  const runtime = useGemieRuntime();
  const { user, isAuthenticated } = useOxy();
  const enabled = options !== false;
  const { sounds, systemCalls, ...launcherOptions }: GemieVoiceOptions =
    options === false || options === undefined ? {} : options;
  const { onCallEnded } = launcherOptions;

  const refreshConversation = useRefreshConversation();

  const launcher = useVoiceLauncher({
    apiUrl: runtime.apiUrl,
    conversationId,
    agentId,
    accountId: user?.id ?? null,
    locale: runtime.speech.language,
    voice: runtime.speech.voice,
    resolveConversation: ensureConversation,
    onMessagesSaved: refreshConversation,
    isFocused: enabled && isFocused && (!leadPending || !isAuthenticated),
    deferRingbackUntilAudioActive: systemCalls !== undefined,
    ...launcherOptions,
    // A signed-out host can still send the person through its sign-in gate while the profile is private.
    canStartVoice: () =>
      launcherOptions.canStartVoice?.() ?? (leadPending && !isAuthenticated ? 'sign-in' : null),
    // The call's transcript is in the thread, whatever else the host refreshes.
    onCallEnded: () => {
      if (conversationId !== undefined) refreshConversation(conversationId);
      onCallEnded?.();
    },
  });
  const { isActive, state, start } = launcher;
  const agentState = state?.agentState;

  useVoiceSoundEffects({
    isVoiceActive: isActive,
    agentState: agentState ?? 'idle',
    isConnected: state?.isConnected ?? false,
    sounds: sounds ?? {},
  });

  // The transcript, after the text messages the chat held when the call started.
  const textBeforeCall = useRef<Message[]>([]);
  const voiceMessages = state?.messages;
  useEffect(() => {
    if (!voiceMessages?.length) return;
    setMessages(callThread(textBeforeCall.current, voiceMessages, storedMessages));
  }, [voiceMessages, storedMessages, setMessages]);

  const latestMessages = useRef(messages);
  latestMessages.current = messages;
  const activate = useCallback(() => {
    if (isActive) return;
    textBeforeCall.current = latestMessages.current;
    void start();
  }, [isActive, start]);

  // What Alia is doing, which the top toolbar's mark shows.
  const markState = useMemo<GemieAvatarState>(() => {
    if (isActive) {
      if (agentState === 'speaking') return 'writing';
      if (agentState === 'thinking') return 'thinking';
      return 'idle';
    }
    return turnActivityState(messages, isLoading);
  }, [messages, isLoading, isActive, agentState]);

  return { enabled, systemCalls, launcher, isActive, state, agentState, activate, markState };
}
