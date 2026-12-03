import { getGemiesBloomHost, type IslandIntent } from '@gemies/sdk/bloom-island';
import { useCallback, useMemo } from 'react';
import { NativeModules, type NativeSyntheticEvent } from 'react-native';
import { ShelfListFallback, type ShelvesProps } from './catalogue-shelf-fallback';
import { CompiledShelf, type NativeShelfProps } from './catalogue-shelf-native';

function AppleShelf({ sections, dark, themeColors, onShelfAction, style }: NativeShelfProps) {
  const Island = getGemiesBloomHost();
  const props = useMemo(() => JSON.stringify({ sections, dark }), [sections, dark]);
  const intent = useCallback(
    ({ nativeEvent }: NativeSyntheticEvent<IslandIntent>) => {
      const action = nativeEvent.name;
      if (action !== 'open' && action !== 'install' && action !== 'more') return;
      let id: unknown;
      try {
        id = JSON.parse(nativeEvent.payload);
      } catch {
        return;
      }
      if (typeof id === 'string') onShelfAction({ nativeEvent: { action, id } });
    },
    [onShelfAction],
  );
  if (!Island) return null;
  return (
    <Island
      island="GemieSkillShelves"
      props={props}
      themeScheme={dark ? 'dark' : 'light'}
      themeColors={themeColors}
      style={style}
      onIslandEvent={intent}
      measureContent
      onIslandContentSizeChange={({ nativeEvent }) =>
        onShelfAction({
          nativeEvent: { action: 'measure', id: '', height: nativeEvent.height },
        })
      }
    />
  );
}

/** Test the new shelf against the installed app's renderer before changing the default on iOS. */
export function PreviewShelves(props: ShelvesProps) {
  if (NativeModules.GemieSkills?.shelfVersion !== 1 || !getGemiesBloomHost())
    return <ShelfListFallback {...props} />;
  return <CompiledShelf {...props} NativeShelf={AppleShelf} />;
}
