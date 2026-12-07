/**
 * What a client is told about a gemie's phone (`GET /calls/phone/:gemieId`): the line, the credit,
 * the plan's allowance and the owner's limit, in the words the app shows. Mirrored by
 * `@gemies/sdk/calls` (`call-contract.test.ts`).
 *
 * The product calls it the gemie's phone: "Gemie phone credit", "Gemie phone usage", "Gemie phone
 * line (monthly)". Never a number to buy, minutes of telephony, a calling plan or a SIM
 * (`gemie-phone-copy.test.ts`).
 */

export const GEMIE_PHONE_LINE_STATUSES = ['none', 'active', 'paused', 'cancelled'] as const;
export type GemiePhoneLineStatus = (typeof GEMIE_PHONE_LINE_STATUSES)[number];

export interface GemiePhoneRate {
  /** ISO country of the other end. */
  readonly country: string;
  readonly destinationType: 'landline' | 'mobile' | 'inbound';
  /** VAT included, in euros. */
  readonly eurPerMinute: number;
}

export interface GemiePhoneLedgerEntry {
  readonly id: string;
  readonly kind: 'top_up' | 'usage' | 'line_fee' | 'allowance';
  /** Credits added (positive) or spent (negative). */
  readonly credits: number;
  readonly description: string;
  readonly at: string;
}

export interface GemiePhoneState {
  readonly gemieId: string;
  readonly line: {
    readonly phoneNumber: string | null;
    readonly status: GemiePhoneLineStatus;
    /** Paid for until. */
    readonly paidThrough: string | null;
    /** VAT included, in euros a month; null when no price is set for it. */
    readonly monthlyFeeEur: number | null;
    /** The owner's plan includes the line, so there is no fee. */
    readonly feeWaivedByPlan: boolean;
  };
  readonly credit: {
    /** Gemie phone credit free to spend, and set aside by calls in progress. */
    readonly credits: number;
    readonly held: number;
  };
  readonly allowance: {
    /** What the plan includes each month: a fixed number of minutes, 0 when it includes none. */
    readonly includedMinutes: number;
    readonly usedMinutes: number;
    readonly remainingMinutes: number;
    readonly resetsAt: string;
  };
  readonly spendCap: {
    /** The owner's monthly limit on what this gemie's phone draws from its credit; null: none. */
    readonly monthlyCapCredits: number | null;
    readonly spentCredits: number;
  };
  readonly rates: readonly GemiePhoneRate[];
  /** Always false: Gemie phone never places an emergency call. A client shows the notice. */
  readonly emergencyCalls: { readonly supported: false; readonly notice: string };
  readonly ledger: readonly GemiePhoneLedgerEntry[];
}
