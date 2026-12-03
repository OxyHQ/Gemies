import { NativeModules, Platform, UIManager } from 'react-native';
import { getBloomIslandHost } from './BloomIslandHost';

export interface IslandIntent {
  name: string;
  payload: string;
}
export type IslandComponent = ReturnType<typeof getBloomIslandHost>;
let registered: IslandComponent | undefined;
interface IslandViewManagerConfig {
  Constants?: { islandContentSizeVersion?: number };
}

/** The installed host advertises the screens and event protocol that it actually supports. */
export function getGemiesBloomIsland(
  name: string,
  options?: { measureContent: boolean },
): IslandComponent | null {
  const supported =
    Platform.OS === 'ios'
      ? NativeModules.BloomIslands?.directEventVersion === 1 &&
        NativeModules.BloomIslands.registeredIslands?.includes(name)
      : NativeModules.GemiesBloom?.islandNames?.includes(name) ||
        (name === 'ComposerSuggestions' &&
          NativeModules.GemiesBloom?.composerSuggestionsVersion === 1);
  if (!supported) return null;
  return getGemiesBloomHost(options);
}

/** A separately registered app extension may advertise its own supported view names. */
export function getGemiesBloomHost(options?: { measureContent: boolean }): IslandComponent | null {
  if (!UIManager.hasViewManagerConfig('BloomIsland')) return null;
  if (options?.measureContent) {
    const version =
      Platform.OS === 'ios'
        ? NativeModules.BloomIslands?.islandContentSizeVersion
        : (UIManager.getViewManagerConfig('BloomIsland') as IslandViewManagerConfig | undefined)
            ?.Constants?.islandContentSizeVersion;
    if (version !== 1) return null;
  }
  registered ??= getBloomIslandHost();
  return registered;
}
