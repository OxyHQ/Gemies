/**
 * What a gemie's phone costs and how it is paid for (docs/calls-api.md, "Paying for a gemie's
 * phone"): pure arithmetic, so the rules that decide whether a call may be sold, and how it is
 * charged, can be read and tested in one place.
 *
 * ## Money
 *
 * Retail prices are EUR, **VAT-included** (the buyer's price), in micro-euros (1 EUR = 1,000,000).
 * What the margin guard compares is always the amount **net of VAT**. Costs are USD in micro-dollars
 * (what Gemies pays: the voice model, the platform, the carrier) and are converted to EUR with the
 * stored FX rate (`call_fx_rates`); nothing here reads a live rate.
 *
 * ## The ledger
 *
 * Gemie phone credit is the credit a person bought through the credit-pack checkout for one gemie.
 * Each purchase is a **lot** with the price it was bought at; calls consume the oldest lot first.
 * A call's charge is in EUR (the rate times the seconds), converted to credits at the lot's own
 * price, so a pack bought cheaper per credit buys more credits and the same minutes.
 */

export const MICROS = 1_000_000;
/** One cent of a pack's price, in micro-euros. */
export const MICROS_PER_CENT = 10_000;

/** A call is held for this many minutes at first, and the hold is extended before it runs out. */
export const HOLD_MINUTES = 3;
/** The hold is extended once less than this many seconds of it remain. */
export const HOLD_RENEW_BEFORE_SECONDS = 45;
/** How long before a price change takes effect the people who pay it are told. */
export const RATE_CHANGE_NOTICE_DAYS = 30;
/** What `call_settings.min_margin` is when no row says. */
export const DEFAULT_MIN_MARGIN = 1.0;

export interface CostUsdMicros {
  /** The telephony platform (LiveKit). */
  readonly platform: number;
  /** The realtime voice model. */
  readonly voiceModel: number;
  /** The carrier (Telnyx, Plivo, Twilio …). */
  readonly carrier: number;
}

export const totalCostUsdMicros = (cost: CostUsdMicros): number =>
  cost.platform + cost.voiceModel + cost.carrier;

/** The price without VAT: `gross / (1 + vat)`. */
export const netOfVat = (grossMicros: number, vatRate: number): number =>
  grossMicros / (1 + vatRate);

export interface MarginInput {
  /** VAT-included retail, per minute (usage) or per month (line fee). */
  readonly retailGrossEurMicros: number;
  /** The VAT rate that applies, as a fraction (0.21). */
  readonly vatRate: number;
  readonly costUsdMicros: CostUsdMicros;
  /** EUR per USD. */
  readonly fxUsdToEur: number;
  /** 1.0 means the net price must be at least twice the cost. */
  readonly minMargin: number;
}

export interface MarginVerdict {
  readonly ok: boolean;
  readonly netEurMicros: number;
  readonly costEurMicros: number;
  /** The least net price that passes. */
  readonly requiredNetEurMicros: number;
}

/** `retail_net >= cost_in_eur * (1 + min_margin)`. */
export function checkMargin(input: MarginInput): MarginVerdict {
  const netEurMicros = netOfVat(input.retailGrossEurMicros, input.vatRate);
  const costEurMicros = totalCostUsdMicros(input.costUsdMicros) * input.fxUsdToEur;
  const requiredNetEurMicros = costEurMicros * (1 + input.minMargin);
  return {
    ok: netEurMicros >= requiredNetEurMicros,
    netEurMicros,
    costEurMicros,
    requiredNetEurMicros,
  };
}

/** What `seconds` of a line cost at a per-minute retail rate, in micro-euros, rounded up. */
export const chargeEurMicros = (retailEurMicrosPerMinute: number, seconds: number): number =>
  Math.ceil((retailEurMicrosPerMinute * Math.max(0, seconds)) / 60);

/** A lot's price per credit in micro-euros, from the pack's price (euro cents, VAT-included). */
export const microsPerCredit = (amountMinorUnits: number, credits: number): number =>
  Math.max(1, Math.round((amountMinorUnits * MICROS_PER_CENT) / credits));

export interface LotSlice {
  readonly id: string;
  /** Credits still free to take from it. */
  readonly remaining: number;
  readonly microsPerCredit: number;
}

