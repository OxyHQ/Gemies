import { SkillImportSource } from '@/features/skills/ui/skill-import-source';
import { ComposerSuggestionsDOMProvider } from '@gemies/sdk/composer-suggestions-provider';
import {
  createBubbleGroupSource,
  MessageBubbleGroupDOMProvider,
} from '@gemies/sdk/message-bubble-group-provider';
import { SettingsDomProvider } from '@/features/settings/ui/settings-dom-source';
import type { PropsWithChildren } from 'react';

const views = createBubbleGroupSource(() => import('./bloom-dom-views'));

export function BloomWebViews({ children }: PropsWithChildren) {
  return (
    <SkillImportSource.Provider value={views.load}>
      <ComposerSuggestionsDOMProvider value={views.load}>
        <MessageBubbleGroupDOMProvider value={views}>
          <SettingsDomProvider load={views.load}>{children}</SettingsDomProvider>
        </MessageBubbleGroupDOMProvider>
      </ComposerSuggestionsDOMProvider>
    </SkillImportSource.Provider>
  );
}
