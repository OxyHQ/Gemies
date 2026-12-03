import { NativeModules } from 'react-native';
import { GemieThread, type GemieThreadProps } from './GemieThread';

export function ExchangeThread(props: GemieThreadProps) {
  if (!props.readOnly || NativeModules.GemieExchange?.viewportVersion !== 1)
    return <GemieThread {...props} />;
  const { NativeExchangeThread } =
    require('./CompiledExchange.ios') as typeof import('./CompiledExchange.ios');
  return <NativeExchangeThread {...props} />;
}
