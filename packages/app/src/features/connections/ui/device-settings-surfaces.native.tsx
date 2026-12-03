import {
  getGemiesBloomHost,
  getGemiesBloomIsland,
  type IslandComponent,
  type IslandIntent,
} from '@gemies/sdk/bloom-island';
import { toElement } from '@oxy.so/bloom-language/core';
import { useSurfaceFill } from '@oxy.so/bloom/styles';
import { useColorTokens, useTheme } from '@oxy.so/bloom/theme';
import { isValidElement, useMemo, useState, type ReactNode } from 'react';
import { NativeModules, Platform, StyleSheet, View, type NativeSyntheticEvent } from 'react-native';
import type { DevicesOverviewProps, PhoneRow } from './DevicesOverview.bloom';
import type { DeviceDetailsProps } from './DeviceDetails.bloom';

type SlotChild = PhoneRow['icon'];
type SlotSize = { width: number; height: number };
interface SlotRecord {
  key: string;
  node: SlotChild;
  width: number | 'fill' | 'fit';
}
type PutSlot = (
  key: string,
  node: SlotChild,
  width: SlotRecord['width'],
  height?: number,
) => SlotSize & { index: number };

function installed(name: string): IslandComponent | null {
  const options = { measureContent: true, hostContentSlots: true };
  if (Platform.OS === 'android') return getGemiesBloomIsland(name, options);
  return NativeModules.GemieDevicePanels?.panelVersion === 1 ? getGemiesBloomHost(options) : null;
}

function overview(props: DevicesOverviewProps, slot: PutSlot) {
  const { localPhone, otherDevices, placeholder, feedback, onRetry, onConnect, onOpen, ...model } =
    props;
  const phone = ({ id, name, os, icon }: PhoneRow) => ({
    id,
    name,
    os,
    icon: slot(`phone:${id}`, icon, 22, 22),
  });
  return {
    ...model,
    localPhone: localPhone ? phone(localPhone) : null,
    otherDevices: otherDevices.map(phone),
    placeholder: slot('placeholder', placeholder, 'fill'),
    feedback: feedback ? slot('feedback', feedback, 'fill') : null,
  };
}

function details(props: DeviceDetailsProps, slot: PutSlot) {
  const { agents, back, note, feedback, onPermission, onAgent, onDisconnect, ...model } = props;
  return {
    ...model,
    back: slot('back', back, 'fit'),
    note: slot('note', note, 'fill'),
    feedback: feedback ? slot('feedback', feedback, 'fill') : null,
    agents: agents.map(({ id, label, avatar, enabled }) => ({
      id,
      label,
      enabled,
      avatar: slot(`agent:${id}`, avatar, 32, 32),
    })),
  };
}

export function DevicesOverviewSurface(props: DevicesOverviewProps) {
  const Island = installed('DevicesOverview');
  if (!Island) {
    const fallback =
      require('./device-settings-fallback') as typeof import('./device-settings-fallback');
    return <fallback.DevicesOverviewSurface {...props} />;
  }
  return (
    <Panel
      Island={Island}
      name="DevicesOverview"
      project={(slot) => overview(props, slot)}
      intent={(name, value) => {
        if (
          name === 'open' &&
          typeof value === 'string' &&
          [props.localPhone, ...props.otherDevices].some((row) => row?.id === value)
        )
          props.onOpen(value);
        if (name === 'connect' && !props.localPhone && !props.connectDisabled) props.onConnect();
        if (name === 'retry' && props.loadFailed) props.onRetry();
      }}
    />
  );
}

export function DeviceDetailsSurface(props: DeviceDetailsProps) {
  const Island = installed('DeviceDetails');
  if (!Island) {
    const fallback =
      require('./device-settings-fallback') as typeof import('./device-settings-fallback');
    return <fallback.DeviceDetailsSurface {...props} />;
  }
  return (
    <Panel
      Island={Island}
      name="DeviceDetails"
      project={(slot) => details(props, slot)}
      intent={(name, value) => {
        if (name === 'disconnect' && !props.busy) props.onDisconnect();
        if (
          !props.editable ||
          !Array.isArray(value) ||
          value.length !== 2 ||
          typeof value[0] !== 'string' ||
          typeof value[1] !== 'boolean'
        )
          return;
        const [id, enabled] = value;
        if (name === 'permission' && props.permissions.some((row) => row.id === id))
          props.onPermission(id, enabled);
        if (name === 'agent' && props.agents.some((row) => row.id === id))
          props.onAgent(id, enabled);
      }}
    />
  );
}

function Panel({
  Island,
  name,
  project,
  intent,
}: {
  Island: IslandComponent;
  name: string;
  project: (slot: PutSlot) => object;
  intent: (name: string, value: unknown) => void;
}) {
  const [height, setHeight] = useState(0);
  const [sizes, setSizes] = useState<Record<string, SlotSize>>({});
  const { isDark } = useTheme();
  const tokens = useColorTokens(),
    backing = useSurfaceFill();
  const theme = useMemo(() => JSON.stringify({ ...tokens, backing }), [tokens, backing]);
  const slots: SlotRecord[] = [];
  const data = project((key, node, width, fixedHeight) => {
    const index = slots.push({ key, node, width }) - 1;
    return {
      index,
      width: typeof width === 'number' ? width : (sizes[key]?.width ?? 0),
      height: fixedHeight ?? sizes[key]?.height ?? 0,
    };
  });
  return (
    <Island
      island={name}
      testID={`compiled-${name}`}
      collapsable={false}
      measureContent
      hostContentSlots
      props={JSON.stringify(data)}
      themeScheme={isDark ? 'dark' : 'light'}
      themeColors={theme}
      style={{ width: '100%', height }}
      onIslandContentSizeChange={({ nativeEvent }) => {
        if (nativeEvent.width > 0 && Number.isFinite(nativeEvent.height) && nativeEvent.height >= 0)
          setHeight(nativeEvent.height);
      }}
      onIslandEvent={({ nativeEvent }: NativeSyntheticEvent<IslandIntent>) => {
        let value: unknown;
        try {
          value = JSON.parse(nativeEvent.payload);
        } catch {
          return;
        }
        intent(nativeEvent.name, value);
      }}
    >
      {slots.map(({ key, width, node }) => (
        <View
          key={key}
          collapsable={false}
          style={[
            styles.slot,
            width === 'fill'
              ? styles.fill
              : width === 'fit'
                ? styles.fit
                : { width, height: width },
          ]}
          onLayout={
            typeof width === 'number'
              ? undefined
              : ({
                  nativeEvent: {
                    layout: { width: w, height: h },
                  },
                }) => {
                  setSizes((prev) =>
                    prev[key]?.width === w && prev[key]?.height === h
                      ? prev
                      : { ...prev, [key]: { width: w, height: h } },
                  );
                }
          }
        >
          {isValidElement(node) ? node : (toElement(node) as ReactNode)}
        </View>
      ))}
    </Island>
  );
}
const styles = StyleSheet.create({
  slot: { position: 'absolute', top: 0, left: 0 },
  fill: { width: '100%' },
  fit: { alignItems: 'flex-start', maxWidth: '100%' },
});
