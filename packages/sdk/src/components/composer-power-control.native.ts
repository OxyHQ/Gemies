import { useColorTokens, useTheme } from '@oxy.so/bloom/theme';
import { createElement, useCallback, useMemo } from 'react';
import { type NativeSyntheticEvent, useWindowDimensions } from 'react-native';
import { getGemiesBloomIsland, type IslandIntent } from './bloom-island';
import type { ComposerPowerProps } from './composer-power-control';

function NativePowerControl({ labels, selected, title, onSelect }: ComposerPowerProps) {
  const Island = getGemiesBloomIsland('ComposerPowerControl');
  const { isDark } = useTheme();
  const { fontScale, width } = useWindowDimensions();
  const colors = useColorTokens();
  const themeColors = useMemo(() => JSON.stringify(colors), [colors]);
  const props = useMemo(
    () => JSON.stringify({ labels, selected, title }),
    [labels, selected, title],
  );
  const handleEvent = useCallback(
    ({ nativeEvent }: NativeSyntheticEvent<IslandIntent>) => {
      if (nativeEvent.name !== 'onSelect') return;
      const index = Number(nativeEvent.payload);
      if (Number.isInteger(index) && index >= 0 && index < labels.length) onSelect(index);
    },
    [labels, onSelect],
  );
  return (
    Island &&
    createElement(Island, {
      island: 'ComposerPowerControl',
      props,
      themeColors,
      themeScheme: isDark ? 'dark' : 'light',
      // The island takes a width constraint from Yoga. Its leading-aligned button
      // measures its translated label inside this region and only handles its own taps.
      style: {
        width: Math.min(width / 2, 140 * fontScale),
        flexShrink: 1,
        height: Math.max(44, 32 * fontScale),
      },
      onIslandEvent: handleEvent,
    })
  );
}

export const getComposerPowerControl = () =>
  getGemiesBloomIsland('ComposerPowerControl') ? NativePowerControl : null;
