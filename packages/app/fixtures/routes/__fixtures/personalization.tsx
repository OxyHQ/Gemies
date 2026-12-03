import { useState } from 'react';
import { ScrollView, StyleSheet } from 'react-native';
import { PersonalizationSettingsSurface } from '@/features/settings/ui/personalization-settings-surface';

const fields = [
  {
    id: 'language',
    title: 'Language',
    description: 'Choose the language for replies.',
    choices: [
      { value: '', label: 'Automatic' },
      { value: 'en-US', label: 'English' },
      { value: 'es-ES', label: 'Español' },
    ],
  },
  {
    id: 'length',
    title: 'Response length',
    description: 'Choose how much detail you want in each reply.',
    choices: [
      { value: '', label: 'Automatic' },
      { value: 'short', label: 'Short' },
    ],
  },
];

export default function PersonalizationFixture() {
  const [values, setValues] = useState<Record<string, string>>({});
  return (
    <ScrollView contentContainerStyle={styles.content}>
      <PersonalizationSettingsSurface
        rows={fields.map((row) => ({ ...row, value: values[row.id] ?? '' }))}
        onChange={(id, value) => setValues((previous) => ({ ...previous, [id]: value }))}
      />
    </ScrollView>
  );
}

const styles = StyleSheet.create({
  content: { width: '100%', maxWidth: 620, alignSelf: 'center', padding: 20 },
});
