/**
 * What a phone call costs in credits: the telephone minutes at Twilio's price for that number,
 * read when the person approved it. (The gemie's AI minutes are the voice session's own,
 * `lib/voice/credits.ts`.)
 *
 * Credits for the longest call allowed are held at approval and settled once, from the duration
 * Twilio reports; a call that never connected is refunded.
 */

import {
  claimCallBilling,
  releaseCallBilling,
  setCallCreditsCharged,
  type CallRow,
} from '../../db/calls/callRepository.js';
import type { StoredCreditReservation } from '../../db/schema/calls.js';
import { getDb } from '../../db/index.js';
import { CALL_LIMITS } from '../../domain/call.js';
import {
  creditsForCost,
  finalizeFixedCredits,
  refundReservation,
  type CreditReservation,
} from '../credits-manager.js';
import { log } from '../logger.js';
import { reserveBackgroundProductCredits } from '../product-credit-access.js';
import { auditCall } from './audit.js';
import {
  checkSettlementMargin,
  isPhoneBilling,
  settleCallHold,
  type PhoneBilling,
} from './phone-ledger.js';
import { rateById } from './phone-rates.js';

/** Twilio bills whole minutes. */
const minutesOf = (seconds: number) => Math.ceil(seconds / 60);

/** Hold the longest call's telephone cost, or `null` when the balance does not cover it. */
export async function holdPhoneCredits(
  oxyUserId: string,
  usdPerMinute: number,
): Promise<StoredCreditReservation | null> {
  const minutes = minutesOf(CALL_LIMITS.phoneMaxDurationMs / 1000);
  const reservation = await reserveBackgroundProductCredits(
    oxyUserId,
    creditsForCost(usdPerMinute * minutes),
  );
  if (!reservation) return null;
  // A function cannot be stored; settlement reads the allowance again by itself.
  const { refreshProductCreditSnapshot: _refresh, ...stored } = reservation;
  return stored;
}

/** The column is opaque; what is in it is what {@link holdPhoneCredits} put there. */
const reservationOf = (stored: StoredCreditReservation) => stored as unknown as CreditReservation;

export async function releasePhoneCredits(stored: StoredCreditReservation): Promise<void> {
  await refundReservation(reservationOf(stored));
}

/**
 * Settle a gemie-phone call from the seconds its line was up (`phone-ledger.ts`): the plan's
 * allowance first, then the gemie's credit, oldest lot first, prorated by the second.
 */
async function settleGemiePhone(
  call: CallRow,
  billing: PhoneBilling,
  durationSeconds: number,
): Promise<void> {
  const settlement = await settleCallHold(call, billing, durationSeconds);
  if (!settlement.settled) return;
  await setCallCreditsCharged(getDb(), call.id, settlement.creditsCharged);
  const rate = await rateById(getDb(), billing.rateId);
  if (rate) await checkSettlementMargin(call, rate, settlement);
}

/** Settle a call's hold from its duration. Safe to call again: only one call settles it. */
export async function settlePhoneCall(callId: string, durationSeconds: number): Promise<void> {
  const call = await claimCallBilling(getDb(), callId);
  if (!call?.billing) return;
  try {
    if (isPhoneBilling(call.billing))
      return await settleGemiePhone(call, call.billing, durationSeconds);
    const { credits, priceUsd } = await charge(call, reservationOf(call.billing), durationSeconds);
    await setCallCreditsCharged(getDb(), call.id, credits);
    await auditCall(call, 'system', 'call.billed', { durationSeconds, priceUsd, credits });
  } catch (error) {
    await releaseCallBilling(getDb(), callId);
    log.credits.error({ err: error, callId }, 'A phone call could not be settled; it is retried');
  }
}

async function charge(
  call: CallRow,
  reservation: CreditReservation,
  durationSeconds: number,
): Promise<{ credits: number; priceUsd: number }> {
  if (durationSeconds <= 0) {
    await refundReservation(reservation);
    return { credits: 0, priceUsd: 0 };
  }
  const priceUsd = (call.usdPerMinute ?? 0) * minutesOf(durationSeconds);
  const settled = await finalizeFixedCredits(
    reservation,
    creditsForCost(priceUsd, reservation.priceBook),
    'phone-call',
  );
  return { credits: settled.creditsCharged, priceUsd };
}
