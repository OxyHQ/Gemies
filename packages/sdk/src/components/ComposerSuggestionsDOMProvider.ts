import { createContext, useContext, type ComponentType } from 'react';
import type { ComposerSuggestionsSurfaceProps } from './ComposerSuggestionsSurface.types';

type SuggestionsLoader = () => Promise<{
  ComposerSuggestions: ComponentType<ComposerSuggestionsSurfaceProps>;
  AskedQuestionLines?: ComponentType<{ labels: string[] }>;
}>;

// Each consuming web app owns its code-splitting boundary. Loading this
// context alone never imports the DOM runtime into a consumer's entry bundle.
const loaderContext = createContext<SuggestionsLoader | null>(null);
export const ComposerSuggestionsDOMProvider = loaderContext.Provider;

export function useComposerSuggestionsDOMLoader() {
  return useContext(loaderContext);
}
