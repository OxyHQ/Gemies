import { avatarBodyHex, resolveAvatarCharacter } from '@oxy.so/bloom/agent-avatar';
import { CallMinimisedPill, CallScreen, type CallControlsProps } from '@oxy.so/bloom/call-ui';
import { Button } from '@oxy.so/bloom/button';
import { RiCollapseDiagonalLine } from '@oxy.so/bloom/icons/RiCollapseDiagonalLine';
import { TopToolbar } from '@oxy.so/bloom/top-toolbar';
import { useTheme } from '@oxy.so/bloom/theme';
import {
  useCallback,
  useContext,
  useEffect,
  useLayoutEffect,
  useMemo,
  useState,
  type ComponentType,
} from 'react';
import { StyleSheet } from 'react-native';
import { getCallBody } from './compiled-call-body';
import type { GemieCallBodyProps } from './call-body-props';
import { CallPresentation } from './CallPresentation';
import { CallBackdropContext } from './call-backdrop-context';
import { AmbientField, type AmbientFieldProps } from '../AmbientField';
import { useLabels } from '../../lib/labels';
import { groupParticipants, type GemieParticipant } from '../../lib/participants';
import { GemieFlightsProvider } from '../../lib/flights';
import { gemieParticipantsTitle } from '../GemieParticipants';

export interface GemieCallScreenProps {
  participant: GemieParticipant;
  answered: boolean;
  agentState?: AmbientFieldProps['agentState'];
  waveAmplitude?: AmbientFieldProps['waveAmplitude'];
  reconnecting?: boolean;
  isMuted: boolean;
  speakerRoute?: { speaker: boolean; canSwitch: boolean; setSpeaker: (enabled: boolean) => void };
  outputMuted: boolean;
  onToggleMute: () => void;
  onToggleOutput: () => void;
  onEnd: () => void;
  notice?: string | null;
}

function elapsed(seconds: number): string {
  const pad = (part: number) => String(part).padStart(2, '0');
  return [pad(Math.floor(seconds / 60)), pad(seconds % 60)].join(':');
}

/** Only the active clock subscribes. Unminimising resumes at the real elapsed time. */
function useCallDuration(connectedAt: number | null): string | undefined {
  const [value, setValue] = useState('00:00');
  useLayoutEffect(() => {
    if (connectedAt === null) return;
    const start = connectedAt;
    let next: ReturnType<typeof setTimeout>;
    function tick() {
      const ms = Math.max(0, Date.now() - start);
      setValue(elapsed(Math.floor(ms / 1000)));
      next = setTimeout(tick, 1000 - (ms % 1000));
    }
    tick();
    return () => clearTimeout(next);
  }, [connectedAt]);
  return connectedAt === null ? undefined : value;
}

function CallBodyWithClock({
  body: Body,
  connectedAt,
  ...props
}: Omit<GemieCallBodyProps, 'duration'> & {
  body: ComponentType<GemieCallBodyProps>;
  connectedAt: number | null;
}) {
  const duration = useCallDuration(connectedAt);
  return <Body {...props} duration={duration ?? '00:00'} />;
}

