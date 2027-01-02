import { describe, expect, it } from 'vitest';
import {
  SUPPORT_MESSAGE_LOCALES,
  SUPPORT_MESSAGES,
  supportMessage,
  supportMessageLocale,
} from '../messages.js';

const SITE_LOCALES = [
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

describe('what the service says itself', () => {
  it('exists in every locale of the Oxy sites, and only those', () => {
    expect([...SUPPORT_MESSAGE_LOCALES].sort()).toEqual(SITE_LOCALES);
    expect(Object.keys(SUPPORT_MESSAGES).sort()).toEqual(SITE_LOCALES);
  });

  it('is complete, and keeps its placeholders, in every locale', () => {
    for (const locale of SUPPORT_MESSAGE_LOCALES) {
      const messages = SUPPORT_MESSAGES[locale];
      expect(messages.offTopic, locale).toContain('{name}');
      expect(messages.busy, locale).toContain('{email}');
      expect(messages.turnLimit, locale).toContain('{email}');
      for (const text of Object.values(messages))
        expect(text.trim().length, locale).toBeGreaterThan(10);
    }
  });

  it('is not English copied into another locale', () => {
    const english = SUPPORT_MESSAGES.en;
    for (const locale of SUPPORT_MESSAGE_LOCALES) {
      if (locale === 'en') continue;
      expect(SUPPORT_MESSAGES[locale].offTopic, locale).not.toBe(english.offTopic);
      expect(SUPPORT_MESSAGES[locale].busy, locale).not.toBe(english.busy);
      expect(SUPPORT_MESSAGES[locale].turnLimit, locale).not.toBe(english.turnLimit);
    }
  });

  it('resolves a locale by its primary subtag and falls back to English', () => {
    expect(supportMessageLocale('pt-BR')).toBe('pt');
    expect(supportMessageLocale('zh_Hant_TW')).toBe('zh');
    expect(supportMessageLocale('xx')).toBe('en');
    expect(supportMessageLocale(undefined)).toBe('en');
  });

  it('names the gemie and the support address in the words', () => {
    const text = supportMessage('busy', 'es', { name: 'Oxana', email: 'support@oxy.so' });
    expect(text).toContain('support@oxy.so');
    expect(text).not.toContain('{email}');
    expect(supportMessage('offTopic', 'ca', { name: 'Oxana', email: 'x@y.z' })).toContain('Oxana');
  });
});
