import { agentDisplayName } from '@/shared/format/agent-display-name';
import { useAnswer } from '@gemies/sdk/runtime';
import { skip } from '@oxy.so/bloom-data';
import { myAgents } from '@/shared/api/account-data';
import apiClient from '@/shared/api/client';
import type { Agent } from '@/shared/contracts/agents';
import { useTranslation } from '@/shared/i18n/use-translation';
import { SettingsRowsSkeleton } from '@/shared/ui/skeletons';
import { AgentAvatar } from '@oxy.so/bloom/agent-avatar';
import { Button } from '@oxy.so/bloom/button';
import { RiArrowLeftLine } from '@oxy.so/bloom/icons/RiArrowLeftLine';
import { RiSmartphoneLine } from '@oxy.so/bloom/icons/RiSmartphoneLine';
import { confirm } from '@oxy.so/bloom/surfaces';
import {
  DeviceDetailsSurface,
  DevicesOverviewSurface,
} from '@/features/connections/ui/device-settings-surfaces';
import { Muted } from '@oxy.so/bloom/typography';
import { useOxy } from '@oxy.so/services/ui/client';
import { readAgentCharacter } from '@gemies/sdk';
import { useQuery } from '@tanstack/react-query';
import { useEffect, useState } from 'react';
import { AppState, Linking, StyleSheet, View } from 'react-native';
import {
  connectPhone,
  disconnectDevice,
  listDevices,
  onDeviceChange,
  readLocalDevice,
  updateAccess,
} from '@/features/connections/runtime/device-connection';
import {
  describeDevice,
  nativeDevice,
  systemAccess,
} from '@/features/connections/runtime/device-hardware';
import {
  deviceCapabilities,
  type DeviceCapability,
  type DeviceGrants,
  type LocalDevice,
} from '@/features/connections/model/device-types';

const K = 'settings.devices';
function toggle<T>(list: T[], item: T, enabled: boolean) {
  return enabled ? [...new Set([...list, item])] : list.filter((value) => value !== item);
}

