import { describe, expect, it } from 'vitest';
import { AI_NOTICE_VERSION, SUPPORT_COPY, supportCopy } from '../../src/lib/support-notice';

const supportNotice = (locale: string, name: string) => supportCopy(locale, name).notice;

/** The languages of Oxy's sites: the disclosure exists whole in each, or it is not shipped. */
const LANGUAGES = [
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

describe('the words a support chat always shows', () => {
  it('is written in every language, each in its own words and naming the gemie', () => {
    expect(Object.keys(SUPPORT_COPY).sort()).toEqual(LANGUAGES);
    for (const words of ['notice', 'talkToPerson'] as const) {
      expect(new Set(Object.values(SUPPORT_COPY).map((copy) => copy[words])).size).toBe(
        LANGUAGES.length,
      );
    }
    for (const language of LANGUAGES) {
      const line = supportNotice(language, 'Oxana');
      expect(line).toContain('Oxana');
      expect(line).not.toContain('{name}');
    }
  });

  it('reads the language of a tag, and English for one it does not have', () => {
    expect(supportNotice('pt-BR', 'Oxana')).toBe(supportNotice('pt', 'Oxana'));
    expect(supportNotice('ZH-Hant', 'Oxana')).toBe(supportNotice('zh', 'Oxana'));
    expect(supportNotice('nl', 'Oxana')).toBe(supportNotice('en', 'Oxana'));
    expect(supportNotice('constructor', 'Oxana')).toBe(supportNotice('en', 'Oxana'));
  });

  it('has a version the API accepts', () => {
    expect(AI_NOTICE_VERSION).toMatch(/^[A-Za-z0-9._-]{1,40}$/);
  });

  it('writes a name as it is', () => {
    expect(supportNotice('en', '$& Co')).toContain('$& Co');
  });
});
