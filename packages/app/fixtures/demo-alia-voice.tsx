import { useLabels, type VoiceSessionState } from '@gemies/sdk';
import { VoiceControls } from '../../sdk/src/components/voice/VoiceControls';
import { useEffect, useMemo, useState } from 'react';
import {
  cancelAnimation,
  useSharedValue,
  withRepeat,
  withSequence,
  withTiming,
} from 'react-native-reanimated';

const turns = [
  { role: 'user', en: 'What should we do on Saturday?', es: '¿Qué hacemos el sábado?' },
  {
    role: 'assistant',
    en: 'We could walk along the river.',
    es: 'Podemos dar un paseo por el río.',
  },
  { role: 'user', en: 'What if it rains?', es: '¿Y si llueve?' },
  {
    role: 'assistant',
    en: 'Then let’s try the covered market.',
    es: 'Entonces podemos visitar el mercado cubierto.',
  },
  {
    role: 'user',
    en: 'Sounds good. If the rain lets up after lunch, is there somewhere nearby we could go for a walk?',
    es: 'Me gusta. Si deja de llover después de comer, ¿hay algún sitio cerca donde podamos dar un paseo?',
  },
  {
    role: 'assistant',
    en: 'The riverside path starts right behind the market. We can follow it to the old bridge, then stop for coffee on the way back.',
    es: 'El paseo junto al río empieza justo detrás del mercado. Podemos seguirlo hasta el puente viejo y parar a tomar un café a la vuelta.',
  },
  { role: 'user', en: 'Perfect.', es: 'Perfecto.' },
  { role: 'assistant', en: 'See you Saturday!', es: '¡Hasta el sábado!' },
] as const;

const start = { turn: 0, words: 0 };

/** A local transcript and amplitude channel that survive minimizing the preview sheet. */
export function useDemoVoiceActivity(active: boolean, locale: string) {
  const [cursor, setCursor] = useState(start);
  const [muted, setMuted] = useState(false);
  const waveAmplitude = useSharedValue(0);
  const line = turns[cursor.turn % turns.length];
  const words = useMemo(
    () => line[locale.startsWith('es') ? 'es' : 'en'].split(' '),
    [line, locale],
  );
  const paused = muted && line.role === 'user';
  useEffect(() => {
    if (!active) {
      setCursor(start);
      setMuted(false);
      return;
    }
    if (paused) return;
    const complete = cursor.words >= words.length;
    const timer = setTimeout(
      () => {
        setCursor(
          complete
            ? { turn: cursor.turn + 1, words: 0 }
            : { turn: cursor.turn, words: Math.min(cursor.words + 2, words.length) },
        );
      },
      complete ? 1000 : cursor.words === 0 ? 480 : 430,
    );
    return () => clearTimeout(timer);
  }, [active, cursor, paused, words.length]);

  const caption = useMemo(() => {
    if (!active) return undefined;
    if (cursor.words)
      return {
        id: `demo-voice-${cursor.turn}`,
        role: line.role,
        text: words.slice(0, cursor.words).join(' '),
        isFinal: cursor.words >= words.length,
      };
    if (!cursor.turn) return undefined;
    const previous = turns[(cursor.turn - 1) % turns.length];
    return {
      id: `demo-voice-${cursor.turn - 1}`,
      role: previous.role,
      text: previous[locale.startsWith('es') ? 'es' : 'en'],
      isFinal: true,
    };
  }, [active, cursor, line.role, locale, words]);
  const speaker = active && !paused && cursor.words < words.length ? line.role : null;
  useEffect(() => {
    if (!speaker) {
      waveAmplitude.value = 0;
      return;
    }
    const peak = speaker === 'assistant' ? 0.55 : 0.35;
    waveAmplitude.value = withRepeat(
      withSequence(
        withTiming(peak, { duration: 200 }),
        withTiming(0.12, { duration: 310 }),
        withTiming(peak * 0.8, { duration: 210 }),
        withTiming(0.04, { duration: 430 }),
      ),
      -1,
    );
    return () => cancelAnimation(waveAmplitude);
  }, [speaker, waveAmplitude]);
  const agentState: VoiceSessionState['agentState'] =
    speaker === 'assistant' ? 'speaking' : 'listening';
  return {
    agentState,
    speaker,
    waveAmplitude,
    caption,
    muted,
    toggleMute: () => setMuted((value) => !value),
  };
}

export function DemoAliaVoiceControls({
  onEnd,
  muted,
  toggleMute,
  agentState = 'listening',
}: {
  onEnd: () => void;
  muted: boolean;
  toggleMute: () => void;
  agentState?: VoiceSessionState['agentState'];
}) {
  const { locale, voiceControls } = useLabels();
  return (
    <VoiceControls
      roomState="connected"
      agentState={agentState}
      isMuted={muted}
      onToggleMute={toggleMute}
      onEnd={onEnd}
      labels={voiceControls}
      notice={
        locale.startsWith('es')
          ? 'Voz simulada · micrófono desactivado'
          : 'Simulated voice · microphone off'
      }
    />
  );
}
