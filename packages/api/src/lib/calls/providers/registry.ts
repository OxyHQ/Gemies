/**
 * Which providers this deployment has, and how a call picks one.
 *
 * The providers are code; which one a call uses is data (`selection.ts`). A call records the
 * provider it ran on (`calls.provider`), and every later step (hang up, status, settlement) reads
 * it back from the row, never from the current selection.
 */

import type { CallProviderId } from '../../../domain/call.js';
import type { CallProvider } from './types.js';
import { twilioCallProvider } from './twilio.js';

const PROVIDERS: Partial<Record<CallProviderId, CallProvider>> = {
  twilio: twilioCallProvider,
};

let overrides: Partial<Record<CallProviderId, CallProvider>> | undefined;

/** Register a provider. The LiveKit provider does so when it is imported (`./index.ts`). */
export function registerCallProvider(provider: CallProvider): void {
  PROVIDERS[provider.id] = provider;
}

/** The provider with this id, or `null` when this build has none. */
export function callProviderById(id: CallProviderId): CallProvider | null {
  return overrides?.[id] ?? PROVIDERS[id] ?? null;
}

/** Test seam: replace providers by id; `undefined` restores the real ones. */
export function setCallProvidersForTests(
  providers: Partial<Record<CallProviderId, CallProvider>> | undefined,
): void {
  overrides = providers;
}
