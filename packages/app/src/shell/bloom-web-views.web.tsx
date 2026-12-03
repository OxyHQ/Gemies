import { ComposerSuggestionsDOMProvider } from '@gemies/sdk/composer-suggestions-provider';
import {
  createBubbleGroupSource,
  MessageBubbleGroupDOMProvider,
} from '@gemies/sdk/message-bubble-group-provider';
import { SettingsDomSource } from '@/features/settings/ui/settings-dom-source';
import type { PropsWithChildren } from 'react';

const views = createBubbleGroupSource(() => import('./bloom-dom-views'));

export function BloomWebViews({ children }: PropsWithChildren) {
  return (
    <ComposerSuggestionsDOMProvider value={views.load}>
      <MessageBubbleGroupDOMProvider value={views}>
        <SettingsDomSource.Provider value={views.load}>{children}</SettingsDomSource.Provider>
      </MessageBubbleGroupDOMProvider>
    </ComposerSuggestionsDOMProvider>
  );
}
