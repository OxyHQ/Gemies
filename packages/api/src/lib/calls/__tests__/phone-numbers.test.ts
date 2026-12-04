import { describe, expect, it } from 'vitest';
import { callableNumber } from '../phone-numbers.js';

describe('the numbers Gemies rings', () => {
  it.each([
    '+34612345678',
    '+34911234567',
    '+12125551234',
    '+353851234567',
    '+33612345678',
    '+4915123456789',
    '+41791234567',
    '+393123456789',
  ])('allows an ordinary landline or mobile: %s', (number) => {
    expect(callableNumber(number)).toBe(number);
  });

  it.each([
    ['a premium rate number', '+34803123456'],
    ['premium rate in the US', '+19005551234'],
    ['premium rate in the UK', '+448712345678'],
    ['premium rate in France', '+33899123456'],
    ['a shared cost number', '+34902123456'],
    ['a toll free number', '+34900123456'],
    ['a personal number', '+447012345678'],
    ['an emergency number', '+34112'],
    ['a short code', '+34011'],
    ['an emergency number without a country', '112'],
    ['a country outside the list', '+18765551234'],
    ['a satellite number', '+870772123456'],
    ['a national format', '612345678'],
    ['spaces', '+34 612 345 678'],
    ['a prefix in place of +', '0034612345678'],
    ['an extension', '+34612345678;ext=1'],
    ['an invalid number', '+447700900123'],
    ['nothing', ''],
  ])('refuses %s', (_label, number) => {
    expect(callableNumber(number)).toBeNull();
  });
});
