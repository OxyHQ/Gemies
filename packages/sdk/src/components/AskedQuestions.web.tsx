import { useEffect, useState, type ComponentType } from 'react';
import { useComposerSuggestionsDOMLoader } from './ComposerSuggestionsDOMProvider';
import { AskedQuestions as Fallback } from './AskedQuestionsFallback';
import type { AskedQuestion } from '../lib/questions';

export function AskedQuestions({ questions }: { questions: AskedQuestion[] }) {
  const load = useComposerSuggestionsDOMLoader();
  const [Lines, setLines] = useState<ComponentType<{ labels: string[] }>>();
  useEffect(() => {
    if (!load) return;
    let mounted = true;
    void load().then(
      (views) => {
        if (mounted && views.AskedQuestionLines) setLines(() => views.AskedQuestionLines);
      },
      () => {},
    );
    return () => {
      mounted = false;
    };
  }, [load]);
  return Lines ? (
    <Lines labels={questions.map((item) => item.question)} />
  ) : (
    <Fallback questions={questions} />
  );
}
