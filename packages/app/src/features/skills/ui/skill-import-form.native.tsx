import {
  getGemiesBloomIsland,
  type IslandComponent,
  type IslandIntent,
} from '@gemies/sdk/bloom-island';
import { useSurfaceFill } from '@oxy.so/bloom/styles';
import { useColorTokens, useTheme } from '@oxy.so/bloom/theme';
import { useCallback, useMemo, useState } from 'react';
import { StyleSheet, type NativeSyntheticEvent } from 'react-native';
import { SkillImportFallback } from './skill-import-fallback';
import type { SkillImportFormProps } from './skill-import-props';

export function SkillImportForm(props: SkillImportFormProps) {
  const Island = getGemiesBloomIsland('SkillImport');
  const [source, onChangeSource] = useState('');
  return Island ? (
    <CompiledForm {...props} Island={Island} />
  ) : (
    <SkillImportFallback {...props} source={source} onChangeSource={onChangeSource} />
  );
}

function CompiledForm({
  Island,
  subtitle,
  placeholder,
  action,
  importing,
  pending,
  onImport,
}: SkillImportFormProps & { Island: IslandComponent }) {
  const { isDark } = useTheme();
  const tokens = useColorTokens();
  const surface = useSurfaceFill();
  const colors = useMemo(() => JSON.stringify({ ...tokens, backing: surface }), [tokens, surface]);
  const props = useMemo(
    () => JSON.stringify({ subtitle, placeholder, action, importing, pending }),
    [subtitle, placeholder, action, importing, pending],
  );
  const handleEvent = useCallback(
    ({ nativeEvent }: NativeSyntheticEvent<IslandIntent>) => {
      if (nativeEvent.name !== 'onImport' || pending) return;
      let source: unknown;
      try {
        source = JSON.parse(nativeEvent.payload);
      } catch {
        return;
      }
      if (typeof source === 'string') onImport(source);
    },
    [onImport, pending],
  );
  return (
    <Island
      island="SkillImport"
      props={props}
      themeScheme={isDark ? 'dark' : 'light'}
      themeColors={colors}
      onIslandEvent={handleEvent}
      style={styles.surface}
    />
  );
}

const styles = StyleSheet.create({
  surface: { flex: 1, width: '100%', maxWidth: 768, alignSelf: 'center' },
});
