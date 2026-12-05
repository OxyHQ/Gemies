/**
 * Which provider a phone call runs on.
 *
 * LiveKit is the default; a number or a country may name another (data, never environment). The
 * first provider in that order that this deployment has AND that is configured wins, so a
 * deployment without LiveKit's trunks keeps working on Twilio, and one with neither answers
 * `not_configured`.
 */

import { CALL_PROVIDERS, CallRefusal, DEFAULT_CALL_PROVIDER } from '../../../domain/call.js';
import type { CallProviderId } from '../../../domain/call.js';
import { callProviderById } from './registry.js';
import type { CallProvider } from './types.js';

export interface ProviderPreference {
  /** What the number or the country says, most specific first. */
  readonly preferred?: readonly (CallProviderId | null | undefined)[];
}

/** The providers to try, in order, without repeats. */
export function providerOrder(preference: ProviderPreference = {}): CallProviderId[] {
  const order: CallProviderId[] = [];
  for (const id of [...(preference.preferred ?? []), DEFAULT_CALL_PROVIDER, ...CALL_PROVIDERS])
    if (id && !order.includes(id)) order.push(id);
  return order;
}

/** The provider for a new call. `not_configured` when none of them is. */
export async function selectCallProvider(
  preference: ProviderPreference = {},
): Promise<CallProvider> {
  for (const id of providerOrder(preference)) {
    const provider = callProviderById(id);
    if (provider && (await provider.availability()) === 'available') return provider;
  }
  throw new CallRefusal('not_configured', 'Phone calls are not set up on Gemies yet.');
}

/** The provider a call already runs on: its row says which, and an old row is Twilio's. */
export function providerOfCall(call: { readonly provider: CallProviderId | null }): CallProvider {
  const provider = callProviderById(call.provider ?? 'twilio');
  if (!provider)
    throw new CallRefusal('not_configured', 'Phone calls are not set up on Gemies yet.');
  return provider;
}
