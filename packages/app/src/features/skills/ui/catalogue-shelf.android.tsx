import { NativeModules, requireNativeComponent } from 'react-native';
import { CompiledShelf, type NativeShelfProps } from './catalogue-shelf-native';
import { ShelfListFallback, type ShelvesProps } from './catalogue-shelf-fallback';

let registered: ReturnType<typeof requireNativeComponent<NativeShelfProps>> | undefined;

export function Shelves(props: ShelvesProps) {
  if (!props.groups.length) return null;
  if (NativeModules.GemiesBloom?.catalogueShelfVersion !== 2)
    return <ShelfListFallback {...props} />;
  registered ??= requireNativeComponent<NativeShelfProps>('GemiesSkillCatalogue');
  return <CompiledShelf {...props} NativeShelf={registered} />;
}
