import {
  getGemiesBloomHost,
  getGemiesBloomIsland,
  type IslandComponent,
  type IslandIntent,
} from '@gemies/sdk/bloom-island';
import type { Child } from '@oxy.so/bloom-language';
import { toElement } from '@oxy.so/bloom-language/core';
import { useSurfaceFill } from '@oxy.so/bloom/styles';
import { useColorTokens, useTheme } from '@oxy.so/bloom/theme';
import { isValidElement, useMemo, useState, type ReactElement, type ReactNode } from 'react';
import { NativeModules, Platform, StyleSheet, View, type NativeSyntheticEvent } from 'react-native';

type SlotChild = Child | ReactElement;
type SlotSize = { width: number; height: number };
interface SlotRecord {
  key: string;
  node: SlotChild;
  width: number | 'fill' | 'fit';
}
export type PutSlot = (
  key: string,
  node: SlotChild,
  width: SlotRecord['width'],
  height?: number,
) => SlotSize & { index: number };

export function getHostedSettingsPanel(name: string): IslandComponent | null {
  const options = { measureContent: true, hostContentSlots: true };
  if (Platform.OS === 'android') return getGemiesBloomIsland(name, options);
  const module = NativeModules.GemieDevicePanels;
  const supported =
    module?.registeredPanels?.includes(name) ??
    (module?.panelVersion === 1 && (name === 'DevicesOverview' || name === 'DeviceDetails'));
  return supported ? getGemiesBloomHost(options) : null;
}

export function HostedSettingsPanel({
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
