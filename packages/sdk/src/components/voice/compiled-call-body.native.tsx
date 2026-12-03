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
  const props = JSON.stringify({
    ...state,
    short: height < 520,
    muted,
    outputMuted,
    audioCaption: captions?.output,
    audioLabel: outputMuted ? labels?.unmuteOutput : labels?.muteOutput,
    endLabel: labels?.endCall,
    muteCaption: captions?.mute,
    muteLabel: muted ? labels?.unmute : labels?.mute,
  });
  const { onOutputMutedChange, onMutedChange, onEndCall } = controls;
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
          if (state.answered) onOutputMutedChange?.(!outputMuted);
          break;
      }
    },
    [onEndCall, onMutedChange, onOutputMutedChange, state.answered, muted, outputMuted],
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
