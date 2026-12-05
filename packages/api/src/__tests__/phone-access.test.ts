import { describe, expect, it } from 'vitest';
import {
  SYSTEM_PHONE_POLICY,
  attestationFromSipAttributes,
  attestationFromTwilio,
  classifyPhoneVisibility,
  decideTrust,
  effectiveVisibility,
  mayHear,
  resolvePhonePolicy,
  takesMessageOnly,
  type PhonePolicy,
} from '../domain/phone-access.js';
import { openingFor } from '../lib/calls/disclosure.js';

const policy = (over: Partial<PhonePolicy> = {}): PhonePolicy => ({
  ...SYSTEM_PHONE_POLICY,
  accessMode: 'mixed',
  trustedNumbersEnabled: true,
  ...over,
});

describe('the system’s own policy is the safest', () => {
  it('is public, with no trusted numbers, no notes about callers and no recording', () => {
    expect(SYSTEM_PHONE_POLICY).toEqual({
      accessMode: 'public',
      trustedNumbersEnabled: false,
      perCallerMemory: false,
      recording: 'off',
    });
    expect(resolvePhonePolicy({})).toEqual(SYSTEM_PHONE_POLICY);
  });
});

describe('phone_access_mode and its siblings inherit: gemie, then group, then owner, then the system', () => {
  const level = (over: object) => ({
    accessMode: null,
    trustedNumbersEnabled: null,
    perCallerMemory: null,
    recording: null,
    ...over,
  });

  it('takes each setting from the nearest level that says it', () => {
    const resolved = resolvePhonePolicy({
      gemie: level({ accessMode: 'owner_only' }),
      group: level({ accessMode: 'mixed', perCallerMemory: true }),
      owner: level({ accessMode: 'public', trustedNumbersEnabled: true, perCallerMemory: false }),
    });
    expect(resolved).toEqual({
      accessMode: 'owner_only',
      trustedNumbersEnabled: true,
      perCallerMemory: true,
      recording: 'off',
    });
  });

  it('lets a gemie say no where its owner said yes', () => {
    expect(
      resolvePhonePolicy({
        gemie: level({ trustedNumbersEnabled: false }),
        owner: level({ trustedNumbersEnabled: true }),
      }).trustedNumbersEnabled,
    ).toBe(false);
  });

  it('falls through a level that says nothing', () => {
    expect(
      resolvePhonePolicy({ gemie: level({}), group: null, owner: level({ accessMode: 'mixed' }) })
        .accessMode,
    ).toBe('mixed');
  });
});

describe('who is cleared in full', () => {
  it('trusted number + attestation A: full', () => {
    expect(decideTrust({ policy: policy(), numberIsTrusted: true, attestation: 'A' })).toEqual({
      clearance: 'full',
      reason: 'trusted_number_attested',
    });
  });

  it.each(['B', 'C', 'none', null, undefined, 'a ', 'AA', ''])(
    'trusted number + attestation %j: public only',
    (attestation) => {
      expect(
        decideTrust({ policy: policy(), numberIsTrusted: true, attestation: attestation as never })
          .clearance,
      ).toBe('public');
    },
  );

  it('an untrusted number, even the owner’s, is public whatever the carrier says', () => {
    expect(decideTrust({ policy: policy(), numberIsTrusted: false, attestation: 'A' })).toEqual({
      clearance: 'public',
      reason: 'not_a_trusted_number',
    });
  });

  it('is public when the owner has not turned trusted numbers on, and in public mode', () => {
    expect(
      decideTrust({
        policy: policy({ trustedNumbersEnabled: false }),
        numberIsTrusted: true,
        attestation: 'A',
      }),
    ).toMatchObject({ clearance: 'public', reason: 'trusted_numbers_off' });
    expect(
      decideTrust({
        policy: policy({ accessMode: 'public' }),
        numberIsTrusted: true,
        attestation: 'A',
      }),
    ).toMatchObject({ clearance: 'public', reason: 'mode_public' });
  });

  it('owner_only serves a stranger only a message, and a cleared caller in full', () => {
    expect(takesMessageOnly(policy({ accessMode: 'owner_only' }), 'public')).toBe(true);
    expect(takesMessageOnly(policy({ accessMode: 'owner_only' }), 'full')).toBe(false);
    expect(takesMessageOnly(policy({ accessMode: 'mixed' }), 'public')).toBe(false);
    expect(takesMessageOnly(policy({ accessMode: 'public' }), 'public')).toBe(false);
  });
});

