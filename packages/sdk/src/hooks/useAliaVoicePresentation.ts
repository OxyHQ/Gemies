import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useWindowDimensions } from 'react-native';
import type { GemieSheetOrigin } from '../components/AliaSheetSurface';
import type { VoiceMessage, VoiceSessionState } from '../types';

export interface AliaVoiceCaption {
  id: string;
  role: VoiceMessage['role'];
  text: string;
  isFinal?: boolean;
}

/** The room assembles transcript deltas and replaces them with the server's final text in place. */
export function latestAliaVoiceCaption(
  messages: readonly VoiceMessage[] | undefined,
): AliaVoiceCaption | undefined {
  if (!messages) return undefined;
  for (let i = messages.length - 1; i >= 0; i--) {
    const message = messages[i];
    if (!message) continue;
    // A trailing space confirms the last word in a partial transcript.
    const text = message.isStreaming ? message.content.trimStart() : message.content.trim();
    if (text)
      return { id: message.id, role: message.role, text, isFinal: message.isStreaming !== true };
  }
  return undefined;
}

export interface AliaVoiceActivity {
  caption?: AliaVoiceCaption;
  agentState: VoiceSessionState['agentState'];
  speaker?: VoiceSessionState['speaker'];
  waveAmplitude?: VoiceSessionState['waveAmplitude'];
}

export interface AliaSheetVoice extends AliaVoiceActivity {
  minimized: boolean;
}

/** The launcher and sheet share the session's existing amplitude channel. */
export function useAliaVoicePresentation(
  onAliaVoiceChange?: (voice: AliaSheetVoice | null) => void,
) {
  const [origin, setOrigin] = useState<GemieSheetOrigin>();
  const [minimized, setMinimized] = useState(false);
  const [activity, setActivity] = useState<AliaVoiceActivity | null>(null);
  const reportVoice = useCallback((next: AliaVoiceActivity | null) => {
    setActivity((last) =>
      last?.agentState === next?.agentState &&
      last?.waveAmplitude === next?.waveAmplitude &&
      last?.speaker === next?.speaker &&
      last?.caption?.id === next?.caption?.id &&
      last?.caption?.role === next?.caption?.role &&
      last?.caption?.text === next?.caption?.text &&
      last?.caption?.isFinal === next?.caption?.isFinal
        ? last
        : next,
    );
  }, []);
  const voice = useMemo(() => activity && { ...activity, minimized }, [activity, minimized]);
  useEffect(() => {
    onAliaVoiceChange?.(voice);
  }, [voice, onAliaVoiceChange]);
  useEffect(() => () => onAliaVoiceChange?.(null), [onAliaVoiceChange]);

  // The trigger stays in layout under the modal. After its artwork changes the
  // close gesture must land at its new bounds, including after a quick reopen.
  const active = activity !== null;
  const { width, height } = useWindowDimensions();
  const speaker = activity?.speaker;
  const previous = useRef({ active, width, height, speaker });
  const measure = origin?.measureCurrent;
  useEffect(() => {
    const last = previous.current;
    previous.current = { active, width, height, speaker };
    if (
      last.active === active &&
      last.width === width &&
      last.height === height &&
      (minimized || last.speaker === speaker)
    )
      return;
    if (!measure) return;
    let live = true;
    const frame = requestAnimationFrame(() =>
      measure((next) => {
        if (live) setOrigin(next);
      }),
    );
    return () => {
      live = false;
      cancelAnimationFrame(frame);
    };
  }, [active, width, height, speaker, minimized, measure]);
  return { origin, setOrigin, minimized, setMinimized, reportVoice, voice };
}
