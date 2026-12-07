/**
 * Paying for a gemie's phone, as the call flow uses it (docs/calls-api.md, "Paying for a gemie's
 * phone"). The money itself is `db/calls/phoneWalletRepository.ts`; this is what a call does with it:
 *
 * 1. **Before dialling** (`holdForCall`): the price is looked up and checked against the margin
 *    guard, then a few minutes are held, from the plan's monthly allowance first and then from the
 *    gemie's credit, oldest lot first. Not enough, or the owner's monthly limit reached: the call is
 *    refused with a clear error and nothing is dialled.
 * 2. **During the call** (`watchFunds`): the hold is extended before it runs out; when it cannot be,
 *    the gemie says one short sentence and the line is hung up.
 * 3. **After it** (`settleCallHold`): the seconds the line was up are charged at the per-minute
 *    retail rate, prorated by the second; what was held and not used goes back.
 *
 * The voice model's minutes are inside the price of a phone minute, so the person's own credits are
 * not charged for a phone call as well (`phone-session.ts`).
 */

import { getDb } from '../../db/index.js';
import { findCallById, type CallRow } from '../../db/calls/callRepository.js';
import {
  createHold,
  extendHold,
  settleHold,
  type Settlement,
} from '../../db/calls/phoneWalletRepository.js';
import {
  CALL_LIMITS,
  CallRefusal,
  type CallProviderId,
  type DestinationType,
} from '../../domain/call.js';
import {
  HOLD_MINUTES,
  HOLD_RENEW_BEFORE_SECONDS,
  MICROS,
  netOfVat,
  rateKeyOf,
} from '../../domain/phone-billing.js';
import { log } from '../logger.js';
import { getUserEntitlements } from '../plan-access.js';
import { auditCall } from './audit.js';
import { marginContext, reportMarginBreach, sellableRate, type RateRow } from './phone-rates.js';

/** The plan features that say what a plan's gemie phone includes (seeded; docs/calls-api.md). */
export const PHONE_FEATURES = {
  included: 'gemie-phone-included',
  lineFeeWaived: 'gemie-phone-line-fee-waived',
  monthlyMinutes: 'gemie-phone-monthly-minutes',
} as const;

export interface PlanTerms {
  readonly included: boolean;
  readonly lineFeeWaived: boolean;
  /** What the plan includes per month, in seconds: a fixed amount, never open-ended. */
  readonly allowanceSecondsPerPeriod: number;
}

/**
 * What the owner's plan gives each of their gemies' phones. A plan with no such features gives none.
 * It THROWS when the plan cannot be read: guessing "no plan" would charge a line fee the plan
 * waives, or the plan's own minutes to the credit, and neither can be undone.
 */
export async function planTerms(ownerOxyUserId: string): Promise<PlanTerms> {
  const { features } = await getUserEntitlements(ownerOxyUserId);
  const included = features[PHONE_FEATURES.included] === true;
  const minutes = features[PHONE_FEATURES.monthlyMinutes];
  return {
    included,
    lineFeeWaived: included && features[PHONE_FEATURES.lineFeeWaived] === true,
    allowanceSecondsPerPeriod:
      included && typeof minutes === 'number' && Number.isFinite(minutes) && minutes > 0
        ? Math.floor(minutes) * 60
        : 0,
  };
}

/** What a call's `billing` column holds once it is held. */
export type PhoneBilling = {
  readonly kind: 'gemie_phone';
  readonly holdId: string;
  readonly rateId: string;
  /** What the price is called in a lot's snapshot of the rates it was bought at. */
  readonly rateKey: string;
  readonly retailEurMicrosPerMinute: number;
  /** The seconds the hold covers, as it is extended. */
  readonly heldSeconds: number;
};

export const isPhoneBilling = (value: unknown): value is PhoneBilling =>
  typeof value === 'object' &&
  value !== null &&
  (value as { kind?: unknown }).kind === 'gemie_phone' &&
  typeof (value as { holdId?: unknown }).holdId === 'string';

export interface CallHold {
  readonly billing: PhoneBilling;
  readonly rate: RateRow;
}

