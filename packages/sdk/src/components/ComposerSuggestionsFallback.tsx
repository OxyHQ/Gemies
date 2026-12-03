import { ListItem } from '@oxy.so/bloom/list';
import { createTokenStyles } from '@oxy.so/bloom/theme';
import { Text } from '@oxy.so/bloom/typography';
import { View } from 'react-native';
import type { ComposerSuggestionsSurfaceProps } from './ComposerSuggestionsSurface.types';

/** Used by SDK hosts that don't provide the compiled suggestions view. */
export function ComposerSuggestionsFallback({ rows, onPick }: ComposerSuggestionsSurfaceProps) {
  const styles = useStyles();
  return (
    <View accessibilityRole="list" style={styles.list}>
      {rows.map((row) => (
        <ListItem
          key={row.id}
          density="compact"
          active={row.selected}
          role="button"
          label={row.before + row.match + row.after}
          onPress={() => onPick(row.id)}
          title={
            <Text numberOfLines={1}>
              {row.before}
              <Text style={styles.match}>{row.match}</Text>
              {row.after}
            </Text>
          }
        />
      ))}
    </View>
  );
}

const useStyles = createTokenStyles((t) => ({
  list: { width: '100%', maxWidth: 768, alignSelf: 'center' },
  match: { fontWeight: 500, color: t.primary },
}));
