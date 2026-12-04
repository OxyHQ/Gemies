import { useTranslation } from '@/shared/i18n/use-translation';
import { SuggestionStack } from '@oxy.so/bloom/suggestion-stack';
import { useCallback, useMemo } from 'react';

// Sample feed until the activity and news sources are connected.
const cards = [
  { id: 'compiler', icon: '🟦🟨✅' },
  { id: 'bundle', icon: '📦🔩🟦' },
  { id: 'jurors', icon: '🪪🟨🌐' },
  { id: 'week', icon: '🗓️🪢' },
  { id: 'health', icon: '🫀📗' },
] as const;

function AliaWelcome({ insertDraft }: { insertDraft: (text: string) => void }) {
  const { t } = useTranslation();
  const items = useMemo(
    () =>
      cards.map(({ id, icon }) => ({
        id,
        icon,
        title: t(`welcome.feed.${id}.title`),
        body: t(`welcome.feed.${id}.body`),
        actionLabel: t(`welcome.feed.${id}.action`),
      })),
    [t],
  );
  const onSelect = useCallback(
    (id: string) => insertDraft(t(`welcome.feed.${id}.prompt`)),
    [insertDraft, t],
  );
  return (
    <SuggestionStack
      testID="alia-welcome-stack"
      greeting={t('welcome.feed.greeting')}
      subtitle={t('welcome.feed.subtitle')}
      items={items}
      onSelect={onSelect}
    />
  );
}

export function renderAliaWelcome(insertDraft: (text: string) => void) {
  return <AliaWelcome insertDraft={insertDraft} />;
}
