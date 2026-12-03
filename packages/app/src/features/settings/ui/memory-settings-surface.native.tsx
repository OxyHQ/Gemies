import {
  getGemiesBloomIsland,
  type IslandComponent,
  type IslandIntent,
} from '@gemies/sdk/bloom-island';
import { useSurfaceFill } from '@oxy.so/bloom/styles';
import { useColorTokens, useTheme } from '@oxy.so/bloom/theme';
import { useCallback, useMemo, useState } from 'react';
import type { NativeSyntheticEvent } from 'react-native';
import type { MemorySettingsProps } from './MemorySettings.bloom';

export function MemorySettingsSurface(props: MemorySettingsProps) {
  const Island = getGemiesBloomIsland('MemorySettings', { measureContent: true });
  if (Island) return <MeasuredSettings {...props} Island={Island} />;
  const { MemorySettingsFallback } =
    require('./memory-settings-fallback') as typeof import('./memory-settings-fallback');
  return <MemorySettingsFallback {...props} />;
}

function MeasuredSettings({
  Island,
  title,
  description,
  openLabel,
  recallLabel,
  recallDescription,
  enabled,
  updating,
  onOpen,
  onToggle,
}: MemorySettingsProps & { Island: IslandComponent }) {
  const [height, setHeight] = useState(0);
  const tokens = useColorTokens();
  const { isDark } = useTheme();
  const backing = useSurfaceFill();
  const colors = useMemo(() => JSON.stringify({ ...tokens, backing }), [tokens, backing]);
  const data = useMemo(
    () =>
      JSON.stringify({
        title,
        description,
        openLabel,
        recallLabel,
        recallDescription,
        enabled,
        updating,
      }),
    [title, description, openLabel, recallLabel, recallDescription, enabled, updating],
  );
  const onSizeChange = useCallback(
    ({ nativeEvent }: NativeSyntheticEvent<{ width: number; height: number }>) => {
      if (nativeEvent.width > 0 && Number.isFinite(nativeEvent.height) && nativeEvent.height >= 0)
        setHeight(nativeEvent.height);
    },
    [],
  );
  const onEvent = useCallback(
    ({ nativeEvent: { name, payload } }: NativeSyntheticEvent<IslandIntent>) => {
      if (name === 'onOpen') onOpen();
      if (name === 'onToggle' && !updating && (payload === 'true' || payload === 'false'))
        onToggle(payload === 'true');
    },
    [onOpen, onToggle, updating],
  );
  return (
    <Island
      island="MemorySettings"
      measureContent
      collapsable={false}
      props={data}
      themeScheme={isDark ? 'dark' : 'light'}
      themeColors={colors}
      onIslandContentSizeChange={onSizeChange}
      onIslandEvent={onEvent}
      style={{ width: '100%', height }}
    />
  );
}
