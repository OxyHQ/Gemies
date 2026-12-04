import { useColorTokens, useTheme } from '@oxy.so/bloom/theme';
import { createElement, useCallback, useMemo, useState } from 'react';
import type { NativeSyntheticEvent } from 'react-native';
import type { AskedQuestion } from '../lib/questions';
import { AskedQuestions as LegacyQuestions } from './AskedQuestionsFallback';
import { getGemiesBloomIsland, type IslandComponent } from './bloom-island';

interface Props {
  questions: AskedQuestion[];
}

export function AskedQuestions({ questions }: Props) {
  const Island = getGemiesBloomIsland('Questions', { measureContent: true });
  return Island
    ? createElement(QuestionHistory, { Island, questions })
    : createElement(LegacyQuestions, { questions });
}

function QuestionHistory({ Island, questions }: Props & { Island: IslandComponent }) {
  const { isDark } = useTheme();
  const colors = useColorTokens();
  const themeColors = useMemo(() => JSON.stringify(colors), [colors]);
  const props = useMemo(
    () => JSON.stringify({ labels: questions.map((question) => question.question) }),
    [questions],
  );
  const [height, setHeight] = useState(0);
  const measure = useCallback(
    ({ nativeEvent }: NativeSyntheticEvent<{ width: number; height: number }>) => {
      if (nativeEvent.width > 0 && Number.isFinite(nativeEvent.height) && nativeEvent.height >= 0)
        setHeight(nativeEvent.height);
    },
    [],
  );
  return createElement(Island, {
    island: 'Questions',
    props,
    measureContent: true,
    onIslandContentSizeChange: measure,
    themeColors,
    themeScheme: isDark ? 'dark' : 'light',
    style: { width: '100%', height },
  });
}
