import { useColorTokens, useTheme } from '@oxy.so/bloom/theme';
import { useCallback, useMemo } from 'react';
import { StyleSheet, useWindowDimensions, type NativeSyntheticEvent } from 'react-native';
import { getGemiesBloomIsland, type IslandIntent } from '../bloom-island';
import type { GemieCallBodyProps } from './call-body-props';

function CompiledCallBody({ controls, ...state }: GemieCallBodyProps) {
  const Island = getGemiesBloomIsland('GemieCallBody');
  const { height } = useWindowDimensions();
  const { isDark } = useTheme();
  const colors = useColorTokens();
  const themeColors = useMemo(() => JSON.stringify(colors), [colors]);
  const { muted = false, outputMuted = false, labels, captions } = controls;
  const routesAudio = controls.onSpeakerChange !== undefined;
  const audioSelected = routesAudio ? controls.speaker === true : outputMuted;
  const audioEnabled = !controls.disabledControls?.includes(routesAudio ? 'speaker' : 'output');
  const props = JSON.stringify({
    ...state,
    short: height < 520,
    muted,
    audioSelected,
    audioEnabled,
    audioCaption: (routesAudio ? captions?.speaker : captions?.output) ?? '',
    audioLabel: routesAudio
      ? audioSelected
        ? labels?.speakerOff
        : labels?.speakerOn
      : outputMuted
        ? labels?.unmuteOutput
        : labels?.muteOutput,
    endLabel: labels?.endCall,
    muteCaption: captions?.mute,
    muteLabel: muted ? labels?.unmute : labels?.mute,
  });
  const { onOutputMutedChange, onMutedChange, onEndCall, onSpeakerChange } = controls;
  const onEvent = useCallback(
    ({ nativeEvent }: NativeSyntheticEvent<IslandIntent>) => {
      switch (nativeEvent.name) {
        case 'onEnd':
          onEndCall?.();
          break;
        case 'onMute':
          if (state.answered) onMutedChange?.(!muted);
          break;
        case 'onOutput':
          if (audioEnabled) (onSpeakerChange ?? onOutputMutedChange)?.(!audioSelected);
          break;
      }
    },
    [
      onEndCall,
      onMutedChange,
      onOutputMutedChange,
      state.answered,
      muted,
      onSpeakerChange,
      audioEnabled,
      audioSelected,
    ],
  );
  return Island ? (
    <Island
      island="GemieCallBody"
      props={props}
      themeScheme={isDark ? 'dark' : 'light'}
      themeColors={themeColors}
      onIslandEvent={onEvent}
      style={styles.body}
    />
  ) : null;
}

const styles = StyleSheet.create({ body: { flex: 1, width: '100%' } });

export function getCallBody() {
  return getGemiesBloomIsland('GemieCallBody') ? CompiledCallBody : null;
}
