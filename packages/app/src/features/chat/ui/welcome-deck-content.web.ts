import { WelcomeDetail, WelcomeHeading, WelcomeSummary } from '@gemies/sdk/welcome-deck-dom';
import type { SuggestionStackItem } from '@oxy.so/bloom/suggestion-stack';
import { createElement } from 'react';

export function renderHeading(greeting: string, subtitle: string) {
  return createElement(WelcomeHeading, { greeting, subtitle });
}

export function renderSummary(item: SuggestionStackItem) {
  return createElement(WelcomeSummary, {
    title: item.title,
    preview: item.body,
    ornament: typeof item.icon === 'string' ? item.icon : '',
  });
}

export function renderDetail(item: SuggestionStackItem, select: () => void) {
  return createElement(WelcomeDetail, {
    title: item.title,
    bodyText: item.body,
    ornament: typeof item.icon === 'string' ? item.icon : '',
    actionLabel: item.actionLabel,
    onSelect: select,
  });
}
