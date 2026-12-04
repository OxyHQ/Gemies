import { useColorTokens, useTheme } from '@oxy.so/bloom/theme';
import { useCallback, useMemo, useState } from 'react';
import { type NativeSyntheticEvent, useWindowDimensions } from 'react-native';
import { getGemiesBloomIsland, type IslandComponent } from '../bloom-island';
import { ThreadDateStampFallback } from './ThreadDateStampFallback';

export function ThreadDateStamp({ label }: { label: string }) {
  const Island = getGemiesBloomIsland('ChatTranscript', { measureContent: true });
  return Island ? (
    <NativeStamp Island={Island} label={label} />
  ) : (
    <ThreadDateStampFallback label={label} />
  );
}

function NativeStamp({ Island, label }: { Island: IslandComponent; label: string }) {
  const { isDark } = useTheme();
  const tokens = useColorTokens();
  const { fontScale } = useWindowDimensions();
  const colors = useMemo(() => JSON.stringify(tokens), [tokens]);
  const props = useMemo(() => JSON.stringify({ label }), [label]);
  const [height, setHeight] = useState<number>();
  const measure = useCallback(
    ({ nativeEvent }: NativeSyntheticEvent<{ width: number; height: number }>) => {
      if (nativeEvent.width > 0 && nativeEvent.height > 0 && Number.isFinite(nativeEvent.height))
        setHeight(nativeEvent.height);
    },
    [],
  );
  return (
    <Island
      island="ChatTranscript"
      testID="compiled-chat-date"
      props={props}
      themeColors={colors}
      themeScheme={isDark ? 'dark' : 'light'}
      measureContent
      onIslandContentSizeChange={measure}
      pointerEvents="none"
      style={{ width: '100%', height: height ?? 26 + 16 * fontScale }}
    />
  );
}
