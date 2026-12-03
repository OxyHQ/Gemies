import { useState } from 'react';
import { useLocalSearchParams } from 'expo-router';
import { ProactivePreferences } from '@/features/settings/ui/proactive-section';
import { ScrollView, StyleSheet, View } from 'react-native';
import { PageHeader } from '@oxy.so/bloom/page-header';
import { toElement } from '@oxy.so/bloom-language/core';
import { MemorySettings } from '@/features/settings/ui/settings-bloom-views';
import { useTranslation } from '@/shared/i18n/use-translation';

export default function MemoryFixture() {
  const { t } = useTranslation();
  const { section, state } = useLocalSearchParams<{ section?: string; state?: string }>();
  const proactive = section === 'proactive';
  const [enabled, setEnabled] = useState(true);
  const [opened, setOpened] = useState(false);
  return (
    <View style={styles.screen}>
      <PageHeader
        title={
          proactive
            ? t('settings.assistant.proactive.emailTitle')
            : opened
              ? 'Nilo'
              : t('settings.assistant.memory.niloTitle')
        }
      />
      <ScrollView contentContainerStyle={styles.content}>
        {proactive ? (
          <ProactivePreferences
            loading={state === 'loading'}
            unavailable={state === 'error'}
            enabled={enabled}
            onChange={setEnabled}
          />
        ) : (
          toElement(
            MemorySettings({
              title: t('settings.assistant.memory.niloTitle'),
              description: t('settings.assistant.memory.niloDescription'),
              recallLabel: t('memory.recallToggleLabel'),
              recallDescription: t('memory.recallToggleDescription'),
              openLabel: t('settings.assistant.memory.openNilo'),
              enabled,
              updating: false,
              onOpen: () => setOpened(true),
              onToggle: setEnabled,
            }),
          )
        )}
      </ScrollView>
    </View>
  );
}

const styles = StyleSheet.create({
  screen: { flex: 1 },
  content: { width: '100%', maxWidth: 620, alignSelf: 'center', padding: 20 },
});