/** Refuse, or hold: see the module comment. The call's own id keys the hold, so asking twice holds once. */
export async function holdForCall(input: {
  readonly agentId: string;
  readonly ownerOxyUserId: string;
  readonly callId: string;
  readonly provider: CallProviderId;
  readonly country: string;
  readonly destinationType: DestinationType;
}): Promise<CallHold> {
  const rate = await sellableRate(
    {
      kind: 'usage',
      provider: input.provider,
      country: input.country,
      destinationType: input.destinationType,
    },
    { where: 'hold' },
  );
  const terms = await planTerms(input.ownerOxyUserId).catch(() => {
    throw new CallRefusal(
      'provider_error',
      'Gemie phone could not read the plan right now. Try again.',
    );
  });
  const seconds = HOLD_MINUTES * 60;
  const rateKey = rateKeyOf({
    kind: 'usage',
    provider: input.provider,
    country: input.country,
    destinationType: input.destinationType,
  });
  const outcome = await createHold(getDb(), {
    agentId: input.agentId,
    ownerOxyUserId: input.ownerOxyUserId,
    callId: input.callId,
    seconds,
    rateKey,
    retailEurMicrosPerMinute: rate.retailEurMicros,
    allowanceSecondsPerPeriod: terms.allowanceSecondsPerPeriod,
    now: new Date(),
  });
  if (!outcome.ok)
    throw outcome.reason === 'cap'
      ? new CallRefusal(
          'phone_spend_cap_reached',
          'This gemie’s phone has reached the monthly limit you set for it.',
        )
      : new CallRefusal(
          'phone_credit_required',
          'This gemie’s phone credit does not cover that call. Top it up and try again.',
        );
  return {
    rate,
    billing: {
      kind: 'gemie_phone',
      holdId: outcome.holdId,
      rateId: rate.id,
      rateKey,
      retailEurMicrosPerMinute: rate.retailEurMicros,
      heldSeconds: seconds,
    },
  };
}

/** The carrier price per minute the rate was costed with, in USD. */
export const carrierUsdPerMinute = (rate: RateRow): number => rate.costCarrierUsdMicros / MICROS;

export interface MarginCheck {
  readonly ok: boolean;
  readonly netChargedEurMicros: number;
  readonly costEurMicros: number;
}

/**
 * Whether what was charged for the seconds paid from credit covered what they cost, with the margin,
 * from the cost the provider reported when it did (`call.providerCostUsd`: the carrier's own record
 * of the call), else from the stored cost. Never changes a price: a breach is an `error` event.
 */
export async function checkSettlementMargin(
  call: Pick<CallRow, 'id' | 'billableSeconds' | 'providerCostUsd'>,
  rate: RateRow,
  settlement: Pick<Settlement, 'balanceSeconds' | 'chargedEurMicros'>,
): Promise<MarginCheck | null> {
  if (settlement.balanceSeconds <= 0) return null;
  const context = await marginContext();
  if (context.fxUsdToEur === null) return null;
  const seconds = call.billableSeconds ?? settlement.balanceSeconds;
  const share = seconds > 0 ? Math.min(1, settlement.balanceSeconds / seconds) : 1;
  const carrierUsdMicros =
    call.providerCostUsd != null
      ? call.providerCostUsd * MICROS * share
      : (rate.costCarrierUsdMicros * settlement.balanceSeconds) / 60;
  const ownCostUsdMicros =
    ((rate.costPlatformUsdMicros + rate.costVoiceModelUsdMicros) * settlement.balanceSeconds) / 60;
  const costEurMicros = (carrierUsdMicros + ownCostUsdMicros) * context.fxUsdToEur;
  const netChargedEurMicros = netOfVat(settlement.chargedEurMicros, context.vatOf(rate.country));
  const ok = netChargedEurMicros >= costEurMicros * (1 + context.minMargin);
  if (!ok)
    reportMarginBreach(
      rate,
      {
        ok,
        netEurMicros: netChargedEurMicros,
        costEurMicros,
        requiredNetEurMicros: costEurMicros * (1 + context.minMargin),
      },
      { where: `settlement of ${call.id}` },
    );
  return { ok, netChargedEurMicros, costEurMicros };
}

/** Settle a call's hold from the seconds the line was up. Once: a second call changes nothing. */
export async function settleCallHold(
  call: CallRow,
  billing: PhoneBilling,
  billableSeconds: number,
): Promise<Settlement> {
  const terms = await planTerms(call.oxyUserId);
  const settlement = await settleHold(getDb(), {
    holdId: billing.holdId,
    // No call can have been up longer than the line allows (a lost report must not bill a dead call).
    seconds: Math.min(billableSeconds, CALL_LIMITS.phoneMaxDurationMs / 1000),
    rateKey: billing.rateKey,
    retailEurMicrosPerMinute: billing.retailEurMicrosPerMinute,
    allowanceSecondsPerPeriod: terms.allowanceSecondsPerPeriod,
    final: 'settled',
  });
  if (!settlement.settled) return settlement;
  if (settlement.uncollectedEurMicros > 0)
    log.credits.error(
      { event: 'calls.uncollected', callId: call.id, eurMicros: settlement.uncollectedEurMicros },
      'A phone call outran its hold and the credit did not cover the rest',
    );
  await auditCall(call, 'system', 'call.billed', {
    durationSeconds: billableSeconds,
    credits: settlement.creditsCharged,
    priceUsd: call.providerCostUsd ?? undefined,
  });
  return settlement;
}

