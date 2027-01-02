import { LocaleProvider, useBloomLocale } from '@oxy.so/bloom/locale';
import { type ReactNode, useMemo } from 'react';
import {
  DEFAULT_LABELS,
  type GemieChatLabels,
  GemieChatLabelsProvider,
  useInheritedLabels,
} from '../lib/labels';
import { languageOf, supportLabels } from '../lib/support-locales';

/**
 * A support chat's words, in the language of the host's page: `labels.locale`, else the one already
 * in reach, else `BloomProvider`'s, else English. Bloom's own words in the dialog follow it too.
 */
export function SupportLabelsProvider({
  labels,
  children,
}: {
  labels?: Partial<GemieChatLabels>;
  children: ReactNode;
}) {
  const inherited = useInheritedLabels();
  const bloomLocale = useBloomLocale();
  const locale = labels?.locale ?? inherited?.locale ?? bloomLocale ?? 'en';
  const value = useMemo(() => {
    const words = supportLabels(locale);
    // What a host set further up still wins; the English that stood in for this language does not.
    const own =
      inherited !== null && languageOf(inherited.locale) === languageOf(locale)
        ? Object.fromEntries(
            Object.entries(inherited).filter(
              ([field, word]) => word !== DEFAULT_LABELS[field as keyof GemieChatLabels],
            ),
          )
        : {};
    return { ...words, ...own, ...labels, locale };
  }, [labels, inherited, locale]);
  return (
    <LocaleProvider locale={locale}>
      <GemieChatLabelsProvider labels={value}>{children}</GemieChatLabelsProvider>
    </LocaleProvider>
  );
}
