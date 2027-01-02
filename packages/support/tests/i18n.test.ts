import { describe, expect, it } from 'vitest';
import { DEFAULT_AI_NOTICE_VERSION } from '../src/config';
import {
  isRtl,
  type MessageKey,
  MESSAGES,
  resolveLocale,
  SUPPORT_LOCALES,
  translate,
} from '../src/i18n';

const LOCALES = [
  'ar',
  'bn',
  'ca',
  'de',
  'en',
  'es',
  'fr',
  'hi',
  'id',
  'it',
  'ja',
  'ko',
  'pt',
  'ru',
  'zh',
];
const KEYS = Object.keys(MESSAGES.en) as MessageKey[];

/** A character of the script the locale is written in, for the locales that are not Latin. */
const SCRIPT: Record<string, RegExp> = {
  ar: /\p{Script=Arabic}/u,
  bn: /\p{Script=Bengali}/u,
  hi: /\p{Script=Devanagari}/u,
  ja: /[\p{Script=Hiragana}\p{Script=Katakana}\p{Script=Han}]/u,
  ko: /\p{Script=Hangul}/u,
  ru: /\p{Script=Cyrillic}/u,
  zh: /\p{Script=Han}/u,
};

describe('the 15 site locales', () => {
  it('are exactly the locales of the Oxy sites', () => {
    expect([...SUPPORT_LOCALES]).toEqual(LOCALES);
    expect(Object.keys(MESSAGES).sort()).toEqual([...LOCALES].sort());
  });

  it('have every key, and no key the English one lacks', () => {
    for (const locale of SUPPORT_LOCALES) {
      expect(Object.keys(MESSAGES[locale]).sort(), locale).toEqual([...KEYS].sort());
    }
  });

  it('have a real string for every key', () => {
    const empty = SUPPORT_LOCALES.flatMap((locale) =>
      KEYS.filter((key) => {
        const value = MESSAGES[locale][key];
        return typeof value !== 'string' || value.trim() === '' || /todo|xxx|lorem/i.test(value);
      }).map((key) => `${locale}.${key}`),
    );
    expect(empty).toEqual([]);
  });

  it('never leave English in a translation', () => {
    // Nothing here is a brand name, so no value may equal its English original.
    const untranslated = SUPPORT_LOCALES.filter((l) => l !== 'en').flatMap((locale) =>
      KEYS.filter((key) => MESSAGES[locale][key] === MESSAGES.en[key]).map(
        (key) => `${locale}.${key}`,
      ),
    );
    expect(untranslated).toEqual([]);
  });

  it('are written in their own script', () => {
    for (const [locale, script] of Object.entries(SCRIPT)) {
      for (const key of KEYS) {
        expect(
          script.test(MESSAGES[locale as keyof typeof MESSAGES][key]),
          `${locale}.${key}`,
        ).toBe(true);
      }
    }
  });

  it('carry the email and name placeholders exactly where they belong, and no other', () => {
    // `{name}` is the gemie that answers; the views fill it into every message.
    const named: MessageKey[] = [
      'launcherLabel',
      'aiNoticeBanner',
      'openingMessage',
      'assistantName',
      'typing',
    ];
    for (const locale of SUPPORT_LOCALES) {
      for (const key of KEYS) {
        const placeholders = [...(MESSAGES[locale][key].match(/\{\w+\}/g) ?? [])].sort();
        expect(placeholders, `${locale}.${key}`).toEqual(
          key === 'handoffFallback' ? ['{email}'] : named.includes(key) ? ['{name}'] : [],
        );
      }
    }
  });
});

/** How each language writes "AI": every disclosure below must say it. */
const AI: Record<string, string> = {
  ar: 'اصطناعي',
  bn: 'এআই',
  ca: 'IA',
  de: 'KI',
  en: 'AI',
  es: 'IA',
  fr: 'IA',
  hi: 'एआई',
  id: 'AI',
  it: 'IA',
  ja: 'AI',
  ko: 'AI',
  pt: 'IA',
  ru: 'ИИ',
  zh: 'AI',
};

describe('the AI disclosure (EU AI Act, Article 50)', () => {
  it('says in English that the visitor is talking to a named AI assistant, in the banner and the greeting', () => {
    expect(MESSAGES.en.aiNoticeBanner).toBe(
      'You are talking to {name}, an AI assistant, not a person.',
    );
    expect(MESSAGES.en.openingMessage).toMatch(/I'm \{name\}, an AI assistant/);
  });

  it('names the gemie and says it is an AI, in the banner, the greeting and the speaker label of every locale', () => {
    for (const locale of SUPPORT_LOCALES) {
      const { aiNoticeBanner, openingMessage, assistantName } = MESSAGES[locale];
      for (const text of [aiNoticeBanner, openingMessage, assistantName]) {
        expect(text, locale).toContain('{name}');
        expect(text, locale).toContain(AI[locale]);
      }
      expect(aiNoticeBanner, locale).not.toBe(openingMessage);
    }
  });

  it('is bound to a version of its wording', () => {
    expect(DEFAULT_AI_NOTICE_VERSION).toBe('2027-01-v2');
  });
});

describe('resolveLocale', () => {
  it('matches by primary subtag', () => {
    expect(resolveLocale('pt-BR')).toBe('pt');
    expect(resolveLocale('zh-Hant-TW')).toBe('zh');
    expect(resolveLocale('es_MX')).toBe('es');
    expect(resolveLocale('DE')).toBe('de');
    expect(resolveLocale(' ca ')).toBe('ca');
  });

  it('falls back to English', () => {
    for (const input of ['xx', '', 'klingon', undefined, null, 'nb-NO']) {
      expect(resolveLocale(input)).toBe('en');
    }
  });
});

describe('translate and isRtl', () => {
  it('fills placeholders and leaves unknown ones alone', () => {
    expect(translate('en', 'handoffFallback', { email: 'a@b.co' })).toBe(
      'You can also email us at a@b.co.',
    );
    expect(translate('en', 'handoffFallback', {})).toContain('{email}');
    expect(translate('de', 'send')).toBe('Senden');
  });

  it('fills the gemie name into any message that carries it', () => {
    expect(translate('en', 'typing', { name: 'Oxana' })).toBe('Oxana is writing…');
    expect(translate('es', 'launcherLabel', { name: 'Oxana' })).toBe(
      'Chatea con Oxana, nuestro asistente de IA',
    );
    expect(translate('fr', 'aiNoticeBanner', { name: 'Oxana' })).toContain('Oxana');
    expect(translate('en', 'assistantName', { name: 'Oxana' })).toBe('Oxana (AI)');
  });

  it('knows Arabic is right to left and the others are not', () => {
    expect(SUPPORT_LOCALES.filter(isRtl)).toEqual(['ar']);
  });
});
