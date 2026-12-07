/**
 * Gemie phone never dials an emergency or service number (docs/calls-api.md, "Emergency calls").
 *
 * A gemie is an AI on somebody's behalf: it cannot say where a person is, cannot be called back by
 * the dispatcher and must never be mistaken for the way to reach help. So a number that is a
 * national emergency or short code for the United States, Spain or Mexico, with or without a
 * country code, a `+`, a `00` or spaces, is refused before anything is proposed or dialled.
 *
 * The numbers are data (`emergency_numbers`, by country, `*` for every country). The list below is a
 * floor in code, so a missing or unreachable table can never let one through.
 */

import { getDb } from '../../db/index.js';
import { emergencyNumbers } from '../../db/schema/calls.js';
import { CallRefusal } from '../../domain/call.js';

/** Never dialled, whatever the table says. */
export const EMERGENCY_FLOOR: readonly string[] = [
  '112',
  '911',
  '999',
  '000',
  '110',
  '119',
  '118',
  '988',
  '933',
  '061',
  '062',
  '080',
  '081',
  '085',
  '088',
  '091',
  '092',
  '060',
  '065',
  '066',
  '068',
  '089',
];

const CACHE_MS = 5 * 60_000;
let cache: { at: number; numbers: ReadonlySet<string> } | null = null;

async function emergencySet(): Promise<ReadonlySet<string>> {
  if (cache && Date.now() - cache.at < CACHE_MS) return cache.numbers;
  const numbers = new Set(EMERGENCY_FLOOR);
  try {
    for (const row of await getDb().select().from(emergencyNumbers)) numbers.add(row.digits);
    cache = { at: Date.now(), numbers };
  } catch {
    // The floor still holds.
  }
  return numbers;
}

/** Forget what was read, so the next check reads the table (tests; after a change to the data). */
export function forgetEmergencyNumbers(): void {
  cache = null;
}

/** The digits a number could be dialled as, shortest first: with a country code, `00` or `0` taken off. */
export function dialledForms(input: string): string[] {
  const digits = input.replace(/\D/g, '');
  const forms = new Set<string>([digits]);
  const withoutExit = digits.startsWith('00') ? digits.slice(2) : digits;
  forms.add(withoutExit);
  // A country code is one to three digits; what is left of an emergency number is at most four.
  for (const base of [digits, withoutExit])
    for (let cc = 1; cc <= 3; cc++)
      if (base.length - cc <= 4 && base.length > cc) forms.add(base.slice(cc));
  // A trunk prefix on a national short code ("0112").
  for (const form of [...forms])
    if (form.length <= 5 && form.startsWith('0') && form.length > 1) forms.add(form.slice(1));
  return [...forms].filter((form) => form.length >= 2 && form.length <= 4);
}

export async function isEmergencyNumber(input: string): Promise<boolean> {
  const numbers = await emergencySet();
  return dialledForms(input).some((form) => numbers.has(form));
}

export const EMERGENCY_NOTICE =
  'Gemie phone does not support emergency calls. For an emergency call 112 (Spain), 911 (United States, Mexico) or your local emergency number yourself.';

/** Refuses with `emergency_number_not_supported`; otherwise returns. */
export async function assertNotEmergency(input: string): Promise<void> {
  if (await isEmergencyNumber(input))
    throw new CallRefusal('emergency_number_not_supported', EMERGENCY_NOTICE);
}
