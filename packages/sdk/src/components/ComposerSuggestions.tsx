import { useCallback, useMemo } from 'react';
import type { Completion } from '../lib/suggestions';
import type { GemieSuggestion } from '../types';
import { ComposerSuggestionsSurface } from './ComposerSuggestionsSurface';

/** The host keeps the original suggestions, including what selecting a template does. */
export function ComposerSuggestions<T extends GemieSuggestion>({
  completions,
  selected,
  onPick,
}: {
  completions: readonly Completion<T>[];
  selected: number;
  onPick: (suggestion: T) => void;
}) {
  const rows = useMemo(
    () =>
      completions.map(({ suggestion: { id, text }, matchStart, matchEnd }, index) => ({
        id,
        before: text.slice(0, matchStart),
        match: text.slice(matchStart, matchEnd),
        after: text.slice(matchEnd),
        selected: index === selected,
      })),
    [completions, selected],
  );
  const pick = useCallback(
    (id: string) => {
      const row = completions.find(({ suggestion }) => suggestion.id === id);
      if (row) onPick(row.suggestion);
    },
    [completions, onPick],
  );
  return rows.length ? <ComposerSuggestionsSurface rows={rows} onPick={pick} /> : null;
}
