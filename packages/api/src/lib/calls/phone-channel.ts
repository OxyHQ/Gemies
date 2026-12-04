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
  setProviderCallSid,
  type CallPlacements,
  type CallRow,
} from '../../db/calls/callRepository.js';
import { getDb } from '../../db/index.js';
import {
  CALL_LIMITS,
  CallRefusal,
  type CallEndReason,
  type CallStatus,
} from '../../domain/call.js';
import { log } from '../logger.js';
import { getUserEntitlements } from '../plan-access.js';
import { audit, auditCall } from './audit.js';
import {
  assertCallerId,
  fromProvider,
  requirePhoneProvider,
  verifiedNumberOf,
} from './caller-id.js';
import type { CallChannelProvider, HangUpBy, PlaceCallInput } from './channel.js';
import { callConversation } from './conversation.js';
import { publishCall } from './events.js';
import { holdPhoneCredits, releasePhoneCredits, settlePhoneCall } from './phone-billing.js';
import { callableNumber } from './phone-numbers.js';
import { MEDIA_STREAM_PATH, phoneCallTwiml } from './twilio/twiml.js';

/** Where Twilio reports a placed call's progress, under the API's public origin. */
export const STATUS_CALLBACK_PATH = '/webhooks/twilio/status';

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

async function propose(input: PlaceCallInput): Promise<CallRow> {
  const { oxyUserId, agent } = input;
  const provider = requirePhoneProvider();
  const to = callableNumber(input.to?.trim() ?? '');
  if (!to) throw notAllowed();
  const language = input.language?.trim() ?? '';
  if (!LANGUAGE.test(language))
    throw new CallRefusal(
      'invalid_request',
      'Say which language the person you are calling speaks, as a BCP 47 tag like es-ES.',
    );
  await assertPlan(oxyUserId);
  const from = await verifiedNumberOf(oxyUserId);
  if (!from)
    throw new CallRefusal(
      'caller_id_required',
      'They have not verified a phone number to call from. Ask them to do it in the app first.',
    );
  const conversationId = await callConversation(oxyUserId, agent, input.conversationId);
  const call = await insertCall(
    getDb(),
    {
      id: `call_${randomUUID()}`,
      agentId: agent._id,
      agentName: agent.name ?? agent.handle ?? null,
      oxyUserId,
      channel: 'phone',
      direction: 'outbound',
      purpose: input.purpose,
      conversationId,
      opens: {
        status: 'proposed',
        proposalTtlMs: CALL_LIMITS.proposalTtlMs,
        toNumber: to,
        fromNumber: from,
        language,
      },
    },
    admitProposal,
  );
  // Proposals hold no line, so nothing else can refuse the row.
  if (!call) throw new Error(`No phone proposal was written for ${provider.accountSid}`);
  await auditCall(call, 'gemie', 'call.proposed');
  await publishCall(call);
  return call;
}

/** A refused proposal is on the record too. */
async function place(input: PlaceCallInput): Promise<CallRow> {
  try {
    return await propose(input);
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
    proposal.channel !== 'phone' ||
    proposal.status !== 'proposed' ||
    (proposal.proposalExpiresAt?.getTime() ?? 0) <= Date.now()
  )
    throw notPending();

  // Everything is checked again now: a proposal is minutes old.
  const provider = requirePhoneProvider();
  const to = callableNumber(proposal.toNumber ?? '');
  const from = proposal.fromNumber ?? '';
  if (!to) throw notAllowed();
  await assertCallerId(oxyUserId, from);
  await assertPlan(oxyUserId);
  const usdPerMinute = await fromProvider(provider.usdPerMinute(to, from));
  if (usdPerMinute === null)
    throw new CallRefusal('provider_error', 'The price of that call could not be read.');
  const billing = await holdPhoneCredits(oxyUserId, usdPerMinute);
  if (!billing)
    throw new CallRefusal('credits_exhausted', 'There are not enough credits for this call.');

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
        ringTimeoutMs: CALL_LIMITS.phoneRingSeconds * 1000,
      },
      admitApproval,
    );
    if (approved === 'busy')
      throw new CallRefusal('call_in_progress', 'Finish your current call first.');
    if (!approved) throw notPending();
    call = approved;
  } catch (error) {
    await releasePhoneCredits(billing);
    throw error;
  }

  await auditCall(call, 'person', 'call.approved', { priceUsd: usdPerMinute });
  await publishCall(call);
  try {
    const { sid } = await provider.createCall({
      to,
      from,
      twiml: phoneCallTwiml({
        streamUrl: `${provider.publicUrl.replace(/^http/, 'ws')}${MEDIA_STREAM_PATH}`,
        callId: call.id,
        token: provider.mediaToken(call.id),
      }),
      statusCallback: `${provider.publicUrl}${STATUS_CALLBACK_PATH}/${call.id}`,
      ringSeconds: CALL_LIMITS.phoneRingSeconds,
      maxSeconds: CALL_LIMITS.phoneMaxDurationMs / 1000,
    });
    await setProviderCallSid(getDb(), call.id, sid);
    await auditCall(call, 'system', 'call.placed', { detail: sid });
    // Hung up while it was being dialled: there was no line to take down then.
    const now = await findCall(getDb(), oxyUserId, call.id);
    if (now && now.status !== 'ringing' && now.status !== 'active') await provider.hangUp(sid);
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
  if (live.providerCallSid) await fromProvider(requirePhoneProvider().hangUp(live.providerCallSid));
  await endPhoneCall(live.id, 'ended', by === 'gemie' ? 'gemie_hangup' : 'user_hangup', by);
  return current();
}

/** What Twilio's final statuses make of a call. Others are progress, not an end. */
const FINAL_STATUS: Readonly<
  Record<string, { status: 'ended' | 'failed' | 'declined' | 'missed'; reason: CallEndReason }>
> = {
  completed: { status: 'ended', reason: 'remote_hangup' },
  busy: { status: 'declined', reason: 'busy' },
  'no-answer': { status: 'missed', reason: 'missed' },
  failed: { status: 'failed', reason: 'error' },
  canceled: { status: 'ended', reason: 'cancelled' },
};

/** Apply what Twilio says about a placed call, and settle it once it is over. */
export async function applyProviderStatus(
  call: CallRow,
  report: { readonly status: string; readonly durationSeconds: number },
): Promise<void> {
  const final = Object.hasOwn(FINAL_STATUS, report.status)
    ? FINAL_STATUS[report.status]
    : undefined;
  if (!final) return;
  // `declined` and `missed` are ends of a ring; an answered call just ends.
  const answered = call.answeredAt !== null;
  await endPhoneCall(
    call.id,
    answered && final.status !== 'failed' ? 'ended' : final.status,
    final.reason,
    'provider',
  );
  await settlePhoneCall(call.id, report.durationSeconds);
}

export const phoneChannel: CallChannelProvider = { channel: 'phone', place, hangUp };
