import { describe, expect, it } from 'vitest';
import {
  askConsent,
  CONSENT_TEXT,
  CONSENT_VERSION,
  consentActive,
  grantConsent,
  revokeConsent,
} from '../consent.js';

const io = (answer: string | null) => {
  const lines: string[] = [];
  return { lines, io: { print: (line: string) => lines.push(line), ask: async () => answer } };
};

describe('consent', () => {
  it('has the version the API mirrors', () => {
    expect(CONSENT_VERSION).toBe('2026-12-03.1');
  });

  it('is active only for the current version and until revoked', () => {
    const granted = grantConsent(new Date('2026-12-03T10:00:00Z'));
    expect(granted).toEqual({ version: CONSENT_VERSION, acceptedAt: '2026-12-03T10:00:00.000Z' });
    expect(consentActive(granted)).toBe(true);
    expect(consentActive(revokeConsent(granted))).toBe(false);
    expect(consentActive({ ...granted, version: 'older' })).toBe(false);
    expect(consentActive(undefined)).toBe(false);
    expect(revokeConsent(undefined)).toBeUndefined();
  });

  it('says in plain words what runs, whose turns, that it is nothing else, and how to revoke', () => {
    expect(CONSENT_TEXT).toMatch(/your own ChatGPT plan will answer your own Gemies turns/);
    expect(CONSENT_TEXT).toMatch(/Only your own one-to-one chat turns/);
    expect(CONSENT_TEXT).toMatch(/gemies consent --revoke/);
    expect(CONSENT_TEXT).toMatch(/Gemies Settings/);
  });

  it('is a yes only for an explicit y or yes; anything else, and no terminal, is a no', async () => {
    for (const answer of ['y', 'Y', 'yes', ' YES '])
      expect(await askConsent(io(answer).io)).toBe(true);
    for (const answer of ['', 'n', 'no', 'yep', 'sure', 'ok'])
      expect(await askConsent(io(answer).io)).toBe(false);
    const nobody = io(null);
    expect(await askConsent(nobody.io)).toBe(false);
    expect(nobody.lines.join('\n')).toMatch(/No terminal to ask in/);
  });
});
