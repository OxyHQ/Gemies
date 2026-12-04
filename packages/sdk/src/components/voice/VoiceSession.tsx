/**
 * A live voice call, mounted only while voice mode is on.
 *
 * Mounting starts the call; unmounting ends it (`useVoiceRoom` stops listening
 * and speaking on unmount), so the screen only has to decide whether to render it.
 *
 * It also says what happened, in the chat's language (`labels`): a failure, a call moved to
 * another device or cut by the server, the time limit near. A hang-up says nothing. Every
 * surface that offers a call gets this one, so they cannot disagree.
 */

import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useVoiceRoom } from '../../hooks/useVoiceRoom';
import { toastNotice } from '../../hooks/useVoiceLauncher';
import { useAudioLevelMonitor } from '../../hooks/useAudioLevelMonitor';
import { useAudioLevels } from '../../hooks/useAudioLevels';
import { isGemieCall } from '../../lib/alia-gemie';
import { useLabels } from '../../lib/labels';
import { GemieCallScreen } from './GemieCallScreen';
import { VoiceControls } from './VoiceControls';
import type { GemieSystemCallHandle, VoiceSessionProps } from '../../types';

export function VoiceSession({
  apiUrl,
  conversationId,
  waitingForConversation = false,
  agentId,
  participant: requestedParticipant,
  systemCalls,
  onAudioActivated,
  locale,
  voice,
  onMessagesSaved,
  onAnswered,
  onNotice = toastNotice,
  onStateChange,
  onControlsChange,
  onEndPressed,
  onEnd,
}: VoiceSessionProps) {
  const labels = useLabels();
  const participant =
    isGemieCall(agentId) && requestedParticipant?.id === agentId ? requestedParticipant : undefined;
  const systemHandle = useRef<GemieSystemCallHandle | null>(null);
  const systemMuted = useRef(false);
  const [audioRoute, setAudioRoute] = useState({ speaker: false, canSwitch: false });
  const setSpeaker = useCallback(
    (enabled: boolean) => systemHandle.current?.setSpeaker?.(enabled),
    [],
  );
  const speakerRoute = useMemo(
    () => (systemCalls ? { ...audioRoute, setSpeaker } : undefined),
    [audioRoute, setSpeaker, systemCalls],
  );
  const reportAnswered = useCallback(() => {
    onAnswered?.();
    systemHandle.current?.answer();
  }, [onAnswered]);
  const {
    room,
    callState,
    currentSpeaker,
    roomState,
    agentState,
    isMuted,
    errorCode,
    endedReason,
    endingSoonMs,
    messages,
    isConnected,
    isAnswered,
    outputMuted,
    toggleOutputMuted,
    connect,
    setMuted,
    toggleMute,
  } = useVoiceRoom({
    apiUrl,
    systemAudioManaged: participant !== undefined && systemCalls !== undefined,
    onAnswered: reportAnswered,
    ...(conversationId === undefined ? {} : { conversationId }),
    ...(agentId === undefined ? {} : { agentId }),
    ...(locale === undefined ? {} : { lang: locale }),
    ...(voice === undefined ? {} : { voicePreference: voice }),
    ...(onMessagesSaved === undefined ? {} : { onMessagesSaved }),
  });

  const { captureLevel, playbackLevel } = useAudioLevelMonitor(room, isConnected);
  const { waveAmplitude } = useAudioLevels({
    captureLevel,
    playbackLevel,
    agentState,
    isConnected,
  });

  // One mounted session is one call. Updating its labels or participant must not redial.
  const target = useRef({ systemCalls, participant });
  const handlers = useRef({ connect, setMuted, onEnd, onAudioActivated, labels, onNotice });
  handlers.current = { connect, setMuted, onEnd, onAudioActivated, labels, onNotice };
  useEffect(() => {
    if (waitingForConversation) return;
    const { systemCalls, participant } = target.current;
    if (!systemCalls || !participant) {
      void handlers.current.connect();
      return;
    }

    let live = true;
    let handle: GemieSystemCallHandle | undefined;
    const dial = async () => {
      // Strict Mode may dispose the first mount before any OS call has been placed.
      await Promise.resolve();
      if (!live) return;
      try {
        handle = systemCalls.open(participant.name, {
          onEnd: () => {
            if (!live) return;
            live = false;
            handlers.current.onEnd();
          },
          onAudioRoute: (speaker, canSwitch) => {
            if (live)
              setAudioRoute((previous) =>
                previous.speaker === speaker && previous.canSwitch === canSwitch
                  ? previous
                  : { speaker, canSwitch },
              );
          },
          onMute: (muted) => {
            if (!live) return;
            systemMuted.current = muted;
            handlers.current.setMuted(muted);
          },
        });
        systemHandle.current = handle;
        await handle.ready;
        if (!live) return;
        if (handle.playRingback) handle.playRingback();
        else handlers.current.onAudioActivated?.();
        const connection = handlers.current.connect();
        // A mute requested from the system before it activated audio belongs to this call.
        if (systemMuted.current) handlers.current.setMuted(true);
        await connection;
      } catch {
        if (!live) return;
        live = false;
        const { onNotice, labels, onEnd } = handlers.current;
        onNotice({ kind: 'error', text: labels.voiceError('voice-unavailable') });
        onEnd();
      }
    };
    void dial();
    return () => {
      live = false;
      systemHandle.current = null;
      systemMuted.current = false;
      handle?.end();
    };
  }, [waitingForConversation]);

  useEffect(() => {
    if (systemHandle.current && systemMuted.current !== isMuted) {
      systemMuted.current = isMuted;
      systemHandle.current.setMuted(isMuted);
    }
  }, [isMuted]);

  useEffect(() => {
    onStateChange({
      isConnected,
      agentState,
      speaker: currentSpeaker === 'primary' ? 'assistant' : currentSpeaker,
      waveAmplitude,
      messages,
    });
  }, [isConnected, agentState, currentSpeaker, waveAmplitude, messages, onStateChange]);

  // The call is about to reach its time limit: said once, and shown in the bar.
  const notice = endingSoonMs === null ? null : labels.voiceEndingSoon;
  const warnedRef = useRef(false);
  useEffect(() => {
    if (notice === null || warnedRef.current) return;
    warnedRef.current = true;
    onNotice({ kind: 'warning', text: notice });
  }, [notice, onNotice]);

  // End the call on failure, or once a call we actually reached ends. The
  // "reached" flag is what keeps the pre-connect `disconnected` state — which
  // every session starts in — from ending the call before it begins.
  const reachedRoomRef = useRef(false);
  const finishedRef = useRef(false);
  useEffect(() => {
    if (finishedRef.current) return;
    if (roomState !== 'disconnected') reachedRoomRef.current = true;
    if (errorCode !== null || roomState === 'error') {
      finishedRef.current = true;
      onNotice({ kind: 'error', text: labels.voiceError(errorCode ?? 'realtime-failed') });
      onEnd();
      return;
    }
    if (roomState === 'disconnected' && reachedRoomRef.current) {
      finishedRef.current = true;
      // Moved to another device, the time limit, the credits: information. A hang-up: nothing.
      const text = endedReason === null ? null : labels.voiceEnded(endedReason);
      if (text !== null) onNotice({ kind: 'info', text });
      onEnd();
    }
  }, [errorCode, endedReason, roomState, onEnd, onNotice, labels]);

  const endFromControls = useCallback(() => {
    onEnd();
    onEndPressed?.();
  }, [onEnd, onEndPressed]);
  const controls = useMemo(
    () => (
      <VoiceControls
        roomState={roomState}
        agentState={agentState}
        isMuted={isMuted}
        onToggleMute={toggleMute}
        onEnd={endFromControls}
        notice={notice}
        callState={callState}
        labels={labels.voiceControls}
      />
    ),
    [
      roomState,
      agentState,
      isMuted,
      toggleMute,
      endFromControls,
      notice,
      callState,
      labels.voiceControls,
    ],
  );
  useEffect(() => {
    onControlsChange?.(controls);
  }, [controls, onControlsChange]);
  useEffect(() => () => onControlsChange?.(null), [onControlsChange]);

  if (participant) {
    return (
      <GemieCallScreen
        participant={participant}
        answered={isAnswered}
        agentState={agentState}
        waveAmplitude={waveAmplitude}
        reconnecting={roomState === 'reconnecting'}
        isMuted={isMuted}
        speakerRoute={speakerRoute}
        outputMuted={outputMuted}
        onToggleOutput={toggleOutputMuted}
        onToggleMute={toggleMute}
        onEnd={onEnd}
        notice={notice}
      />
    );
  }
  return onControlsChange ? null : controls;
}
