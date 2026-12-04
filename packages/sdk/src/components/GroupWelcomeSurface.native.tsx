import { useColorTokens, useTheme } from '@oxy.so/bloom/theme';
import { useMemo, useState } from 'react';
import { StyleSheet, View } from 'react-native';
import { GroupWelcomeFallback } from './GroupWelcomeFallback';
import type { GroupWelcomeProps } from './GroupWelcomeSurface.types';
import { getGemiesBloomIsland, type IslandComponent } from './bloom-island';

export function GroupWelcomeSurface(props: GroupWelcomeProps) {
  const Island = getGemiesBloomIsland('GroupWelcome', {
    measureContent: true,
    hostContentSlots: true,
  });
  return Island ? (
    <NativeGroupWelcome {...props} Island={Island} />
  ) : (
    <GroupWelcomeFallback {...props} />
  );
}

function NativeGroupWelcome({
  heading,
  portraits,
  Island,
}: GroupWelcomeProps & { Island: IslandComponent }) {
  const { isDark } = useTheme();
  const tokens = useColorTokens();
  const theme = useMemo(() => JSON.stringify(tokens), [tokens]);
  const [height, setHeight] = useState(0);
  const [size, setSize] = useState({ width: 0, height: 0 });
  const data = useMemo(
    () => JSON.stringify({ heading, portraits: { index: 0, ...size } }),
    [heading, size],
  );
  return (
    <Island
      island="GroupWelcome"
      testID="compiled-GroupWelcome"
      collapsable={false}
      measureContent
      hostContentSlots
      props={data}
      themeColors={theme}
      themeScheme={isDark ? 'dark' : 'light'}
      style={{ width: '100%', height }}
      onIslandContentSizeChange={({ nativeEvent }) => {
        if (nativeEvent.width > 0 && Number.isFinite(nativeEvent.height) && nativeEvent.height >= 0)
          setHeight(nativeEvent.height);
      }}
    >
      <View
        collapsable={false}
        style={styles.portraits}
        onLayout={({
          nativeEvent: {
            layout: { width, height },
          },
        }) => {
          setSize((current) =>
            current.width === width && current.height === height ? current : { width, height },
          );
        }}
      >
        {portraits}
      </View>
    </Island>
  );
}

const styles = StyleSheet.create({
  portraits: { position: 'absolute', top: 0, left: 0, alignItems: 'flex-start', maxWidth: '100%' },
});
