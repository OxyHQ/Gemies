import { NativeModules, Platform, UIManager } from 'react-native';
import { getBloomIslandHost } from './BloomIslandHost';

export interface IslandIntent {
  name: string;
  payload: string;
}

export type IslandComponent = ReturnType<typeof getBloomIslandHost>;
let registered: IslandComponent | undefined;

/** Different installed binaries can include different compiled surfaces behind the same native view. */
export function getGemiesBloomIsland(name: string): IslandComponent | null {
  const native = NativeModules.GemiesBloom;
  const supported = Platform.OS === 'ios'
    ? NativeModules.BloomIslands?.directEventVersion === 1 && NativeModules.BloomIslands.registeredIslands?.includes(name)
    : native?.islandNames?.includes(name) || (name === 'ComposerSuggestions' && native?.composerSuggestionsVersion === 1);
  if (!supported || !UIManager.hasViewManagerConfig('BloomIsland')) return null;
  registered ??= getBloomIslandHost();
  return registered;
}