export interface Take {
  readonly lotId: string;
  readonly credits: number;
}

/**
 * Take `eurMicros` from lots, oldest first (the caller orders them), at each lot's own price. Never
 * takes more than a lot has; `shortfallEurMicros` is what no lot could cover. The last credit taken
 * from a lot is rounded up, so the lot is never short-charged.
 */
export function takeFifo(
  lots: readonly LotSlice[],
  eurMicros: number,
): { readonly takes: Take[]; readonly shortfallEurMicros: number } {
  const takes: Take[] = [];
  let left = Math.max(0, Math.ceil(eurMicros));
  for (const lot of lots) {
    if (left <= 0) break;
    if (lot.remaining <= 0) continue;
    const wanted = Math.ceil(left / lot.microsPerCredit);
    const credits = Math.min(wanted, lot.remaining);
    takes.push({ lotId: lot.id, credits });
    left -= credits * lot.microsPerCredit;
  }
  return { takes, shortfallEurMicros: Math.max(0, left) };
}

export interface RatedLot extends LotSlice {
  /** The retail price of a minute of THIS call, as it stood when the lot was bought. */
  readonly ratePerMinuteEurMicros: number;
}

export interface SecondsTake extends Take {
  readonly seconds: number;
  /** What those seconds cost at the lot's own rate. */
  readonly eurMicros: number;
}

/** The key a price is found under in a lot's snapshot of the rates it was bought at. */
export const rateKeyOf = (key: {
  readonly kind: string;
  readonly provider: string;
  readonly country: string;
  readonly destinationType: string | null;
}): string =>
  `${key.kind}:${key.provider}:${key.country.toUpperCase()}:${key.destinationType ?? ''}`;

/**
 * Pay `seconds` of a call from lots, oldest first, each at the rate its own purchase was made at.
 * A lot pays for as many seconds as its credits are worth at its rate; the rest are the next lot's,
 * at the next lot's rate. `shortfallSeconds` is what no lot could pay.
 */
export function takeFifoSeconds(
  lots: readonly RatedLot[],
  seconds: number,
): { readonly takes: SecondsTake[]; readonly shortfallSeconds: number } {
  const takes: SecondsTake[] = [];
  let left = Math.max(0, Math.round(seconds));
  for (const lot of lots) {
    if (left <= 0) break;
    if (lot.remaining <= 0 || lot.ratePerMinuteEurMicros <= 0) continue;
    const valueMicros = lot.remaining * lot.microsPerCredit;
    const capacity = Math.floor((valueMicros * 60) / lot.ratePerMinuteEurMicros);
    const take = Math.min(left, capacity);
    if (take <= 0) continue;
    const eurMicros = chargeEurMicros(lot.ratePerMinuteEurMicros, take);
    const credits = Math.min(lot.remaining, Math.ceil(eurMicros / lot.microsPerCredit));
    takes.push({ lotId: lot.id, credits, seconds: take, eurMicros });
    left -= take;
  }
  return { takes, shortfallSeconds: left };
}

/** How a call's seconds are paid: from the plan's allowance first, then from the lots. */
export function splitSeconds(input: {
  readonly seconds: number;
  readonly allowanceSecondsLeft: number;
}): { readonly fromAllowance: number; readonly fromBalance: number } {
  const seconds = Math.max(0, Math.round(input.seconds));
  const fromAllowance = Math.min(seconds, Math.max(0, input.allowanceSecondsLeft));
  return { fromAllowance, fromBalance: seconds - fromAllowance };
}

/** A line fee that is due: the monthly fee, unless the plan waives it. */
export const lineFeeDue = (input: { readonly waived: boolean; readonly feeEurMicros: number }) =>
  input.waived ? 0 : input.feeEurMicros;

/** The first instant of the calendar month (UTC) `at` is in, and of the next. */
export function periodOf(at: Date): { readonly start: Date; readonly end: Date } {
  const start = new Date(Date.UTC(at.getUTCFullYear(), at.getUTCMonth(), 1));
  const end = new Date(Date.UTC(at.getUTCFullYear(), at.getUTCMonth() + 1, 1));
  return { start, end };
}
