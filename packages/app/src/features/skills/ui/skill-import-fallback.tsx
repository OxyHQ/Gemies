import { Button } from '@oxy.so/bloom/button';
import { RiDownloadLine } from '@oxy.so/bloom/icons/RiDownloadLine';
import { Muted } from '@oxy.so/bloom/typography';
import { ScrollView, View, StyleSheet } from 'react-native';
import { SkillImportField } from './skill-import-field';
import type { SkillImportFormProps } from './skill-import-props';

export interface ControlledFormProps extends SkillImportFormProps {
  source: string;
  onChangeSource(value: string): void;
}

export function SkillImportFallback({
  source,
  onChangeSource,
  subtitle,
  action,
  importing,
  placeholder,
  pending,
  onImport,
}: ControlledFormProps) {
  return (
    <ScrollView
      showsVerticalScrollIndicator={false}
      keyboardShouldPersistTaps="handled"
      contentContainerStyle={styles.content}
    >
      <Muted>{subtitle}</Muted>
      <SkillImportField
        value={source}
        onChangeText={onChangeSource}
        placeholder={placeholder}
        pending={pending}
      />
      <View style={styles.row}>
        <Button
          tone="action"
          leadingIcon={RiDownloadLine}
          loading={pending}
          disabled={pending || !source.trim()}
          onPress={() => onImport(source)}
        >
          {action}
        </Button>
      </View>
      {pending ? <Muted>{importing}</Muted> : null}
    </ScrollView>
  );
}

const styles = StyleSheet.create({
  content: {
    width: '100%',
    maxWidth: 768,
    gap: 16,
    alignSelf: 'center',
    paddingHorizontal: 16,
    paddingTop: 16,
    paddingBottom: 48,
  },
  row: { flexDirection: 'row', alignItems: 'center', gap: 8 },
});
