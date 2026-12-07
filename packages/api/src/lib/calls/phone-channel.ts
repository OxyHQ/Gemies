/**
 * The `phone` channel: the gemie calls a third party from the person's own verified number
 * (docs/calls-api.md).
 *
 * A gemie only ever PROPOSES. Placing the call takes the person's own approval of that exact
 * number and purpose, through their session, whatever the gemie's approval settings. Twilio then
 * dials, and streams the audio to the gemie's voice session (`twilio/media-socket.ts`).
 */

import { randomUUID } from 'node:crypto';
import {
  approveCall,
  findCall,
  finishCallRow,
  insertCall,
  setCallUsage,
  setProviderCallSid,
  type CallPlacements,
  type CallRow,
} from '../../db/calls/callRepository.js';
import { getDb } from '../../db/index.js';
import {
  CALL_LIMITS,
  CallRefusal,
  isPhoneChannel,
  type CallChannel,
  type CallEndReason,
  type CallStatus,
} from '../../domain/call.js';
import type { CallProvider } from './providers/types.js';
import { log } from '../logger.js';
import { getUserEntitlements } from '../plan-access.js';
import { audit, auditCall } from './audit.js';
import { findNumberOfGemie, listEnabledTrunks } from '../../db/calls/sipRepository.js';
import { assertCallerId, verifiedNumberOf } from './caller-id.js';
import { assertCountryEnabled } from './gate.js';
import type { CallChannelProvider, HangUpBy, PlaceCallInput } from './channel.js';
import { callConversation } from './conversation.js';
import { publishCall } from './events.js';
import { settlePhoneCall } from './phone-billing.js';
import { assertOutboundConsent } from './consent.js';
import { assertNotEmergency } from './emergency.js';
import { lineUsable } from './line-fees.js';
import {
  carrierUsdPerMinute as priceCarrierUsdPerMinute,
  holdForCall,
  releaseHoldUnlessPlaced,
} from './phone-ledger.js';
import { callableNumber, classifyDestination } from './phone-numbers.js';
import { routeOutbound } from './providers/livekit/routing.js';
import { providerOfCall, selectCallProvider } from './providers/selection.js';
import type { ProviderCallReport } from './providers/types.js';

const LANGUAGE = /^[A-Za-z]{2,3}(?:-[A-Za-z0-9]{2,8})*$/;

const notAllowed = () =>
  new CallRefusal(
    'number_not_allowed',
    'Gemies only calls ordinary landline and mobile numbers, in international format, in the countries it serves.',
  );

async function assertPlan(oxyUserId: string): Promise<void> {
  const entitlements = await getUserEntitlements(oxyUserId);
  if (!entitlements.features['voice-mode'])
    throw new CallRefusal('voice_plan_required', 'Their plan has no voice calls.');
}

function admitProposal(placed: CallPlacements): void {
  if (placed.personHour >= CALL_LIMITS.phoneProposalsPerPersonPerHour)
    throw new CallRefusal('rate_limited', 'Too many phone calls proposed. Try again later.');
}

function admitApproval(approved: CallPlacements & { readonly numberDay: number }): void {
  if (
    approved.personHour >= CALL_LIMITS.phoneCallsPerPersonPerHour ||
    approved.personDay >= CALL_LIMITS.phoneCallsPerPersonPerDay ||
    approved.gemieHour >= CALL_LIMITS.phoneCallsPerGemiePerHour ||
    approved.gemieDay >= CALL_LIMITS.phoneCallsPerGemiePerDay ||
    approved.numberDay >= CALL_LIMITS.phoneCallsPerNumberPerDay
  )
    throw new CallRefusal('rate_limited', 'Too many phone calls for now. Try again later.');
}

/** A phone channel's two flavours: the person's own number, or the gemie's. */
type PhoneChannelId = Extract<CallChannel, 'phone' | 'own_number'>;

/**
 * The number the callee sees. On `phone` it is the person's verified number when the provider is
 * Twilio (the only provider that can present it), and a number of ours on the trunk that carries
 * the call when it is LiveKit; on `own_number` it is the gemie's own.
 */
