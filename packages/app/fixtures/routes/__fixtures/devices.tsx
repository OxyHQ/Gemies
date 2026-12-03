import {
  DeviceSettings,
  type DeviceSettingsSource,
} from '@/features/connections/ui/devices-section';
import type { ConnectedDevice } from '@/features/connections/model/device-types';
import { useTranslation } from '@/shared/i18n/use-translation';
import { PageHeader } from '@oxy.so/bloom/page-header';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { useRouter, useLocalSearchParams, type Href } from 'expo-router';
import { useState } from 'react';
import { ScrollView, StyleSheet, View } from 'react-native';

const agents = [
  {
    _id: 'demo-pepe',
    name: 'Pepe',
    handle: 'pepe',
    color: 'violet',
    character: { preset: 'blue_beret', color: 'violet' },
  },
  {
    _id: 'demo-mira',
    name: 'Mira',
    handle: 'mira',
    color: 'pink',
    character: { preset: 'purple_heart', color: 'pink' },
  },
];
function demoDevices(denyContacts: boolean): DeviceSettingsSource {
  const now = new Date().toISOString();
  const handset = {
    id: 'demo-pixel',
    name: 'Pixel de prueba',
    model: 'Pixel 10 Pro',
    os: 'Android',
    lastSeenAt: now,
    createdAt: now,
  };
  let local: ConnectedDevice | null = { ...handset, agentIds: [], capabilities: [] };
  let tablet: ConnectedDevice | null = {
    ...handset,
    id: 'demo-tablet',
    name: 'iPad',
    model: 'iPad Air',
    os: 'iPadOS',
    agentIds: ['demo-mira'],
    capabilities: ['calendar'],
  };
  return {
    nativeDevice: true,
    describeDevice: async () => handset,
    listDevices: async () => [local, tablet].filter((d) => d !== null),
    readLocalDevice: async () => local && { ...local, linked: true },
    systemAccess: async (capability) => !(denyContacts && capability === 'contacts'),
    connectPhone: async () => {
      local = { ...handset, capabilities: [], agentIds: [] };
      return local;
    },
    updateAccess: async (_account, grants) => {
      local = { ...handset, ...grants };
      return local;
    },
    disconnectDevice: async (_account, id) => {
      if (id === handset.id) local = null;
      else tablet = null;
    },
  };
}
export default function DevicesFixture() {
  const router = useRouter();
  const { t } = useTranslation();
  const [client] = useState(() => new QueryClient());
  const { deny } = useLocalSearchParams<{ deny?: string }>();
  const [source] = useState(() => demoDevices(deny === 'contacts'));
  return (
    <QueryClientProvider client={client}>
      <View style={styles.screen}>
        <PageHeader
          title={t('settings.devices.title')}
          onBack={() =>
            router.canGoBack() ? router.back() : router.replace('/__fixtures/sidebar' as Href)
          }
        />
        <ScrollView contentContainerStyle={styles.content}>
          <DeviceSettings account="fixture-devices" agents={agents} source={source} />
        </ScrollView>
      </View>
    </QueryClientProvider>
  );
}
const styles = StyleSheet.create({
  screen: { flex: 1 },
  content: { width: '100%', maxWidth: 620, alignSelf: 'center', padding: 20 },
});
