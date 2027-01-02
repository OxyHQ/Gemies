import { SuggestionStack } from '@oxy.so/bloom/suggestion-stack';
import { useCallback, useLayoutEffect, useRef } from 'react';
import { greetingLines } from '../lib/greeting';
import type { GemieWelcomeCard } from '../types';
import type { AskWelcomeProps } from './ask-session';

/** Bloom owns reading, folding and the Screen's one scroll position above the composer. */
export function GemieAskWelcomeCards({
  cards,
  greeting,
  subtitle,
  footer,
  disabled,
  insertDraft,
  focusDraft,
}: AskWelcomeProps & {
  cards: readonly GemieWelcomeCard[];
  insertDraft: (prompt: string) => boolean;
}) {
  // The stack remains readable while editing. A late activation from a covered or unmounted
  // sheet must never reach the composer, even if it was empty at the time of the press.
  const active = useRef(false);
  useLayoutEffect(() => {
    active.current = !disabled;
    return () => {
      active.current = false;
    };
  }, [disabled]);
  const select = useCallback(
    (id: string) => {
      if (!active.current) return;
      const card = cards.find((item) => item.id === id);
      if (card && insertDraft(card.prompt)) focusDraft();
    },
    [cards, insertDraft, focusDraft],
  );
  const [title, second] = subtitle === undefined ? greetingLines(greeting) : [greeting, subtitle];
  return (
    <SuggestionStack
      testID="gemie-ask-welcome"
      greeting={title}
      subtitle={second}
      items={cards}
      onSelect={select}
      actionDisabled={disabled}
      footer={footer}
    />
  );
}