async function numberToCallFrom(
  channel: PhoneChannelId,
  provider: CallProvider,
  input: PlaceCallInput,
  to: string,
): Promise<string> {
  if (channel === 'own_number') {
    const own = await findNumberOfGemie(getDb(), input.agent._id);
    if (!own)
      throw new CallRefusal('not_enabled', 'This gemie does not have a phone number of its own.');
    return own.phoneNumber;
  }
  if (provider.id === 'twilio') {
    const from = await verifiedNumberOf(input.oxyUserId);
    if (!from)
      throw new CallRefusal(
        'caller_id_required',
        'They have not verified a phone number to call from. Ask them to do it in the app first.',
      );
    return from;
  }
  const destination = classifyDestination(to);
  const [trunk] = destination
    ? routeOutbound(await listEnabledTrunks(getDb(), 'outbound'), destination)
    : [];
  const presented = trunk?.numbers[0];
  if (!presented)
    throw new CallRefusal('not_configured', 'No phone number is set up to call from yet.');
  return presented;
}

/** A gemie's number answers and calls only while its line is paid for (`gemie_call_numbers.line_status`). */
export async function assertLineActive(agentId: string): Promise<void> {
  const own = await findNumberOfGemie(getDb(), agentId);
  if (own && !lineUsable(own, new Date()))
    throw new CallRefusal(
      'not_enabled',
      'This gemie’s phone line is not active. Top up its phone credit to bring it back.',
    );
}

async function propose(channel: PhoneChannelId, input: PlaceCallInput): Promise<CallRow> {
  const { oxyUserId, agent } = input;
  // Nothing is asked of a deployment that has no way to place the call.
  await selectCallProvider();
  await assertNotEmergency(input.to?.trim() ?? '');
  const to = callableNumber(input.to?.trim() ?? '');
  if (!to) throw notAllowed();
  const language = input.language?.trim() ?? '';
  if (!LANGUAGE.test(language))
    throw new CallRefusal(
      'invalid_request',
      'Say which language the person you are calling speaks, as a BCP 47 tag like es-ES.',
    );
  await assertPlan(oxyUserId);
  // Phone calls are off for a country until its row says otherwise (`gate.ts`).
  const gate = await assertCountryEnabled(classifyDestination(to)?.country ?? null);
  // A country that needs the number's own opt-in: refused without it, whatever the switch says.
  await assertOutboundConsent(agent._id, to, classifyDestination(to)?.country ?? '');
  const own = channel === 'own_number' ? await findNumberOfGemie(getDb(), agent._id) : null;
  const provider = await selectCallProvider({ preferred: [own?.provider, gate.provider] });
  const from = await numberToCallFrom(channel, provider, input, to);
  const conversationId = await callConversation(oxyUserId, agent, input.conversationId);
  const call = await insertCall(
    getDb(),
    {
      id: `call_${randomUUID()}`,
      agentId: agent._id,
      agentName: agent.name ?? agent.handle ?? null,
      oxyUserId,
      channel,
      direction: 'outbound',
      purpose: input.purpose,
      conversationId,
      opens: {
        status: 'proposed',
        proposalTtlMs: CALL_LIMITS.proposalTtlMs,
        toNumber: to,
        fromNumber: from,
        language,
        provider: provider.id,
      },
    },
    admitProposal,
  );
  // Proposals hold no line, so nothing else can refuse the row.
  if (!call) throw new Error(`No phone proposal was written for ${input.agent._id}`);
  await auditCall(call, 'gemie', 'call.proposed');
  await publishCall(call);
  return call;
}

/** A refused proposal is on the record too. */
async function place(channel: PhoneChannelId, input: PlaceCallInput): Promise<CallRow> {
  try {
    return await propose(channel, input);
  } catch (error) {
    if (error instanceof CallRefusal)
      await audit({
        oxyUserId: input.oxyUserId,
        agentId: input.agent._id,
        actor: 'gemie',
        event: 'call.refused',
        toNumber: input.to ?? null,
        purpose: input.purpose,
        detail: error.code,
      });
    throw error;
  }
}

