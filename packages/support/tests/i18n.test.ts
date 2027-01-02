import { describe, expect, it } from 'vitest';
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

  it('carry the email placeholder exactly where it belongs, and no other', () => {
    for (const locale of SUPPORT_LOCALES) {
      for (const key of KEYS) {
        const placeholders = MESSAGES[locale][key].match(/\{\w+\}/g) ?? [];
        expect(placeholders, `${locale}.${key}`).toEqual(
          key === 'handoffFallback' ? ['{email}'] : [],
        );
      }
    }
  });
});

describe('the AI disclosure (EU AI Act, Article 50)', () => {
  it('says in English that the visitor is talking to an AI assistant, in the banner and the greeting', () => {
    expect(MESSAGES.en.aiNoticeBanner).toMatch(/You are talking to an AI assistant/);
    expect(MESSAGES.en.openingMessage).toMatch(/You are talking to an AI assistant/);
  });

  it('is present, and different, in the banner and the greeting of every locale', () => {
    for (const locale of SUPPORT_LOCALES) {
      const { aiNoticeBanner, openingMessage } = MESSAGES[locale];
      expect(aiNoticeBanner.length, locale).toBeGreaterThan(10);
      expect(openingMessage.length, locale).toBeGreaterThan(aiNoticeBanner.length);
    }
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

  it('knows Arabic is right to left and the others are not', () => {
    expect(SUPPORT_LOCALES.filter(isRtl)).toEqual(['ar']);
  });
});
