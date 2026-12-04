import { useSurfaceFill } from '@oxy.so/bloom/styles';
import { useColorTokens, useTheme } from '@oxy.so/bloom/theme';
import { useCallback, useMemo, useState } from 'react';
import { NativeModules, Platform, type NativeSyntheticEvent } from 'react-native';
import {
  getGemiesBloomHost,
  getGemiesBloomIsland,
  type IslandComponent,
  type IslandIntent,
} from './bloom-island';
import { AliaHeaderSurface as Header, type AliaHeaderProps } from './AliaHeaderCompat';

export function AliaHeaderSurface(props: AliaHeaderProps) {
  const Island =
    Platform.OS === 'ios' && NativeModules.GemieSheetChrome?.headerVersion === 1
      ? getGemiesBloomHost({ measureContent: true })
      : getGemiesBloomIsland('AliaSheetHeader', { measureContent: true });
  return Island ? <NativeHeader {...props} Island={Island} /> : <Header {...props} />;
}

function NativeHeader({
  Island,
  onOpen,
  onNewChat,
  onDismiss,
  ...values
}: AliaHeaderProps & { Island: IslandComponent }) {
  const { isDark } = useTheme();
  const colors = useColorTokens();
  const backing = useSurfaceFill();
  const theme = useMemo(() => JSON.stringify({ ...colors, backing }), [colors, backing]);
  const [height, setHeight] = useState(60);
  const onSize = useCallback(
    ({ nativeEvent }: NativeSyntheticEvent<{ width: number; height: number }>) => {
      if (nativeEvent.width > 0 && Number.isFinite(nativeEvent.height) && nativeEvent.height > 0)
        setHeight(nativeEvent.height);
    },
    [],
  );
  const onEvent = useCallback(
    ({ nativeEvent: { name, payload } }: NativeSyntheticEvent<IslandIntent>) => {
      if (name === 'onOpen') {
        const id: unknown = JSON.parse(payload);
        if (typeof id === 'string') onOpen(id);
      } else if (name === 'onDismiss') onDismiss();
      else if (name === 'onNewChat') onNewChat();
    },
    [onOpen, onDismiss, onNewChat],
  );
  return (
    <Island
      testID="alia-sheet-header"
      island="AliaSheetHeader"
      measureContent
      collapsable={false}
      props={JSON.stringify(values)}
      themeColors={theme}
      themeScheme={isDark ? 'dark' : 'light'}
      onIslandContentSizeChange={onSize}
      onIslandEvent={onEvent}
      style={{ width: '100%', height }}
    />
  );
}
