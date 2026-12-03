import { NativeModules, Platform, UIManager } from 'react-native';
import { getBloomIslandHost } from './BloomIslandHost';

export interface IslandIntent {
  name: string;
  payload: string;
}
export type IslandComponent = ReturnType<typeof getBloomIslandHost>;
let registered: IslandComponent | undefined;

/** The installed host advertises the screens and event protocol that it actually supports. */
export function getGemiesBloomIsland(name: string): IslandComponent | null {
  const supported =
    Platform.OS === 'ios'
      ? NativeModules.BloomIslands?.directEventVersion === 1 &&
        NativeModules.BloomIslands.registeredIslands?.includes(name)
      : NativeModules.GemiesBloom?.islandNames?.includes(name) ||
        (name === 'ComposerSuggestions' &&
          NativeModules.GemiesBloom?.composerSuggestionsVersion === 1);
  return supported ? getGemiesBloomHost() : null;
}

/** Host for an app-native extension which separately advertises and registers its compiled view. */
export function getGemiesBloomHost(): IslandComponent | null {
  if (!UIManager.hasViewManagerConfig('BloomIsland')) return null;
  registered ??= getBloomIslandHost();
  return registered;
}
