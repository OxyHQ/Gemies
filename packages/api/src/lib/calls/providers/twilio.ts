/**
 * Twilio behind {@link CallProvider}: the Programmable Voice REST API for the line, Media Streams
 * for the audio (`../twilio/media-socket.ts`). Nothing about it changed by being put behind the
 * interface: the same requests, the same TwiML, the same callbacks.
 */

import type { ProviderCallOutcome } from '../../../domain/call.js';
import { CallRefusal } from '../../../domain/call.js';
import { CALL_LIMITS } from '../../../domain/call.js';
import { fromProvider } from '../caller-id.js';
import { phoneProvider, type PhoneProvider } from '../twilio/provider.js';
import { mediaStreamUrl, phoneCallTwiml } from '../twilio/twiml.js';
import { refusedProvisioning } from './provisioning.js';
import type { CallProvider, CallUsage, ProviderCallReport } from './types.js';

/** Where Twilio reports a placed call's progress, under the API's public origin. */
export const STATUS_CALLBACK_PATH = '/webhooks/twilio/status';

/** Twilio's statuses that are an end, in our words. Others are progress. */
const OUTCOME_OF_STATUS: Readonly<Record<string, ProviderCallOutcome>> = {
  completed: 'completed',
  busy: 'busy',
  'no-answer': 'no_answer',
  failed: 'failed',
  canceled: 'cancelled',
};

/** Twilio bills whole minutes. */
const minutesOf = (seconds: number) => Math.ceil(seconds / 60);

export function twilioUsage(input: {
  readonly durationSeconds: number;
  readonly providerUsdPerMinute: number | null;
}): CallUsage {
  const seconds = Math.max(0, Math.round(input.durationSeconds));
  return {
    billableSeconds: seconds,
    providerCostUsd:
      input.providerUsdPerMinute === null || seconds === 0
        ? input.providerUsdPerMinute === null
          ? null
          : 0
        : input.providerUsdPerMinute * minutesOf(seconds),
  };
}

/**
 * What Twilio's status callback or `GET Calls/:sid` says, normalised. `status` is Twilio's
 * `CallStatus`; `durationSeconds` its `CallDuration`.
 */
export function normalizeTwilioStatus(
  report: { readonly status: string; readonly durationSeconds: number },
  price: { readonly providerUsdPerMinute: number | null },
): ProviderCallReport {
  const outcome = Object.hasOwn(OUTCOME_OF_STATUS, report.status)
    ? OUTCOME_OF_STATUS[report.status]
    : undefined;
  if (!outcome) return { state: 'in_progress' };
  return {
    state: 'ended',
    outcome,
    usage: twilioUsage({
      durationSeconds: report.durationSeconds,
      providerUsdPerMinute: price.providerUsdPerMinute,
    }),
  };
}

function required(provider: PhoneProvider | null): PhoneProvider {
  if (!provider)
    throw new CallRefusal('not_configured', 'Phone calls are not set up on Gemies yet.');
  return provider;
}

export const twilioCallProvider: CallProvider = {
  id: 'twilio',
  async availability() {
    return phoneProvider() ? 'available' : 'not_configured';
  },
  async estimateCostPerMinute(to, from) {
    return fromProvider(required(phoneProvider()).usdPerMinute(to, from));
  },
  async placeOutbound(input) {
    const provider = required(phoneProvider());
    const { sid } = await fromProvider(
      provider.createCall({
        to: input.to,
        from: input.from,
        twiml: phoneCallTwiml({
          streamUrl: mediaStreamUrl(provider.publicUrl),
          callId: input.callId,
          token: provider.mediaToken(input.callId),
        }),
        statusCallback: `${provider.publicUrl}${STATUS_CALLBACK_PATH}/${input.callId}`,
        ringSeconds: input.ringSeconds,
        maxSeconds: input.maxSeconds,
      }),
    );
    return { providerCallId: sid };
  },
  async hangup(providerCallId) {
    await fromProvider(required(phoneProvider()).hangUp(providerCallId));
  },
  async fetchReport(providerCallId, price) {
    const report = await fromProvider(required(phoneProvider()).getCall(providerCallId));
    return report ? normalizeTwilioStatus(report, price) : null;
  },
  meter: twilioUsage,
  async handleInbound() {
    // Twilio's own-number callbacks answer through the same gate as every other way in
    // (`own-number-channel.ts`); the TwiML for an accepted call is built there.
    return { accept: false, reason: 'not_enabled' };
  },
  provisioning: refusedProvisioning,
};

export { CALL_LIMITS as TWILIO_CALL_LIMITS };
