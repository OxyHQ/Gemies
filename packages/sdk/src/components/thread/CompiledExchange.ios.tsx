import type { NativeVectorLoop } from '@oxy.so/bloom/agent-avatar';
import { forwardRef, useCallback, useId, useImperativeHandle, useMemo } from 'react';
import { NativeModules, type NativeSyntheticEvent } from 'react-native';
import { getBloomIslandHost } from '../BloomIslandHost';
import {
  NativeExchange,
  type ExchangeIntent,
  type ExchangeViewportHandle,
  type ExchangeViewportProps,
} from './CompiledExchangeHost';
import type { GemieThreadProps } from './GemieThread';

const Island = getBloomIslandHost();
const Viewport = forwardRef<ExchangeViewportHandle, ExchangeViewportProps>(
  (
    {
      rows,
      portraits,
      labels,
      selectedIds,
      canOpenAuthor,
      reducedMotion,
      initialPosition,
      oldestPageKey,
      dark,
      themeColors,
      onExchangeIntent,
      style,
    },
    ref,
  ) => {
    const viewportId = useId();
    const data = useMemo(
      () =>
        JSON.stringify({
          viewportId,
          rows,
          portraits,
          labels,
          selectedIds,
          canOpenAuthor,
          reducedMotion,
          initialPosition,
          oldestPageKey,
        }),
      [
        viewportId,
        rows,
        portraits,
        labels,
        selectedIds,
        canOpenAuthor,
        reducedMotion,
        initialPosition,
        oldestPageKey,
      ],
    );
    useImperativeHandle(
      ref,
      () => ({
        registerAvatarLoop(key: string, tracks: NativeVectorLoop | null) {
          NativeModules.GemieExchange.registerAvatarLoop(
            viewportId,
            key,
            tracks ? JSON.stringify(tracks) : null,
          );
        },
      }),
      [viewportId],
    );
    const intent = useCallback(
      ({ nativeEvent }: NativeSyntheticEvent<{ name: string; payload: string }>) => {
        let value: ExchangeIntent;
        try {
          value = JSON.parse(nativeEvent.payload) as ExchangeIntent;
        } catch {
          return;
        }
        if (value && typeof value.id === 'string') {
          onExchangeIntent({ nativeEvent: { ...value, name: nativeEvent.name } });
        }
      },
      [onExchangeIntent],
    );
    return (
      <Island
        island="ExchangeViewport"
        props={data}
        themeScheme={dark ? 'dark' : 'light'}
        themeColors={themeColors}
        onIslandEvent={intent}
        style={style}
      />
    );
  },
);

export function NativeExchangeThread(props: GemieThreadProps) {
  return <NativeExchange {...props} Viewport={Viewport} />;
}
