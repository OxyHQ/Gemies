import { ComposerSuggestionsDOMProvider } from '@gemies/sdk/composer-suggestions-provider';
import {
  createBubbleGroupSource,
  MessageBubbleGroupDOMProvider,
} from '@gemies/sdk/message-bubble-group-provider';
import type { PropsWithChildren } from 'react';

const views = createBubbleGroupSource(() => import('@gemies/sdk/bloom-web-views'));

export function BloomWebViews({ children }: PropsWithChildren) {
  return (
    <ComposerSuggestionsDOMProvider value={views.load}>
      <MessageBubbleGroupDOMProvider value={views}>{children}</MessageBubbleGroupDOMProvider>
    </ComposerSuggestionsDOMProvider>
  );
}
