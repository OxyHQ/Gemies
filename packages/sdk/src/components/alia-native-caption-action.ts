import type { AliaButtonSuggestion } from '../hooks/useAliaSuggestions';

// The press event echoes the ID of the caption actually on screen. It can arrive
// after the reading queue has advanced or the app has navigated to another screen.
export function suggestionPageID(
  context: string | undefined,
  suggestion: AliaButtonSuggestion,
  page: number,
) {
  return 'prompt:' + JSON.stringify([context ?? null, suggestion, page]);
}

export function pressedSuggestion(
  id: string,
  context: string | undefined,
): AliaButtonSuggestion | undefined {
  if (!id.startsWith('prompt:')) return undefined;
  const [screen, suggestion] = JSON.parse(id.slice(7)) as [
    string | null,
    AliaButtonSuggestion,
    number,
  ];
  return screen === (context ?? null) ? suggestion : undefined;
}