/** End a call once, announce it and put it on the record. `null` when it had already ended. */
export async function endPhoneCall(
  callId: string,
  status: Exclude<CallStatus, 'proposed' | 'ringing' | 'active'>,
  reason: CallEndReason,
  actor: 'gemie' | 'person' | 'provider' | 'system',
  from?: readonly CallStatus[],
): Promise<CallRow | null> {
  const call = await finishCallRow(getDb(), callId, status, reason, from);
  if (!call) return null;
  const event =
    reason === 'cancelled'
      ? 'call.cancelled'
      : reason === 'declined'
        ? 'call.declined'
        : reason === 'expired'
          ? 'call.expired'
          : 'call.ended';
  const durationSeconds =
    call.answeredAt && call.endedAt
      ? Math.round((call.endedAt.getTime() - call.answeredAt.getTime()) / 1000)
      : 0;
  await auditCall(call, actor, event, { detail: reason, durationSeconds });
  await publishCall(call);
  return call;
}

/** The person approves a proposal: the call is placed now, from their verified number. */
export async function approvePhoneCall(
  oxyUserId: string,
  callId: string,
  choice: { readonly voice: 'male' | 'female' },
): Promise<CallRow> {
  const notPending = () =>
    new CallRefusal('not_pending', 'That call is not waiting for your approval.');
  const proposal = await findCall(getDb(), oxyUserId, callId);
  if (!proposal) throw new CallRefusal('not_found', 'There is no such call.');
  if (
    !isPhoneChannel(proposal.channel) ||
    proposal.status !== 'proposed' ||
    (proposal.proposalExpiresAt?.getTime() ?? 0) <= Date.now()
  )
    throw notPending();

  // Everything is checked again now: a proposal is minutes old.
  const provider = providerOfCall(proposal);
  if ((await provider.availability()) !== 'available')
    throw new CallRefusal('not_configured', 'Phone calls are not set up on Gemies yet.');
  const to = callableNumber(proposal.toNumber ?? '');
  const from = proposal.fromNumber ?? '';
  if (!to) throw notAllowed();
  if (proposal.channel === 'own_number') {
    // Still the gemie's own number, and the gemie's.
    const own = await findNumberOfGemie(getDb(), proposal.agentId);
    if (own?.phoneNumber !== from)
      throw new CallRefusal('not_enabled', 'This gemie does not have that phone number any more.');
  } else if (provider.id === 'twilio') await assertCallerId(oxyUserId, from);
  await assertPlan(oxyUserId);
  // Countries are switched off as well as on: the gate is read again now, and so is the consent:
  // a number that said "stop" since the proposal is not called.
  await assertCountryEnabled(classifyDestination(to)?.country ?? null);
  await assertOutboundConsent(proposal.agentId, to, classifyDestination(to)?.country ?? '');
  await assertNotEmergency(to);
  const destination = classifyDestination(to);
  if (!destination) throw notAllowed();
  if (proposal.channel === 'own_number') await assertLineActive(proposal.agentId);
  // What the carrier says a minute costs is a second opinion on what the price table says.
  const carrierUsdPerMinute = await provider.estimateCostPerMinute(to, from);
  // Priced, checked against the margin guard and held, from the allowance and then the gemie's
  // credit, before anything is dialled (`phone-ledger.ts`).
  const held = await holdForCall({
    agentId: proposal.agentId,
    ownerOxyUserId: oxyUserId,
    callId,
    provider: provider.id,
    country: destination.country,
    destinationType: destination.type,
  });
  const billing = held.billing;
  const usdPerMinute = carrierUsdPerMinute ?? priceCarrierUsdPerMinute(held.rate);

  let call: CallRow;
  try {
    const approved = await approveCall(
      getDb(),
      {
        id: callId,
        oxyUserId,
        voice: choice.voice,
        usdPerMinute,
        billing,
        holdId: billing.holdId,
        ringTimeoutMs: CALL_LIMITS.phoneRingSeconds * 1000,
      },
      admitApproval,
    );
    if (approved === 'hold_lost')
      throw new CallRefusal('provider_error', 'The call could not be started. Try again.');
    if (approved === 'busy')
      throw new CallRefusal('call_in_progress', 'Finish your current call first.');
    if (!approved) throw notPending();
    call = approved;
  } catch (error) {
    await releaseHoldUnlessPlaced(callId, billing);
    throw error;
  }

  await auditCall(call, 'person', 'call.approved', { priceUsd: usdPerMinute });
  await publishCall(call);
  try {
    const { providerCallId } = await provider.placeOutbound({
      callId: call.id,
      to,
      from,
      ringSeconds: CALL_LIMITS.phoneRingSeconds,
      maxSeconds: CALL_LIMITS.phoneMaxDurationMs / 1000,
    });
    await setProviderCallSid(getDb(), call.id, providerCallId);
    await auditCall(call, 'system', 'call.placed', { detail: providerCallId });
    // Hung up while it was being dialled: there was no line to take down then.
    const now = await findCall(getDb(), oxyUserId, call.id);
    if (now && now.status !== 'ringing' && now.status !== 'active')
      await provider.hangup(providerCallId);
  } catch (error) {
    log.general.warn({ err: error, callId }, 'A phone call was not placed');
    await auditCall(call, 'system', 'call.place_failed');
    await endPhoneCall(call.id, 'failed', 'error', 'system');
    await settlePhoneCall(call.id, 0);
    throw new CallRefusal('provider_error', 'The call could not be placed. Try again.');
  }
  return (await findCall(getDb(), oxyUserId, callId)) ?? call;
}

