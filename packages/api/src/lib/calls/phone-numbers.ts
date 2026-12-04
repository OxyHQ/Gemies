/**
 * Which telephone numbers Gemies will ever ring, for a call or a verification (docs/calls-api.md).
 *
 * It fails closed: a number is allowed only when it is strict E.164, valid, an ordinary fixed line
 * or mobile, and in a listed country. Premium rate, shared cost, toll free, personal and pager
 * numbers are other types; short codes and emergency numbers are not valid E.164 subscriber
 * numbers at all.
 */

import { parsePhoneNumberFromString, type CountryCode } from 'libphonenumber-js/max';

/** The EEA, Switzerland, the United Kingdom, the United States and Canada. */
export const CALLABLE_COUNTRIES: ReadonlySet<CountryCode> = new Set<CountryCode>([
  'AT',
  'BE',
  'BG',
  'CA',
  'CH',
  'CY',
  'CZ',
  'DE',
  'DK',
  'EE',
  'ES',
  'FI',
  'FR',
  'GB',
  'GR',
  'HR',
  'HU',
  'IE',
  'IS',
  'IT',
  'LI',
  'LT',
  'LU',
  'LV',
  'MT',
  'NL',
  'NO',
  'PL',
  'PT',
  'RO',
  'SE',
  'SI',
  'SK',
  'US',
]);

const ORDINARY_TYPES = new Set(['MOBILE', 'FIXED_LINE', 'FIXED_LINE_OR_MOBILE']);

/** `+`, a country code and up to fifteen digits, with nothing else. */
const E164 = /^\+[1-9]\d{7,14}$/;

/** The number as it is dialled, or `null` for one Gemies does not call. */
export function callableNumber(input: string): string | null {
  if (!E164.test(input)) return null;
  const parsed = parsePhoneNumberFromString(input);
  if (!parsed?.isValid() || parsed.number !== input) return null;
  if (!parsed.country || !CALLABLE_COUNTRIES.has(parsed.country)) return null;
  const type = parsed.getType();
  return type !== undefined && ORDINARY_TYPES.has(type) ? input : null;
}
