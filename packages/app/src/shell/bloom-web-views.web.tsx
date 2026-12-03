import { ComposerSuggestionsDOMProvider } from '@gemies/sdk/composer-suggestions-provider';
import type { PropsWithChildren } from 'react';

const loadSuggestions = () => import('@gemies/sdk/composer-suggestions-dom');

export function BloomWebViews({ children }: PropsWithChildren) {
  return (
    <ComposerSuggestionsDOMProvider value={loadSuggestions}>
      {children}
    </ComposerSuggestionsDOMProvider>
  );
}
