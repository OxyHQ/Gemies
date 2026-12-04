/**
 * The `own_number` channel: a gemie calling, and being called, on a telephone number of its own.
 *
 * SCAFFOLD, SWITCHED OFF. The channel, the number-per-gemie record (`gemie_call_numbers`) and the
 * callbacks (`routes/twilio-webhooks.ts`) exist; calling does not. {@link OWN_NUMBER_ENABLED} is a
 * constant, not configuration: turning it on is a code change that follows an approved spend
 * (docs/calls-api.md, "A gemie's own number").
 *
 * Nothing here, or anywhere in this API, searches for, buys or provisions a number
 * (`own-number.test.ts` holds that over every source file). A number a gemie has is one a person
 * with the authority to spend bought by hand and recorded.
 */

import { CallRefusal } from '../../domain/call.js';
import type { CallChannelProvider } from './channel.js';

/** The gate. Changing it is the decision to run (and pay for) gemies' own numbers. */
export const OWN_NUMBER_ENABLED: boolean = false;

/** Every way into the channel passes here first. */
export function assertOwnNumberEnabled(): void {
  if (!OWN_NUMBER_ENABLED)
    throw new CallRefusal('not_enabled', 'Gemies do not have their own phone numbers yet.');
}

/** What is still to be written behind the gate: opening it alone must not half-work. */
function unbuilt(): never {
  throw new CallRefusal('not_enabled', 'Calls from a gemie’s own number are not built yet.');
}

export const ownNumberChannel: CallChannelProvider = {
  channel: 'own_number',
  async place() {
    assertOwnNumberEnabled();
    return unbuilt();
  },
  async hangUp() {
    assertOwnNumberEnabled();
    return unbuilt();
  },
};
