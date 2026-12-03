import { mixColors, useSurfaceFill } from '@oxy.so/bloom/styles';
import { useTheme } from '@oxy.so/bloom/theme';
import { useCallback, useMemo } from 'react';
import { StyleSheet, useWindowDimensions, type NativeSyntheticEvent } from 'react-native';
import { ComposerSuggestionsFallback } from './ComposerSuggestionsFallback';
import type { ComposerSuggestionsSurfaceProps } from './ComposerSuggestionsSurface.types';
import { getGemiesBloomIsland, type IslandComponent, type IslandIntent } from './bloom-island';

const COMPACT_ROW_HEIGHT = 30;

export function ComposerSuggestionsSurface(props: ComposerSuggestionsSurfaceProps) {
  const { fontScale } = useWindowDimensions();
  // The host reserves a fixed Yoga box. Once the scaled line and its vertical
  // padding may exceed it, use the intrinsically measured list.
  const Island = fontScale <= 1.2 ? getGemiesBloomIsland('ComposerSuggestions') : null;
  return Island ? (
    <CompiledSuggestions {...props} Island={Island} />
  ) : (
    <ComposerSuggestionsFallback {...props} />
  );
}

function CompiledSuggestions({
  rows,
  onPick,
  Island,
}: ComposerSuggestionsSurfaceProps & { Island: IslandComponent }) {
  const theme = useTheme();
  const surface = useSurfaceFill();
  const colors = useMemo(
    () =>
      JSON.stringify({
        foreground: theme.colors.text,
        primary: theme.colors.primary,
        accent: mixColors(surface, theme.colors.text, theme.isDark ? 0.09 : 0.06),
        backing: surface,
      }),
    [surface, theme],
  );
  const data = useMemo(() => JSON.stringify({ rows }), [rows]);
  const handleIntent = useCallback(
    ({ nativeEvent }: NativeSyntheticEvent<IslandIntent>) => {
      if (nativeEvent.name !== 'onPick') return;
      let id: unknown;
      try {
        id = JSON.parse(nativeEvent.payload);
      } catch {
        return;
      }
      if (typeof id === 'string') onPick(id);
    },
    [onPick],
  );
  return (
    <Island
      island="ComposerSuggestions"
      props={data}
      themeScheme={theme.isDark ? 'dark' : 'light'}
      themeColors={colors}
      onIslandEvent={handleIntent}
      style={[styles.panel, { height: rows.length * COMPACT_ROW_HEIGHT }]}
    />
  );
}

const styles = StyleSheet.create({
  panel: { width: '100%', maxWidth: 768, alignSelf: 'center' },
});