/** The voice session owns the call. Expanding or minimising it only changes its Bloom surface. */
export function GemieCallScreen({
  participant,
  answered,
  agentState,
  waveAmplitude,
  reconnecting = false,
  isMuted,
  outputMuted,
  speakerRoute,
  onToggleMute,
  onToggleOutput,
  onEnd,
  notice,
}: GemieCallScreenProps) {
  const { t, voiceControls } = useLabels();
  const { isDark } = useTheme();
  const participants = useMemo(() => groupParticipants([participant]), [participant]);
  const [minimised, setMinimised] = useState(false);
  const setPanelBackdrop = useContext(CallBackdropContext);
  const backdrop = useMemo(
    () => (
      <AmbientField waveAmplitude={waveAmplitude} agentState={agentState} isDarkMode={isDark} />
    ),
    [waveAmplitude, agentState, isDark],
  );
  useLayoutEffect(() => {
    if (!minimised || !setPanelBackdrop) return;
    setPanelBackdrop(backdrop);
    return () => setPanelBackdrop(null);
  }, [minimised, backdrop, setPanelBackdrop]);
  const Body = getCallBody();
  const [connectedAt, setConnectedAt] = useState<number | null>(null);
  useEffect(() => {
    setConnectedAt(answered ? Date.now() : null);
  }, [answered]);
  const clock = useCallDuration(minimised || !Body ? connectedAt : null);
  const duration = answered ? (clock ?? '00:00') : undefined;
  const calling = t('voice.call.dialing');
  const status = reconnecting ? 'reconnecting' : answered ? 'active' : 'calling';
  const accentColor = avatarBodyHex(resolveAvatarCharacter(participant.character));
  const labels = {
    mute: voiceControls.mute,
    unmute: voiceControls.unmute,
    endCall: voiceControls.end,
  };

  const controls = useMemo<CallControlsProps>(
    () => ({
      controls: [speakerRoute ? 'speaker' : 'output', 'end', 'mute'],
      disabledControls: [
        ...(!answered ? ['mute' as const] : []),
        ...(speakerRoute
          ? speakerRoute.canSwitch
            ? []
            : ['speaker' as const]
          : answered
            ? []
            : ['output' as const]),
      ],
      speaker: speakerRoute?.speaker,
      onSpeakerChange: speakerRoute?.setSpeaker,
      outputMuted,
      onOutputMutedChange: onToggleOutput,
      muted: isMuted,
      onMutedChange: onToggleMute,
      onEndCall: onEnd,
      captions: {
        speaker: t('voice.call.audio'),
        output: t('voice.call.audio'),
        mute: voiceControls.mute,
      },
      labels: {
        mute: voiceControls.mute,
        unmute: voiceControls.unmute,
        endCall: voiceControls.end,
        speakerOn: t('voice.call.speakerOn'),
        speakerOff: t('voice.call.speakerOff'),
        muteOutput: t('voice.call.muteOutput'),
        unmuteOutput: t('voice.call.unmuteOutput'),
      },
      showLabels: true,
    }),
    [
      answered,
      isMuted,
      outputMuted,
      speakerRoute,
      onEnd,
      onToggleOutput,
      onToggleMute,
      t,
      voiceControls,
    ],
  );

  const minimise = useCallback(() => setMinimised(true), []);
  const topToolbar = useMemo(
    () => (
      <GemieFlightsProvider value={null}>
        <TopToolbar
          {...gemieParticipantsTitle(participants)}
          onBack={null}
          safeArea={false}
          sticky={false}
          scrim="none"
          leading={
            <Button
              tone="neutral"
              appearance="outline"
              iconOnly
              leadingIcon={RiCollapseDiagonalLine}
              accessibilityLabel={t('voice.call.minimize')}
              onPress={minimise}
              testID="gemie-call-screen-minimise"
            />
          }
          testID="gemie-call-screen-top-toolbar"
        />
      </GemieFlightsProvider>
    ),
    [participants, minimise, t],
  );

  if (minimised) {
    return (
      <CallMinimisedPill
        testID="gemie-call-pill"
        name={participant.name}
        surface="app"
        duration={duration}
        statusText={reconnecting ? voiceControls.reconnecting : !answered ? calling : undefined}
        accentColor={accentColor}
        muted={isMuted}
        muteDisabled={!answered}
        onMutedChange={onToggleMute}
        onExpand={() => setMinimised(false)}
        onEndCall={onEnd}
        labels={{ ...labels, expand: t('voice.call.restore') }}
        style={styles.pill}
      />
    );
  }

  return (
    <CallPresentation name={participant.name} onMinimise={minimise}>
      <CallScreen
        testID="gemie-call-screen"
        mode="voice"
        presentation="immersive"
        backdrop={backdrop}
        name={participant.name}
        surface="app"
        topToolbar={topToolbar}
        accentColor={accentColor}
        status={status}
        duration={duration}
        notice={notice ?? undefined}
        labels={{
          calling,
          reconnecting: voiceControls.reconnecting,
        }}
        controls={controls}
        {...(Body && {
          voiceBody: (
            <CallBodyWithClock
              body={Body}
              connectedAt={connectedAt}
              answered={answered}
              reconnecting={reconnecting}
              callingLabel={calling}
              reconnectingLabel={voiceControls.reconnecting}
              notice={notice ?? ''}
              controls={controls}
            />
          ),
        })}
      />
    </CallPresentation>
  );
}

const styles = StyleSheet.create({
  pill: { alignSelf: 'center', marginVertical: 6 },
});
