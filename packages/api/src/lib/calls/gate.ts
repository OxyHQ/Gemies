/**
 * Whether phone calls are switched on for a country (docs/calls-api.md, "Switching a country on").
 *
 * The setting is a row, `call_countries.pstn_enabled`, and it is **false for every country** until
 * somebody turns it on. Without a row the answer is no. A rollout switch, not configuration: the
 * code, the metering and the top-ups are ready, and a country goes live with one data change.
 * It gates every phone call in both directions, for everybody.
 */

import { findCallCountry, type CallCountryRow } from '../../db/calls/sipRepository.js';
import { getDb } from '../../db/index.js';
import { CallRefusal, type CallProviderId } from '../../domain/call.js';

export interface CountryGate {
  readonly enabled: boolean;
  /** The provider the country prefers, when it names one. */
  readonly provider: CallProviderId | null;
}

export async function countryGate(
  country: string | null,
  read: (country: string) => Promise<CallCountryRow | null> = (code) =>
    findCallCountry(getDb(), code),
): Promise<CountryGate> {
  if (!country) return { enabled: false, provider: null };
  const row = await read(country);
  return { enabled: row?.pstnEnabled === true, provider: row?.provider ?? null };
}

/** `pstn_not_enabled` unless the country is on; answers the gate otherwise. */
export async function assertCountryEnabled(
  country: string | null,
  read?: Parameters<typeof countryGate>[1],
): Promise<CountryGate> {
  const gate = await countryGate(country, read);
  if (!gate.enabled)
    throw new CallRefusal(
      'pstn_not_enabled',
      'Gemie phone calls are not available in that country yet.',
    );
  return gate;
}
