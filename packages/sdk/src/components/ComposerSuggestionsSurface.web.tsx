import * as BloomList from '@oxy.so/bloom/list';
import { mixColors, useSurfaceFill } from '@oxy.so/bloom/styles';
import { useTheme } from '@oxy.so/bloom/theme';
import { type ComponentType, useEffect, useLayoutEffect, useRef, useState } from 'react';
import { useComposerSuggestionsDOMLoader } from './ComposerSuggestionsDOMProvider';
import { ComposerSuggestionsFallback } from './ComposerSuggestionsFallback';
import type { ComposerSuggestionsSurfaceProps } from './ComposerSuggestionsSurface.types';

type Surface = ComponentType<ComposerSuggestionsSurfaceProps>;

// SDK hosts can use older Bloom versions that predate its DOM list binding.
type ListBinding = (
  list: HTMLElement,
  options: {
    currentIndex: number;
    selectedFill: string;
    focusRing: string;
  },
) => void;
const { syncDOMListRows } = BloomList as typeof BloomList & { syncDOMListRows?: ListBinding };

export function ComposerSuggestionsSurface(props: ComposerSuggestionsSurfaceProps) {
  const load = useComposerSuggestionsDOMLoader();
  return load && syncDOMListRows ? (
    <WebSuggestions {...props} load={load} syncList={syncDOMListRows} />
  ) : (
    <ComposerSuggestionsFallback {...props} />
  );
}

type Loader = NonNullable<ReturnType<typeof useComposerSuggestionsDOMLoader>>;

function WebSuggestions({
  load,
  syncList,
  ...props
}: ComposerSuggestionsSurfaceProps & { load: Loader; syncList: ListBinding }) {
  const theme = useTheme();
  const surface = useSurfaceFill();
  const panel = useRef<HTMLDivElement>(null);
  const [compiled, setCompiled] = useState<Surface | null>(null);

  useEffect(() => {
    const host = panel.current;
    if (!host) return;
    let mounted = true;
    let ready: Surface | undefined;
    const upgrade = () => {
      if (!mounted || !ready || host.contains(host.ownerDocument.activeElement)) return;
      const view = ready;
      setCompiled(() => view);
      host.removeEventListener('focusout', afterBlur);
    };
    // A slow connection can leave keyboard focus inside the server-rendered
    // list when the code arrives. Keep that node until focus leaves the panel.
    const afterBlur = () => queueMicrotask(upgrade);
    host.addEventListener('focusout', afterBlur);
    load().then(
      ({ ComposerSuggestions }) => {
        ready = ComposerSuggestions;
        upgrade();
      },
      () => {
        // The interactive fallback also covers an unavailable offline chunk.
        host.removeEventListener('focusout', afterBlur);
      },
    );
    return () => {
      mounted = false;
      host.removeEventListener('focusout', afterBlur);
    };
  }, [load]);

  const selectedFill = mixColors(surface, theme.colors.text, theme.isDark ? 0.09 : 0.06);
  useLayoutEffect(() => {
    const list = panel.current?.querySelector<HTMLElement>('[role="list"]');
    if (compiled && list) {
      syncList(list, {
        currentIndex: props.rows.findIndex((row) => row.selected),
        selectedFill,
        focusRing: theme.colors.primary,
      });
    }
  }, [compiled, props.rows, selectedFill, syncList, theme.colors.primary]);

  const style = {
    width: '100%',
    maxWidth: 768,
    alignSelf: 'center',
    color: theme.colors.text,
    '--primary': theme.colors.primary,
    '--foreground': theme.colors.text,
    '--ring': theme.colors.primary,
    '--accent': selectedFill,
  };
  const View = compiled ?? ComposerSuggestionsFallback;
  return (
    <div ref={panel} style={style}>
      <View {...props} />
    </div>
  );
}