async function hangUp(call: CallRow, by: HangUpBy): Promise<CallRow> {
  const current = async () => (await findCall(getDb(), call.oxyUserId, call.id)) ?? call;
  if (call.status === 'proposed') {
    const ended =
      by === 'person'
        ? await endPhoneCall(call.id, 'declined', 'declined', 'person', ['proposed'])
        : await endPhoneCall(call.id, 'ended', 'cancelled', 'gemie', ['proposed']);
    if (ended) return ended;
  }
  const live = await current();
  if (live.status !== 'ringing' && live.status !== 'active') return live;
  // Twilio first: the row is only ended once the line is.
  if (live.providerCallSid) await providerOfCall(live).hangup(live.providerCallSid);
  await endPhoneCall(live.id, 'ended', by === 'gemie' ? 'gemie_hangup' : 'user_hangup', by);
  return current();
}

/** What a provider's outcomes make of a call. */
const FINAL_OUTCOME: Readonly<
  Record<
    Extract<ProviderCallReport, { state: 'ended' }>['outcome'],
    { status: 'ended' | 'failed' | 'declined' | 'missed'; reason: CallEndReason }
  >
> = {
  completed: { status: 'ended', reason: 'remote_hangup' },
  busy: { status: 'declined', reason: 'busy' },
  no_answer: { status: 'missed', reason: 'missed' },
  failed: { status: 'failed', reason: 'error' },
  cancelled: { status: 'ended', reason: 'cancelled' },
};

/** Apply what a provider says about a placed call, and settle it once it is over. */
export async function applyProviderReport(
  call: CallRow,
  report: ProviderCallReport,
): Promise<void> {
  if (report.state !== 'ended') return;
  const final = FINAL_OUTCOME[report.outcome];
  // `declined` and `missed` are ends of a ring; an answered call just ends.
  const answered = call.answeredAt !== null;
  await setCallUsage(getDb(), call.id, report.usage);
  await endPhoneCall(
    call.id,
    answered && final.status !== 'failed' ? 'ended' : final.status,
    final.reason,
    'provider',
  );
  await settlePhoneCall(call.id, report.usage.billableSeconds);
}

const channelOf = (channel: PhoneChannelId): CallChannelProvider => ({
  channel,
  place: (input) => place(channel, input),
  hangUp,
});

export const phoneChannel = channelOf('phone');
/** A gemie calling from a number of its own. Inbound calls to it are `inbound.ts`. */
export const ownNumberChannel = channelOf('own_number');
