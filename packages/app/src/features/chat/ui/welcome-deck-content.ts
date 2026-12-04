import {
  getGemiesBloomIsland,
  type IslandComponent,
  type IslandIntent,
} from '@gemies/sdk/bloom-island';
import { useSurfaceFill } from '@oxy.so/bloom/styles';
import type { SuggestionStackItem } from '@oxy.so/bloom/suggestion-stack';
import { useColorTokens, useTheme } from '@oxy.so/bloom/theme';
import { createElement, useCallback, useMemo, useState } from 'react';
import type { NativeSyntheticEvent } from 'react-native';

type Part = 'heading' | 'summary' | 'detail';
interface Content {
  part: Part;
  title: string;
  bodyText: string;
  ornament: string;
  actionLabel: string;
}

function NativeContent({
  Island,
  content,
  select,
}: {
  Island: IslandComponent;
  content: Content;
  select?: () => void;
}) {
  const [height, setHeight] = useState(0);
  const colors = useColorTokens();
  const { isDark } = useTheme();
  const backing = useSurfaceFill();
  const theme = useMemo(() => JSON.stringify({ ...colors, backing }), [colors, backing]);
  const props = JSON.stringify(content);
  const onSize = useCallback(
    ({ nativeEvent }: NativeSyntheticEvent<{ width: number; height: number }>) => {
      if (nativeEvent.width > 0 && Number.isFinite(nativeEvent.height) && nativeEvent.height >= 0) {
        setHeight(nativeEvent.height);
      }
    },
    [],
  );
  const onEvent = useCallback(
    ({ nativeEvent }: NativeSyntheticEvent<IslandIntent>) => {
      if (nativeEvent.name === 'onSelect') select?.();
    },
    [select],
  );
  return createElement(Island, {
    island: 'WelcomeDeck',
    measureContent: true,
    props,
    themeScheme: isDark ? 'dark' : 'light',
    themeColors: theme,
    onIslandEvent: onEvent,
    onIslandContentSizeChange: onSize,
    collapsable: false,
    style: { width: '100%', height },
  });
}

function part(content: Content, select?: () => void) {
  const Island = getGemiesBloomIsland('WelcomeDeck', { measureContent: true });
  return Island ? createElement(NativeContent, { Island, content, select }) : null;
}

export function renderHeading(greeting: string, subtitle: string) {
  return part({
    part: 'heading',
    title: greeting,
    bodyText: subtitle,
    ornament: '',
    actionLabel: '',
  });
}

function itemContent(kind: Part, item: SuggestionStackItem): Content {
  return {
    part: kind,
    title: item.title,
    bodyText: item.body,
    ornament: typeof item.icon === 'string' ? item.icon : '',
    actionLabel: item.actionLabel,
  };
}

export function renderSummary(item: SuggestionStackItem) {
  return part(itemContent('summary', item));
}

export function renderDetail(item: SuggestionStackItem, select: () => void) {
  return part(itemContent('detail', item), select);
}
