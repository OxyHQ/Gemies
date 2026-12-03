import { usePersonalitySamplePhrase } from '@/features/settings/runtime/use-personality-sample-phrase';
import { useTranslation } from '@/shared/i18n/use-translation';
import {
  PERSONALITY_STYLES,
  PERSONALITY_STYLE_MAP,
  type PersonalityStyleId,
} from '@/features/settings/model/personality-styles';
import { useEffect } from 'react';

/** Keep the selected personality and its streamed example together in one row. */
export function usePersonalityStyleRow(selectedStyle: string) {
  const { t } = useTranslation();
  const { phrase, isStreaming, fetchPhrase } = usePersonalitySamplePhrase();
  const currentStyleId: PersonalityStyleId = PERSONALITY_STYLE_MAP[
    selectedStyle as PersonalityStyleId
  ]
    ? (selectedStyle as PersonalityStyleId)
    : 'alia';

  // A new style fetches its sample phrase.
  useEffect(() => {
    fetchPhrase(currentStyleId);
  }, [currentStyleId, fetchPhrase]);

  return {
    id: 'tone',
    title: t('settings.personalityStyle.title'),
    description: `${phrase || '…'}${isStreaming ? ' |' : ''}`,
    value: currentStyleId,
    choices: PERSONALITY_STYLES.map((style) => ({
      value: style.id,
      label: t(`settings.personalityStyle.styles.${style.id}.name`),
    })),
  };
}
