import { type ReactNode, type Ref, useCallback, useEffect, useImperativeHandle } from 'react';
import type { useChatVoice } from '../hooks/useChatVoice';
import { getTextFromContent } from '../lib/content-utils';
import type { Message } from '../runtime/types';
import type { VoiceSessionState } from '../types';
import type { AskLauncher, GemieAskLauncherState } from './ask-launcher';

export type AskMode = GemieAskLauncherState['mode'] | null;

/** Commands for the controller mounted above an Ask sheet. No room or transcript escapes it. */
export interface AskSessionControls {
  read: () => GemieAskLauncherState | null;
  endVoice: () => void;
  toggleMute: () => void;
}

/** Supplied by Ask only. Other chat entries never need the suggestion stack. */
export interface AskWelcomeProps {
  greeting: string;
  subtitle?: string;
  footer?: ReactNode;
  disabled: boolean;
  focusDraft: () => void;
}

export interface AskSession {
  render: (body: ReactNode) => ReactNode;
  renderWelcomeCards?: (props: AskWelcomeProps) => ReactNode;
  controls: Ref<AskSessionControls>;
  active: boolean;
  minimized: boolean;
  launcher?: AskLauncher;
  onModeChange: (mode: AskMode) => void;
  startVoice: boolean;
  onVoiceRequested: () => void;
}

/** Use only the newest spoken phrase. A trailing space confirms the last word of a partial. */
export function spokenLine(state: VoiceSessionState | null): GemieAskLauncherState {
  const messages = state?.messages;
  let index = (messages?.length ?? 0) - 1;
  while (index >= 0 && !messages?.[index]?.content.trim()) index--;
  const last = messages?.[index];
  const role = last?.role === 'user' ? 'user' : 'alia';
  const speaking = state?.callState?.kind;
  return {
    mode: 'voice',
    speaker: speaking === 'user-speaking' ? 'user' : speaking === 'speaking' ? 'alia' : role,
    role,
    phraseId: last ? `${role}-${last.id}` : 'title',
    text: last?.isStreaming ? last.content.trimStart() : (last?.content.trim() ?? ''),
    isFinal: !last?.isStreaming,
    ...(state?.isMuted === undefined ? {} : { isMuted: state.isMuted }),
  };
}

/** Never show another turn, the person's prompt, reasoning or tool payloads while waiting. */
export function replyLine(messages: readonly Message[]): GemieAskLauncherState {
  const last = messages.at(-1);
  const pending = last?.role === 'assistant' && last.isStreaming ? last : undefined;
  const text = pending ? getTextFromContent(pending.content).trim() : '';
  return {
    mode: 'reply',
    role: 'alia',
    speaker: 'alia',
    phraseId: pending?.id ?? 'answering',
    text: Array.from(text.slice(-280)).slice(-140).join(''),
    isFinal: false,
  };
}

export function useAskSession(
  session: AskSession | undefined,
  voice: ReturnType<typeof useChatVoice>,
  messages: readonly Message[],
  busy: boolean,
) {
  const { active, minimized, launcher, onModeChange, startVoice, onVoiceRequested } = session ?? {};
  const { enabled, isActive, state, activate, launcher: call } = voice;
  const mode: AskMode = enabled && isActive ? 'voice' : busy ? 'reply' : null;
  const read = useCallback(
    () => (mode === 'voice' ? spokenLine(state) : mode === 'reply' ? replyLine(messages) : null),
    [mode, state, messages],
  );
  useImperativeHandle(session?.controls, () => ({
    read,
    endVoice: call.end,
    toggleMute: () => {
      if (isActive) state?.toggleMute?.();
    },
  }));
  useEffect(() => {
    if (active) onModeChange?.(mode);
  }, [active, mode, onModeChange]);
  useEffect(() => {
    if (active && minimized) launcher?.publish(read());
  }, [active, minimized, launcher, read]);
  useEffect(() => {
    if (!active || !startVoice) return;
    // A concurrent close or the development mount probe must not dispatch a second dial.
    let cancelled = false;
    queueMicrotask(() => {
      if (cancelled) return;
      onVoiceRequested?.();
      if (enabled && !minimized && mode === null) activate();
    });
    return () => {
      cancelled = true;
    };
  }, [active, startVoice, onVoiceRequested, enabled, minimized, mode, activate]);
}
