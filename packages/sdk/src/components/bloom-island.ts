import { NativeModules, Platform, UIManager } from 'react-native';
import { getBloomIslandHost } from './BloomIslandHost';

export interface IslandIntent {
  name: string;
  payload: string;
}
export type IslandComponent = ReturnType<typeof getBloomIslandHost>;
let registered: IslandComponent | undefined;
interface HostOptions {
  measureContent?: boolean;
  sizeToContent?: boolean;
  hostContentSlots?: boolean;
}
interface IslandViewManagerConfig {
  Constants?: {
    islandContentSizeVersion?: number;
    intrinsicHeightVersion?: number;
    hostContentSlotsVersion?: number;
  };
}

/** The installed host advertises the screens and event protocol that it actually supports. */
export function getGemiesBloomIsland(name: string, options?: HostOptions): IslandComponent | null {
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
export function getGemiesBloomHost(options?: HostOptions): IslandComponent | null {
  if (!UIManager.hasViewManagerConfig('BloomIsland')) return null;
  if (options?.measureContent || options?.sizeToContent || options?.hostContentSlots) {
    const capabilities =
      Platform.OS === 'ios'
        ? NativeModules.BloomIslands
        : (UIManager.getViewManagerConfig('BloomIsland') as IslandViewManagerConfig | undefined)
            ?.Constants;
    if (options.sizeToContent && capabilities?.intrinsicHeightVersion !== 1) return null;
    if (options.measureContent && capabilities?.islandContentSizeVersion !== 1) return null;
    if (options.hostContentSlots && capabilities?.hostContentSlotsVersion !== 1) return null;
  }
  registered ??= getBloomIslandHost();
  return registered;
}
