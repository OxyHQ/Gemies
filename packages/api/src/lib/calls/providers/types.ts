/**
 * The telephony provider layer (docs/calls-api.md, "Providers").
 *
 * A phone call is ours: its row, its states, the consent, the goodbye, the voice session that
 * speaks. What differs between providers is only how a line is opened, taken down and reported on,
 * and what it cost. {@link CallProvider} is that difference, and nothing else; the service never
 * names Twilio or LiveKit.
 *
 * Providers say what happened in OUR words ({@link ProviderCallReport}, normalised here), so the
 * call service has one place that turns "a provider says X" into a call state.
 */

import type { CallProviderId, ProviderCallOutcome } from '../../../domain/call.js';
import type { Attestation } from '../../../domain/phone-access.js';

/** What a finished call used, as the provider measured it. */
export interface CallUsage {
  /** Seconds the provider counts as the line being up. */
  readonly billableSeconds: number;
  /** What it cost Gemies at the carrier, in USD, or `null` when the provider states none. */
  readonly providerCostUsd: number | null;
}

/** What a provider says about a call, normalised. Only an end carries usage. */
export type ProviderCallReport =
  | { readonly state: 'in_progress' }
  | {
      readonly state: 'ended';
      readonly outcome: ProviderCallOutcome;
      readonly usage: CallUsage;
    };

/** What a provider is told about a call it is asked to report on. */
export interface CallReportContext {
  /** The carrier's price for a minute, as it was read at approval. */
  readonly providerUsdPerMinute: number | null;
  /** When the line was answered and, if it has ended on our side, when. */
  readonly answeredAt: Date | null;
  readonly endedAt: Date | null;
}

export interface PlaceOutboundInput {
  /** Our call id, so a report can be matched back to its row. */
  readonly callId: string;
  /** E.164, already screened (`phone-numbers.ts`). */
  readonly to: string;
  /** E.164: the number the callee sees. */
  readonly from: string;
  readonly ringSeconds: number;
  readonly maxSeconds: number;
}

/** A call that reached one of our numbers. */
export interface InboundCallInput {
  /** E.164 of whoever is calling; `null` when withheld. */
  readonly callerNumber: string | null;
  /** E.164 of the number that was called. */
  readonly calledNumber: string;
  readonly providerCallId: string;
  /** What the carrier vouches for about `callerNumber` on this call (STIR/SHAKEN); absent is not `A`. */
  readonly attestation?: Attestation;
}

/** What to do with an inbound call. The provider turns it into its own answer (TwiML, a room). */
export type InboundDecision =
  | { readonly accept: true; readonly callId: string }
  | {
      readonly accept: false;
      readonly reason: 'unknown_number' | 'not_enabled' | 'busy' | 'no_funds';
    };

/**
 * Numbers are added by hand, in the carrier's console, by somebody allowed to spend: nothing here
 * searches for, buys or releases one (`own-number.test.ts` holds that over every source file). The
 * hooks exist so the day that is decided has a place to land, and until then they refuse.
 */
export interface NumberProvisioning {
  /** Always refuses with `not_enabled`. */
  request(input: { readonly agentId: string; readonly country: string }): Promise<never>;
  /** Always refuses with `not_enabled`. */
  release(input: { readonly agentId: string; readonly phoneNumber: string }): Promise<never>;
}

export type ProviderAvailability = 'available' | 'not_configured';

export interface CallProvider {
  readonly id: CallProviderId;
  /** Whether this deployment can place calls on it at all (credentials, trunks). */
  availability(): Promise<ProviderAvailability>;
  /**
   * What a minute of this call costs Gemies at the carrier in USD, or `null` when it cannot be
   * read. Read at approval; the retail price the person pays is `call_rates`.
   */
  estimateCostPerMinute(to: string, from: string): Promise<number | null>;
  /** Open a line. Returns the provider's id for it. */
  placeOutbound(input: PlaceOutboundInput): Promise<{ providerCallId: string }>;
  /** Take a line down. Safe on one that is already down. */
  hangup(providerCallId: string): Promise<void>;
  /** What the provider says about a call now, or `null` when it holds no such call. */
  fetchReport(providerCallId: string, call: CallReportContext): Promise<ProviderCallReport | null>;
  /** The usage of a call that lasted `durationSeconds`, in this provider's increments. */
  meter(input: {
    readonly durationSeconds: number;
    readonly providerUsdPerMinute: number | null;
  }): CallUsage;
  /** Decide an inbound call to one of our numbers. */
  handleInbound(input: InboundCallInput): Promise<InboundDecision>;
  readonly provisioning: NumberProvisioning;
}
