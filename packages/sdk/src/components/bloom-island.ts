import {
  NativeModules,
  requireNativeComponent,
  UIManager,
  type NativeSyntheticEvent,
  type ViewProps,
} from 'react-native';

export interface IslandIntent {
  name: string;
  payload: string;
}

interface IslandProps extends ViewProps {
  island: string;
  props: string;
  themeScheme: 'light' | 'dark';
  themeColors: string;
  onIslandEvent: (event: NativeSyntheticEvent<IslandIntent>) => void;
}

export type IslandComponent = ReturnType<typeof requireNativeComponent<IslandProps>>;
let registered: IslandComponent | undefined;

/** Different installed binaries can include different compiled surfaces behind the same native view. */
export function getGemiesBloomIsland(name: string): IslandComponent | null {
  const native = NativeModules.GemiesBloom;
  const supported =
    native?.islandNames?.includes(name) ||
    (name === 'ComposerSuggestions' && native?.composerSuggestionsVersion === 1);
  if (!supported || !UIManager.hasViewManagerConfig('BloomIsland')) return null;
  registered ??= requireNativeComponent<IslandProps>('BloomIsland');
  return registered;
}
