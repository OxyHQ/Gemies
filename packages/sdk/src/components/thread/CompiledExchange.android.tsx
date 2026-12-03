import type { NativeVectorLoop } from '@oxy.so/bloom/agent-avatar';
import { forwardRef, useImperativeHandle, useRef, type ComponentRef } from 'react';
import { findNodeHandle, requireNativeComponent, UIManager } from 'react-native';
import {
  NativeExchange,
  type ExchangeViewportHandle,
  type ExchangeViewportProps,
} from './CompiledExchangeHost';
import type { GemieThreadProps } from './GemieThread';

const Manager = UIManager.hasViewManagerConfig('GemiesExchangeViewport')
  ? requireNativeComponent<ExchangeViewportProps>('GemiesExchangeViewport')
  : null;

const Viewport =
  Manager &&
  forwardRef<ExchangeViewportHandle, ExchangeViewportProps>((props, ref) => {
    const view = useRef<ComponentRef<NonNullable<typeof Manager>>>(null);
    useImperativeHandle(
      ref,
      () => ({
        registerAvatarLoop(key: string, tracks: NativeVectorLoop | null) {
          const tag = findNodeHandle(view.current);
          if (tag != null) {
            const config = UIManager.getViewManagerConfig('GemiesExchangeViewport') as {
              Commands: { registerAvatarLoop: number };
            };
            UIManager.dispatchViewManagerCommand(tag, config.Commands.registerAvatarLoop, [
              { key, tracks },
            ]);
          }
        },
      }),
      [],
    );
    return <Manager ref={view} {...props} />;
  });

export function NativeExchangeThread(props: GemieThreadProps) {
  return <NativeExchange {...props} Viewport={Viewport} />;
}