describe('what a caller may be told, item by item', () => {
  const item = (
    phoneVisibility: 'shareable' | 'private' | 'never_by_phone',
    sensitivity: string | null = null,
  ) => ({
    phoneVisibility,
    sensitivity,
  });

  it('shareable goes to anyone', () => {
    expect(mayHear('public', item('shareable'))).toBe(true);
    expect(mayHear('full', item('shareable'))).toBe(true);
  });

  it('private goes only to a caller cleared in full, never to a stranger', () => {
    expect(mayHear('public', item('private'))).toBe(false);
    expect(mayHear('full', item('private'))).toBe(true);
  });

  it('never_by_phone goes to nobody, not even a cleared caller', () => {
    expect(mayHear('public', item('never_by_phone'))).toBe(false);
    expect(mayHear('full', item('never_by_phone'))).toBe(false);
  });

  it('a special category of personal data is never shareable, whatever it was labelled', () => {
    expect(effectiveVisibility(item('shareable', 'health'))).toBe('private');
    expect(mayHear('public', item('shareable', 'religion'))).toBe(false);
    expect(mayHear('full', item('shareable', 'health'))).toBe(true);
    expect(mayHear('full', item('never_by_phone', 'health'))).toBe(false);
  });

  it('is private by default for everything, so what is unsure is private', () => {
    for (const content of [
      'Lives at 4 Calle Mayor',
      'Has asthma',
      'Pays the rent by card',
      'Her sister’s number is +34 600 000 000',
      'Likes tea',
      'Opening hours are 9 to 5',
      '',
    ])
      expect(classifyPhoneVisibility({ content, type: 'fact', sensitivity: null })).toBe('private');
    expect(
      classifyPhoneVisibility({ content: 'x', type: 'preference', sensitivity: 'health' }),
    ).toBe('private');
  });
});

describe('the carrier’s attestation', () => {
  it('reads A from a LiveKit participant’s mapped headers, and nothing else is A', () => {
    expect(attestationFromSipAttributes({ 'sip.h.p-attestation-indicator': 'A' })).toBe('A');
    expect(attestationFromSipAttributes({ 'sip.h.attestation-info': ' a ' })).toBe('A');
    expect(attestationFromSipAttributes({ 'sip.h.x-telnyx-attestation': 'B' })).toBe('B');
    expect(
      attestationFromSipAttributes({ 'sip.h.identity': 'eyJ…;info=<x>;attest=A;ppt=shaken' }),
    ).toBe('none');
    expect(attestationFromSipAttributes({ 'sip.h.attestation-info': 'attest=C' })).toBe('C');
    expect(attestationFromSipAttributes({})).toBe('none');
    expect(attestationFromSipAttributes({ 'sip.h.p-attestation-indicator': 'verified' })).toBe(
      'none',
    );
  });

  it('reads A from Twilio’s StirVerstat only when the number was validated at level A', () => {
    expect(attestationFromTwilio('TN-Validation-Passed-A')).toBe('A');
    expect(attestationFromTwilio('TN-Validation-Passed-B')).toBe('B');
    expect(attestationFromTwilio('TN-Validation-Passed-C')).toBe('C');
    for (const value of [
      'TN-Validation-Failed-A',
      'No-TN-Validation',
      'tn-validation-passed-a',
      '',
      undefined,
    ])
      expect(attestationFromTwilio(value)).toBe('none');
  });
});

describe('what the gemie says first reflects what is done with the call', () => {
  const base = { direction: 'inbound' as const, gemieName: 'Pepe', person: null };

  it.each([
    [
      'en',
      'This call is transcribed.',
      'This call is transcribed and recorded.',
      'I may keep notes of what you tell me',
    ],
    [
      'es',
      'Esta llamada se transcribe.',
      'Esta llamada se transcribe y se graba.',
      'Puedo guardar notas',
    ],
    [
      'fr',
      'Cet appel est transcrit.',
      'Cet appel est transcrit et enregistré.',
      'Je peux garder des notes',
    ],
    [
      'de',
      'Dieses Gespräch wird transkribiert.',
      'Dieses Gespräch wird transkribiert und aufgezeichnet.',
      'Ich kann mir Notizen',
    ],
  ])(
    'in %s, for every combination of recording and notes',
    (language, transcribed, recorded, remembers) => {
      const say = (flags: { recorded: boolean; storesCallerInfo: boolean }) =>
        openingFor({ ...base, language, ...flags }).disclosure;
      const plain = say({ recorded: false, storesCallerInfo: false });
      expect(plain).toContain(transcribed);
      expect(plain).not.toContain(remembers);
      expect(say({ recorded: true, storesCallerInfo: false })).toContain(recorded);
      const notes = say({ recorded: false, storesCallerInfo: true });
      expect(notes).toContain(remembers);
      expect(notes).toContain(transcribed);
      const both = say({ recorded: true, storesCallerInfo: true });
      expect(both).toContain(recorded);
      expect(both).toContain(remembers);
      // It is an AI in every one of them.
      expect([plain, notes, both].every((text) => text.length > 30)).toBe(true);
    },
  );

  it('says the call is recorded only when it is, and keeps notes only about inbound callers', () => {
    expect(openingFor({ ...base, language: 'en' }).disclosure).not.toMatch(/recorded/);
    expect(
      openingFor({
        ...base,
        direction: 'outbound',
        person: 'Ana',
        language: 'en',
        storesCallerInfo: true,
      }).disclosure,
    ).not.toMatch(/notes/);
  });
});
