/**
 * The one service behind the `calls` tool, the REST routes and the voice loop (docs/calls-api.md).
 * Channels differ in how a call starts and stops (`channel.ts`); who may see a call, what states it
 * takes and what clients hear are the same for all of them.
 */

import {
  acceptCall,
  appendCallTranscript,
  findCall,
  finishCallRow,
  listCalls,
  listCallTranscript,
  type CallFilter,
  type CallRow,
  type CallTranscriptRow,
} from '../../db/calls/callRepository.js';
import { getDb } from '../../db/index.js';
import {
  CALL_LIMITS,
  CallRefusal,
  LIVE_CALL_STATUSES,
  type CallChannel,
  type CallEndReason,
  type CallSpeaker,
  type CallStatus,
} from '../../domain/call.js';
import { log } from '../logger.js';
import { appChannel } from './app-channel.js';
import {
  unavailableChannel,
  type CallChannelProvider,
  type HangUpBy,
  type PlaceCallInput,
} from './channel.js';
import { publishCall } from './events.js';

const CHANNELS: Readonly<Record<CallChannel, CallChannelProvider>> = {
  app: appChannel,
  phone: unavailableChannel(
    'phone',
    'not_configured',
    'Phone calls are not set up on Gemies yet. Offer to call them in the app instead.',
  ),
  own_number: unavailableChannel(
    'own_number',
    'not_enabled',
    'Gemies do not have their own phone numbers yet.',
  ),
};

export function isLive(call: Pick<CallRow, 'status'>): boolean {
  return (LIVE_CALL_STATUSES as readonly CallStatus[]).includes(call.status);
}

export async function placeCall(
  input: PlaceCallInput & { readonly channel: CallChannel },
): Promise<CallRow> {
  const purpose = input.purpose.trim();
  if (!purpose) throw new CallRefusal('invalid_request', 'Say why you are calling.');
  return CHANNELS[input.channel].place({
    ...input,
    purpose: purpose.slice(0, CALL_LIMITS.purposeMaxChars),
  });
}

/** The person's own call, or `not_found`: another person's id answers the same as no id. */
export async function ownCall(oxyUserId: string, id: string): Promise<CallRow> {
  const call = await findCall(getDb(), oxyUserId, id);
  if (!call) throw new CallRefusal('not_found', 'There is no such call.');
  return call;
}

export function personCalls(oxyUserId: string, filter?: CallFilter): Promise<CallRow[]> {
  return listCalls(getDb(), oxyUserId, filter);
}

export async function callTranscript(call: CallRow): Promise<CallTranscriptRow[]> {
  return listCallTranscript(getDb(), call.id);
}

/** Stop a call that is ringing or live. `not_live` when it is already over. */
export async function hangUpCall(call: CallRow, by: HangUpBy): Promise<CallRow> {
  if (!isLive(call)) throw new CallRefusal('not_live', 'That call is already over.');
  return CHANNELS[call.channel].hangUp(call, by);
}

/** The person turns a ringing call down. */
export async function declineCall(oxyUserId: string, id: string): Promise<CallRow> {
  const call = await ownCall(oxyUserId, id);
  if (call.status !== 'ringing')
    throw new CallRefusal('not_ringing', 'That call is not ringing any more.');
  const declined = await finishCallRow(getDb(), call.id, 'declined', 'declined', ['ringing']);
  if (!declined) throw new CallRefusal('not_ringing', 'That call is not ringing any more.');
  await publishCall(declined);
  return declined;
}

/**
 * A voice session answers the person's ringing app call with this gemie, in the call's
 * conversation. One session wins; `null` when it is not ringing (answered elsewhere, over or
 * expired) or is not this person's call with this gemie.
 */
export async function answerCall(input: {
  readonly id: string;
  readonly oxyUserId: string;
  readonly agentId: string;
  readonly conversationId: string;
  readonly voiceCallId: string;
}): Promise<CallRow | null> {
  const call = await acceptCall(getDb(), input);
  if (call) await publishCall(call);
  return call;
}

/** The end of a call, said once however many tried to say it. */
export async function finishCall(
  id: string,
  status: 'ended' | 'failed',
  reason: CallEndReason,
): Promise<void> {
  const call = await finishCallRow(getDb(), id, status, reason);
  if (call) await publishCall(call);
}

/** What was said, appended as it is stored. A failure is logged: the call goes on. */
export async function recordCallTranscript(
  callId: string,
  entries: ReadonlyArray<{ id: string; speaker: CallSpeaker; text: string }>,
): Promise<void> {
  await appendCallTranscript(getDb(), callId, entries).catch((err: unknown) =>
    log.voice.warn({ err, callId }, 'Call transcript not stored'),
  );
}
