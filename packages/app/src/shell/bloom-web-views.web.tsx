import { SkillWebViewsSource } from '@/features/skills/ui/skill-web-views-source';
import { ComposerSuggestionsDOMProvider } from '@gemies/sdk/composer-suggestions-provider';
import {
  createBubbleGroupSource,
  MessageBubbleGroupDOMProvider,
} from '@gemies/sdk/message-bubble-group-provider';
import type { PropsWithChildren } from 'react';

const views = createBubbleGroupSource(() => import('./compiled/bloom-web-views.web'));

export function BloomWebViews({ children }: PropsWithChildren) {
  return (
    <SkillWebViewsSource.Provider value={views.load}>
      <ComposerSuggestionsDOMProvider value={views.load}>
        <MessageBubbleGroupDOMProvider value={views}>{children}</MessageBubbleGroupDOMProvider>
      </ComposerSuggestionsDOMProvider>
    </SkillWebViewsSource.Provider>
  );
}