/** Give a hold back without charging: the call never connected. */
export async function releaseCallHold(billing: PhoneBilling): Promise<void> {
  await settleHold(getDb(), {
    holdId: billing.holdId,
    seconds: 0,
    rateKey: billing.rateKey,
    retailEurMicrosPerMinute: billing.retailEurMicrosPerMinute,
    allowanceSecondsPerPeriod: 0,
    final: 'released',
  });
}

/**
 * Give a hold back after an approval that did not go through, unless the call it is for was placed
 * by a concurrent approval: two taps hold once (the hold is keyed by the call), and the one that
 * lost must not take the winner's hold away.
 */
export async function releaseHoldUnlessPlaced(
  callId: string,
  billing: PhoneBilling,
): Promise<void> {
  const call = await findCallById(getDb(), callId);
  if (call && isPhoneBilling(call.billing) && call.billing.holdId === billing.holdId) return;
  await releaseCallHold(billing);
}

/* ---------------------------- keeping a long call funded ---------------------------- */

const WATCH_INTERVAL_MS = 10_000;
const EXTEND_SECONDS = 2 * 60;

export interface FundedCall {
  /** The call's voice session: asked to say `notice` and hang up when the funds run out. */
  endWithNotice(notice: string): void;
  /** Hang up now: the notice was given and the other end kept talking. */
  end(reason: 'hangup', failure: undefined, endReason: 'credits_exhausted'): Promise<void>;
}

/** After the notice, how long the other end may keep talking before the line is taken down. */
const NOTICE_GRACE_MS = 20_000;

export const FUNDS_RAN_OUT_NOTICE =
  'Tell them briefly that the call has to end now because this gemie’s phone credit has run out, then say goodbye.';
export const CAP_REACHED_NOTICE =
  'Tell them briefly that the call has to end now because this gemie’s phone has reached its monthly limit, then say goodbye.';

/**
 * While a call is up, extend its hold before it runs out. When it cannot be extended the gemie says
 * a short notice and the line goes down. Returns what stops the watch.
 */
export function watchFunds(
  call: CallRow,
  voice: FundedCall,
  now: () => number = Date.now,
): () => void {
  if (!isPhoneBilling(call.billing)) return () => undefined;
  const billing = call.billing;
  const startedAt = now();
  let heldSeconds = billing.heldSeconds;
  let busy = false;
  const timer = setInterval(() => {
    if (busy) return;
    const elapsed = (now() - startedAt) / 1000;
    if (heldSeconds - elapsed > HOLD_RENEW_BEFORE_SECONDS) return;
    busy = true;
    void (async () => {
      const terms = await planTerms(call.oxyUserId);
      const outcome = await extendHold(getDb(), {
        holdId: billing.holdId,
        agentId: call.agentId,
        ownerOxyUserId: call.oxyUserId,
        seconds: EXTEND_SECONDS,
        rateKey: billing.rateKey,
        retailEurMicrosPerMinute: billing.retailEurMicrosPerMinute,
        allowanceSecondsPerPeriod: terms.allowanceSecondsPerPeriod,
      });
      if (outcome.ok) heldSeconds += EXTEND_SECONDS;
      else {
        clearInterval(timer);
        voice.endWithNotice(outcome.reason === 'cap' ? CAP_REACHED_NOTICE : FUNDS_RAN_OUT_NOTICE);
        // The goodbye never waits over somebody's voice: a hard stop makes sure the call ends.
        const hard = setTimeout(
          () => void voice.end('hangup', undefined, 'credits_exhausted').catch(() => undefined),
          NOTICE_GRACE_MS,
        );
        hard.unref?.();
      }
    })()
      .catch((err: unknown) =>
        log.credits.error({ err, callId: call.id }, 'A phone call hold could not be extended'),
      )
      .finally(() => {
        busy = false;
      });
  }, WATCH_INTERVAL_MS);
  timer.unref?.();
  return () => clearInterval(timer);
}
