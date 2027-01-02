import { createCopy } from '../copy';
import { COPY_EN } from '../copy-en';
import type { GemieChatLabels } from '../labels';
import { ar } from './ar';
import { bn } from './bn';
import { ca } from './ca';
import { de } from './de';
import { fr } from './fr';
import { hi } from './hi';
import { id } from './id';
import { it } from './it';
import { ja } from './ja';
import { ko } from './ko';
import { pt } from './pt';
import { ru } from './ru';
import type { SupportLocale } from './types';
import { zh } from './zh';

/**
 * The languages a support chat speaks beside English and Spanish, which are the whole chat's
 * (`copy-en.ts`, `copy-es.ts`, `labels.tsx`, `labels-es.ts`).
 */
export const SUPPORT_LOCALES: Readonly<Record<string, SupportLocale>> = {
  ar,
  bn,
  ca,
  de,
  fr,
  hi,
  id,
  it,
  ja,
  ko,
  pt,
  ru,
  zh,
};

/** The language of a BCP 47 tag: `pt` for `pt-BR`. */
export const languageOf = (locale: string): string =>
  locale.toLowerCase().split(/[-_]/)[0] as string;

const fill = (template: string, name: string): string => template.replace('{name}', () => name);

/** One object per language, so `t` is the same function on every render. */
const made = new Map<string, Partial<GemieChatLabels>>();

/** A support chat's words in the language of `locale`; nothing where the chat's own are used. */
export function supportLabels(locale: string): Partial<GemieChatLabels> {
  const language = languageOf(locale);
  const known = made.get(language);
  if (known !== undefined) return known;
  if (!Object.hasOwn(SUPPORT_LOCALES, language)) return {};
  const { labels, activity, copy } = SUPPORT_LOCALES[language] as SupportLocale;
  const words: Partial<GemieChatLabels> = {
    ...labels,
    placeholder: (name) => fill(labels.placeholder, name),
    greetingNamed: (name) => fill(labels.greetingNamed, name),
    activity: (name, state) => (name ? fill(activity[state].named, name) : activity[state].bare),
    t: createCopy({ ...COPY_EN, ...copy }),
  };
  made.set(language, words);
  return words;
}
