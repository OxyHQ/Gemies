import { useLocalSearchParams } from 'expo-router';
import { useState } from 'react';
import { ScrollView, StyleSheet, Text } from 'react-native';
import { Button } from '@oxy.so/bloom/button';
import { SettingsPlanCard } from '@oxy.so/bloom/settings-modal/pages';
import { Switch } from '@oxy.so/bloom/switch';
import { GeneralSettingsSurface } from '@/features/settings/ui/general-settings-surface';

export default function GeneralFixture() {
  const { account } = useLocalSearchParams<{ account?: string }>();
  const authenticated = account !== 'guest';
  const [appearance, setAppearance] = useState('system');
  const [accent, setAccent] = useState('blue');
  const [receipt, setReceipt] = useState('');
  const [haptics, setHaptics] = useState(false);
  return (
    <ScrollView contentContainerStyle={styles.content}>
      <GeneralSettingsSurface
        key={account ?? 'owner'}
        plan={
          authenticated ? (
            <SettingsPlanCard
              badge="Current plan"
              title="Free plan"
              action={
                <Button size="sm" onPress={() => setReceipt('onPlan')}>
                  Upgrade
                </Button>
              }
            />
          ) : null
        }
        limitsLabel="Limits"
        creditBalance="10 credits"
        manageLimits="Manage limits"
        onLimits={() => setReceipt('onLimits')}
        appLabel="App"
        languageLabel="Language"
        languageDescription="Display language"
        languages="Open languages"
        onLanguage={() => setReceipt('onLanguage')}
        appearance={{
          label: 'Appearance',
          value: appearance,
          choices: [
            { label: 'System', value: 'system' },
            { label: 'Dark', value: 'dark' },
          ],
        }}
        onAppearance={(value) => {
          setAppearance(value);
          setReceipt(`onAppearance:${value}`);
        }}
        accent={{
          label: 'Accent',
          value: accent,
          choices: [
            { label: 'Blue', value: 'blue' },
            { label: 'Green', value: 'green' },
          ],
        }}
        onAccent={(value) => {
          setAccent(value);
          setReceipt(`onAccent:${value}`);
        }}
        hapticsLabel="Haptics"
        hapticsDescription={null}
        hapticsControl={
          <Switch
            accessibilityLabel="Toggle haptics"
            checked={haptics}
            onCheckedChange={(next) => {
              setHaptics(next);
              setReceipt('onHaptics');
            }}
          />
        }
        logoutLabel="Session"
        logoutControl={
          authenticated ? (
            <Button size="sm" onPress={() => setReceipt('onLogout')}>
              Sign out
            </Button>
          ) : null
        }
      />
      <Text testID="general-receipt">{receipt}</Text>
    </ScrollView>
  );
}
const styles = StyleSheet.create({
  content: { width: '100%', maxWidth: 620, alignSelf: 'center', padding: 20 },
});
