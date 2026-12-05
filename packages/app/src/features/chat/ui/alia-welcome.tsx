import { useTranslation } from '@/shared/i18n/use-translation';
import { SuggestionStack } from '@oxy.so/bloom/suggestion-stack';
import { useCallback, useMemo, type ReactNode } from 'react';
import { Button } from '@oxy.so/bloom/button';
import { RiCloseLine } from '@oxy.so/bloom/icons/RiCloseLine';
import { TopToolbar } from '@oxy.so/bloom/top-toolbar';
import { useScreenViewport } from '@oxy.so/bloom/screen';
import { ShellTopToolbar } from '@/shared/ui/page-chrome';
import { renderHeading, renderSummary, renderDetail } from './welcome-deck-content';

// Sample feed until the activity and news sources are connected.
const cards = [
  { id: 'compiler', icon: '🟦🟨✅' },
  { id: 'bundle', icon: '📦🔩🟦' },
  { id: 'jurors', icon: '🪪🟨🌐' },
  { id: 'week', icon: '🗓️🪢' },
  { id: 'health', icon: '🫀📗' },
] as const;

type ReadingChange = (reading: boolean) => void;

function AliaWelcome({
  insertDraft,
  onReadingChange,
}: {
  insertDraft: (text: string) => void;
  onReadingChange?: ReadingChange;
}) {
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
  const heading = useCallback(
    () => renderHeading(t('welcome.feed.greeting'), t('welcome.feed.subtitle')),
    [t],
  );
  return (
    <SuggestionStack
      testID="alia-welcome-stack"
      greeting={t('welcome.feed.greeting')}
      subtitle={t('welcome.feed.subtitle')}
      items={items}
      renderHeading={heading}
      renderSummary={renderSummary}
      renderDetail={renderDetail}
      onSelect={onSelect}
      onReadingChange={onReadingChange}
    />
  );
}

export function AliaWelcomeTopToolbar({
  reading,
  actions,
}: {
  reading: boolean;
  actions?: ReactNode;
}) {
  const viewport = useScreenViewport();
  const { t } = useTranslation();
  if (!reading) return <ShellTopToolbar actions={actions} scrim="none" />;
  return (
    <TopToolbar
      onBack={null}
      safeArea={false}
      sticky={false}
      scrim="none"
      leading={
        <Button.Group>
          <Button
            iconOnly
            leadingIcon={RiCloseLine}
            accessibilityLabel={t('common.close')}
            onPress={() => viewport?.scrollTo({ y: 0, animated: true })}
          />
        </Button.Group>
      }
    />
  );
}

export function renderAliaWelcome(
  insertDraft: (text: string) => void,
  onReadingChange?: ReadingChange,
) {
  return <AliaWelcome insertDraft={insertDraft} onReadingChange={onReadingChange} />;
}
