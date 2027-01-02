import { describe, expect, it } from 'vitest';
import { spanishCopy } from '../../src/lib/copy';
import { COPY_EN } from '../../src/lib/copy-en';
import { COPY_ES } from '../../src/lib/copy-es';
import { DEFAULT_LABELS, type GemieChatLabels } from '../../src/lib/labels';
import { SPANISH_LABELS } from '../../src/lib/labels-es';
import { greetingLines } from '../../src/lib/greeting';
import { SUPPORT_LOCALES, supportLabels } from '../../src/lib/support-locales';
import { SUPPORT_KEYS, SUPPORT_LABELS } from '../../src/lib/support-locales/types';
import { SUPPORT_COPY } from '../../src/lib/support-notice';

const LANGUAGES = Object.keys(SUPPORT_LOCALES);

/** Words a language really shares with English. Anything else that reads the same was not translated. */
const SHARED: Readonly<Record<string, readonly string[]>> = {
  fr: ['composerMessage', 'chat.sources', 'thought.sources'],
};
/** A name and nothing else: "Gemie" is the product's word in every language. */
const SHARED_BY_ALL = ['thought.audit.agent'];

const placeholders = (words: string) => (words.match(/\{\{\w+\}\}|%\{\w+\}|\{\w+\}/g) ?? []).sort();

/** A label as its template, so the ones that take a name compare like the rest. */
const template = (labels: Partial<GemieChatLabels>, field: (typeof SUPPORT_LABELS)[number]) => {
  const label = labels[field];
  return typeof label === 'function' ? label('{name}') : (label as string);
};
const ACTIVITY = ['thinking', 'writing', 'tool'] as const;

/** Everything a support chat can say in one language, by name. */
function wordsOf(language: string): Record<string, string> {
  const own = language === 'es' ? SPANISH_LABELS : supportLabels(language);
  const labels: GemieChatLabels = { ...DEFAULT_LABELS, ...own };
  const catalogue =
    language === 'es' ? COPY_ES : (SUPPORT_LOCALES[language]?.copy ?? (COPY_EN as never));
  return {
    ...Object.fromEntries(SUPPORT_LABELS.map((field) => [field, template(labels, field)])),
    ...Object.fromEntries(
      ACTIVITY.flatMap((state) => [
        [`activity.${state}.named`, labels.activity('{name}', state)],
        [`activity.${state}.bare`, labels.activity(null, state)],
      ]),
    ),
    ...Object.fromEntries(SUPPORT_KEYS.map((key) => [key, catalogue[key] as string])),
  };
}
const ENGLISH = wordsOf('en');

describe('the words of a support chat', () => {
  it('exist in the same 15 languages as its AI notice', () => {
    expect([...LANGUAGES, 'en', 'es'].sort()).toEqual(Object.keys(SUPPORT_COPY).sort());
  });

  it('are keys the chat has, in English', () => {
    expect(SUPPORT_KEYS.filter((key) => typeof COPY_EN[key] !== 'string')).toEqual([]);
  });

  it.each([...LANGUAGES, 'es'])('%s has every one, with the same parameters', (language) => {
    const words = wordsOf(language);
    for (const [name, english] of Object.entries(ENGLISH)) {
      expect(words[name]?.trim(), name).toBeTruthy();
      expect(placeholders(words[name] as string), name).toEqual(placeholders(english));
    }
    const table = SUPPORT_LOCALES[language];
    if (table !== undefined) {
      expect(Object.keys(table.labels).sort()).toEqual([...SUPPORT_LABELS].sort());
      expect(Object.keys(table.copy).sort()).toEqual([...SUPPORT_KEYS].sort());
    }
  });

  it.each([...LANGUAGES, 'es'])('%s is a translation, not the English', (language) => {
    const words = wordsOf(language);
    const shared = [...SHARED_BY_ALL, ...(SHARED[language] ?? [])];
    const copied = Object.keys(ENGLISH).filter(
      (name) => !shared.includes(name) && words[name] === ENGLISH[name],
    );
    expect(copied).toEqual([]);
  });

  it.each([...LANGUAGES, 'es', 'en'])(
    '%s greets a person by name on the first of two lines',
    (language) => {
      const [first, rest] = greetingLines(wordsOf(language).greetingNamed as string);
      expect(first).toContain('{name}');
      expect(rest?.length).toBeGreaterThan(3);
    },
  );

  it.each([
    ['ar', /\p{Script=Arabic}/u],
    ['bn', /\p{Script=Bengali}/u],
    ['hi', /\p{Script=Devanagari}/u],
    ['ja', /[\p{Script=Hiragana}\p{Script=Katakana}\p{Script=Han}]/u],
    ['ko', /\p{Script=Hangul}/u],
    ['ru', /\p{Script=Cyrillic}/u],
    ['zh', /\p{Script=Han}/u],
  ])('%s is written in its own script', (language, script) => {
    const foreign = Object.entries(wordsOf(language)).filter(
      ([name, words]) => !SHARED_BY_ALL.includes(name) && !script.test(words),
    );
    expect(foreign).toEqual([]);
  });

  it('reads the language of a tag, and keeps one translator per language', () => {
    expect(supportLabels('pt-BR').t?.('common.close')).toBe('Fechar');
    expect(supportLabels('ZH-Hant')).toBe(supportLabels('zh'));
    expect(supportLabels('de').t?.('chat.turnFailed', { agent: 'Oxana' })).toBe(
      'Oxana kann gerade nicht antworten.',
    );
    expect(supportLabels('fr').greetingNamed?.('$& Co')).toContain('$& Co');
  });

  it('leaves English, Spanish and unknown languages to the chat’s own copy', () => {
    for (const locale of ['en-GB', 'es', 'nl', 'constructor']) {
      expect(supportLabels(locale)).toEqual({});
    }
    expect(spanishCopy('chat.support.messageTooLong')).not.toBe('chat.support.messageTooLong');
  });
});
