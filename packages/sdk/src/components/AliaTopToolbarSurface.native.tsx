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
import {
  AliaTopToolbarSurface as TopToolbar,
  type AliaTopToolbarProps,
} from './AliaTopToolbarCompat';

export function AliaTopToolbarSurface(props: AliaTopToolbarProps) {
  const Island =
    Platform.OS === 'ios' && NativeModules.GemieSheetChrome?.topToolbarVersion === 1
      ? getGemiesBloomHost({ measureContent: true })
      : getGemiesBloomIsland('AliaSheetTopToolbar', { measureContent: true });
  return Island ? <NativeTopToolbar {...props} Island={Island} /> : <TopToolbar {...props} />;
}

function NativeTopToolbar({
  Island,
  onOpen,
  onNewChat,
  onDismiss,
  ...values
}: AliaTopToolbarProps & { Island: IslandComponent }) {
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
      testID="alia-sheet-top-toolbar"
      island="AliaSheetTopToolbar"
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
