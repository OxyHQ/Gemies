import { UIManager } from 'react-native';
import { GemieThread, type GemieThreadProps } from './GemieThread';

/** An older installed binary keeps its original viewport, including after an OTA JS update. */
export function ExchangeThread(props: GemieThreadProps) {
  if (!props.readOnly || !UIManager.hasViewManagerConfig('GemiesExchangeViewport')) {
    return <GemieThread {...props} />;
  }
  const { NativeExchangeThread } =
    require('./CompiledExchange.android') as typeof import('./CompiledExchange.android');
  return <NativeExchangeThread {...props} />;
}