export interface DeviceSettingsSource {
  nativeDevice: boolean;
  listDevices: typeof listDevices;
  onDeviceChange?: typeof onDeviceChange;
  describeDevice: typeof describeDevice;
  readLocalDevice: (account: string) => Promise<Omit<LocalDevice, 'credential'> | null>;
  systemAccess: typeof systemAccess;
  connectPhone: typeof connectPhone;
  updateAccess: typeof updateAccess;
  disconnectDevice: typeof disconnectDevice;
}
const phone: DeviceSettingsSource = {
  nativeDevice,
  listDevices,
  onDeviceChange,
  describeDevice,
  readLocalDevice,
  systemAccess,
  connectPhone,
  updateAccess,
  disconnectDevice,
};
export function DevicesSection() {
  const { user, canUsePrivateApi } = useOxy();
  const { value: agents } = useAnswer(myAgents, ...(canUsePrivateApi ? [apiClient] : [skip]));
  return user?.id ? (
    <DeviceSettings key={user.id} account={user.id} agents={agents} source={phone} />
  ) : null;
}
export function DeviceSettings({
  account,
  agents,
  source,
}: {
  account: string;
  agents?: readonly Pick<Agent, '_id' | 'name' | 'handle' | 'color' | 'character'>[];
  source: DeviceSettingsSource;
}) {
  const { t } = useTranslation();
  const {
    nativeDevice,
    listDevices,
    describeDevice,
    readLocalDevice,
    systemAccess,
    connectPhone,
    updateAccess,
    disconnectDevice,
  } = source;
  const [selected, select] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState<'failed' | 'grantFailed' | null>(null);
  const devices = useQuery({
    queryKey: ['devices', account],
    queryFn: () => listDevices(account),
    retry: false,
  });
  const local = useQuery({
    queryKey: ['device-settings', account],
    enabled: nativeDevice,
    queryFn: async () => {
      const saved = await readLocalDevice(account);
      const info = await describeDevice();
      // Public settings only: keep the installation proof in the device keychain.
      return {
        ...info,
        id: saved?.id,
        linked: saved?.linked ?? false,
        agentIds: saved?.agentIds ?? [],
        capabilities: saved?.capabilities ?? [],
      };
    },
  });
  const actual = useQuery({
    queryKey: ['device-system-permissions', account],
    enabled: nativeDevice && !!local.data?.linked,
    queryFn: async () =>
      Object.fromEntries(
        await Promise.all(
          deviceCapabilities.map(
            async (capability) =>
              [capability, await systemAccess(capability).catch(() => false)] as const,
          ),
        ),
      ) as Record<DeviceCapability, boolean>,
  });
  const refreshPermissions = actual.refetch;
  const refreshLocal = local.refetch;
  const refreshDevices = devices.refetch;
  useEffect(() => {
    if (!nativeDevice) return;
    const stop = source.onDeviceChange?.(account, () => {
      void refreshLocal();
    });
    const subscription = AppState.addEventListener('change', (state) => {
      if (state === 'active') {
        void refreshLocal();
        void refreshDevices();
        if (local.data?.linked) void refreshPermissions();
      }
    });
    return () => {
      stop?.();
      subscription.remove();
    };
  }, [
    account,
    source,
    nativeDevice,
    local.data?.linked,
    refreshPermissions,
    refreshLocal,
    refreshDevices,
  ]);
  const device = devices.data?.find((item) => item.id === selected);
  const mine = nativeDevice && !!selected && local.data?.id === selected && local.data.linked;
  const detail = mine ? local.data : device;
  const otherDevices =
    devices.data?.filter((item) => !nativeDevice || item.id !== local.data?.id) ?? [];

  async function change(work: () => Promise<void>) {
    if (busy) return;
    setBusy(true);
    setNotice(null);
    try {
      await work();
    } catch {
      setNotice('failed');
    } finally {
      const reads: Promise<unknown>[] = [devices.refetch()];
      if (nativeDevice) reads.push(local.refetch(), actual.refetch());
      await Promise.all(reads);
      setBusy(false);
    }
  }
  async function updateCapability(capability: DeviceCapability, checked: boolean) {
    if (!mine || !detail) return;
    if (checked && !(await systemAccess(capability, true))) {
      setNotice('grantFailed');
      return;
    }
    await updateAccess(account, {
      agentIds: detail.agentIds,
      capabilities: toggle(detail.capabilities, capability, checked),
    });
  }
  async function remove() {
    if (!detail || !selected) return;
    const accepted = await confirm({
      title: t(`${K}.confirm`, { name: detail.name }),
      description: t(`${K}.confirmInfo`),
      confirmLabel: t(`${K}.disconnect`),
      cancelLabel: t('common.cancel'),
      destructive: true,
    });
    if (accepted)
      await change(async () => {
        await disconnectDevice(account, selected);
        select(null);
      });
  }
  const feedback = notice ? (
    <View style={styles.feedback}>
      <Muted>{t(`${K}.${notice}`)}</Muted>
      {nativeDevice && notice === 'grantFailed' && (
        <Button
          appearance="plain"
          onPress={() => {
            void Linking.openSettings();
          }}
        >
          {t(`${K}.openSettings`)}
        </Button>
      )}
    </View>
  ) : null;

  if (selected && detail) {
    const info = [
      { label: t(`${K}.model`), value: detail.model },
      { label: t(`${K}.os`), value: detail.os },
    ];
    if (device)
      info.push({ label: t(`${K}.seen`), value: new Date(device.lastSeenAt).toLocaleString() });
    return (
      <DeviceDetailsSurface
        {...{
          name: detail.name,
          info,
          permissionsTitle: t(`${K}.permissions`),
          permissions: deviceCapabilities.map((id) => ({
            id,
            label: t(`${K}.${id}`),
            detail: t(`${K}.${id}Info`),
            enabled: detail.capabilities.includes(id) && (!mine || actual.data?.[id] !== false),
          })),
          agentsTitle: t(`${K}.agents`),
          agents: (agents ?? []).map((agent) => ({
            id: agent._id,
            label: agentDisplayName(agent),
            avatar: (
              <AgentAvatar character={readAgentCharacter(agent.character, agent.color)} size={32} />
            ),
            enabled: detail.agentIds.includes(agent._id),
          })),
          noAgents: t(`${K}.noAgents`),
          editable: mine && !busy,
          busy: busy,
          back: (
            <Button
              appearance="plain"
              leadingIcon={RiArrowLeftLine}
              onPress={() => {
                select(null);
                setNotice(null);
              }}
              style={styles.back}
            >
              {t('common.back')}
            </Button>
          ),
          note: <Muted>{t(mine ? K + '.foreground' : K + '.remote')}</Muted>,
          feedback,
          disconnectLabel: t(`${K}.disconnect`),
          onPermission: (id, enabled) => {
            const capability = deviceCapabilities.find((entry) => entry === id);
            if (capability) void change(() => updateCapability(capability, enabled));
          },
          onAgent: (id, enabled) => {
            if (!mine) return;
            void change(async () => {
              const grants: DeviceGrants = {
                agentIds: toggle(detail.agentIds, id, enabled),
                capabilities: detail.capabilities,
              };
              await updateAccess(account, grants);
            });
          },
          onDisconnect: () => {
            void remove();
          },
        }}
      />
    );
  }

  const icon = <RiSmartphoneLine width={22} height={22} />;
  return (
    <DevicesOverviewSurface
      {...{
        thisDevice: t(`${K}.thisDevice`),
        paired: t(`${K}.paired`),
        isNative: nativeDevice,
        localPhone:
          local.data?.linked && local.data.id
            ? { id: local.data.id, name: local.data.name, os: local.data.os, icon }
            : null,
        localLoading: local.isPending,
        connectLabel: t(`${K}.connect`),
        connectDescription: t(`${K}.connectInfo`),
        connectDisabled: busy || local.isError,
        otherDevices: otherDevices.map(({ id, name, os }) => ({ id, name, os, icon })),
        loading: devices.isPending,
        loadFailed: devices.isError,
        loadFailedLabel: t(`${K}.loadFailed`),
        retryLabel: t('common.tryAgain'),
        emptyLabel: t(`${K}.empty`),
        emptyDescription: t(`${K}.emptyInfo`),
        placeholder: <SettingsRowsSkeleton />,
        feedback,
        onOpen: (id) => {
          setNotice(null);
          select(id);
        },
        onConnect: () => {
          void change(async () => {
            const connected = await connectPhone(account);
            select(connected.id);
          });
        },
        onRetry: () => {
          void devices.refetch();
        },
      }}
    />
  );
}
const styles = StyleSheet.create({
  feedback: { gap: 6 },
  back: { alignSelf: 'flex-start' },
});
