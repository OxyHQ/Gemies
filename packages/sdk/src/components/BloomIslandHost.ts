import { requireNativeComponent } from 'react-native';
import type { NativeProps } from './native-specs/BloomIslandViewNativeComponent';

export function getBloomIslandHost() {
  return requireNativeComponent<NativeProps>('BloomIsland');
}
