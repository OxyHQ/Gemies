/**
 * The `app` channel: the gemie rings the person inside the Gemies app.
 *
 * Nothing is dialled. A ringing row is written and every device hears of it; answering is opening
 * the ordinary voice session with that call's id (`lib/voice/call.ts`), so the audio, the
 * transcripts, the credits and the one-call rule are the voice call's own.
 */

import { randomUUID } from 'node:crypto';
import {
  findCall,
  finishCallRow,
  insertRingingCall,
  type CallPlacements,
  type CallRow,
} from '../../db/calls/callRepository.js';
import { listGroupMembers } from '../../db/chat/conversationMemberRepository.js';
import { findConversation } from '../../db/chat/conversationRepository.js';
import { getDb } from '../../db/index.js';
import { ALIA_GEMIE_ID } from '../../domain/alia-gemie.js';
import { CALL_LIMITS, CallRefusal } from '../../domain/call.js';
import type { HydratedAgent } from '../agent-identity.js';
import { openGemieThread } from '../gemie-thread.js';
import { getUserEntitlements } from '../plan-access.js';
import { requestVoiceHangUp } from '../voice/call-registry.js';
import type { CallChannelProvider, HangUpBy, PlaceCallInput } from './channel.js';
import { publishCall } from './events.js';

function admit(placed: CallPlacements): void {
  if (
    placed.gemieHour >= CALL_LIMITS.appCallsPerGemiePerHour ||
    placed.gemieDay >= CALL_LIMITS.appCallsPerGemiePerDay
  )
    throw new CallRefusal(
      'rate_limited',
      'You have called them as often as you may for now. Write to them instead.',
    );
  if (
    placed.personHour >= CALL_LIMITS.appCallsPerPersonPerHour ||
    placed.personDay >= CALL_LIMITS.appCallsPerPersonPerDay
  )
    throw new CallRefusal(
      'rate_limited',
      'Their gemies have called them as often as they may for now. Write to them instead.',
    );
}

/**
 * The conversation the call happens in: the chat it was asked for in, when that is the person's own
 * one-to-one chat with this gemie, else the gemie's thread with them.
 */
async function callConversation(
  oxyUserId: string,
  agent: HydratedAgent,
  asked: string | undefined,
): Promise<string> {
  const db = getDb();
  if (asked !== undefined) {
    const conversation = await findConversation(db, oxyUserId, asked);
    if (
      conversation &&
      (conversation.agentId ?? ALIA_GEMIE_ID) === agent._id &&
      (await listGroupMembers(db, oxyUserId, asked)).length === 0
    )
      return asked;
  }
  return (await openGemieThread(db, agent, oxyUserId)).conversation.conversationId;
}

async function place(input: PlaceCallInput): Promise<CallRow> {
  const { oxyUserId, agent } = input;
  // Ringing somebody who could not answer would be worse than not ringing.
  const entitlements = await getUserEntitlements(oxyUserId);
  if (!entitlements.features['voice-mode'])
    throw new CallRefusal(
      'voice_plan_required',
      'Their plan has no voice calls, so you cannot call them in the app.',
    );
  const conversationId = await callConversation(oxyUserId, agent, input.conversationId);
  const row = await insertRingingCall(
    getDb(),
    {
      id: `call_${randomUUID()}`,
      agentId: agent._id,
      agentName: agent.name ?? agent.handle ?? null,
      oxyUserId,
      channel: 'app',
      direction: 'outbound',
      purpose: input.purpose,
      conversationId,
      ringTimeoutMs: CALL_LIMITS.ringTimeoutMs,
    },
    admit,
  );
  if (!row)
    throw new CallRefusal('call_in_progress', 'They already have a call ringing or in progress.');
  await publishCall(row);
  return row;
}

async function hangUp(call: CallRow, by: HangUpBy): Promise<CallRow> {
  const db = getDb();
  if (call.status === 'ringing') {
    const ended =
      by === 'person'
        ? await finishCallRow(db, call.id, 'declined', 'declined', ['ringing'])
        : await finishCallRow(db, call.id, 'ended', 'cancelled', ['ringing']);
    if (ended) {
      await publishCall(ended);
      return ended;
    }
    // Answered in the meantime: hang up the live call instead.
  }
  const current = (await findCall(db, call.oxyUserId, call.id)) ?? call;
  if (current.status !== 'active') return current;
  // The voice session ends the row itself, once it has stored what was said.
  if (current.voiceCallId) await requestVoiceHangUp(current.voiceCallId, by);
  return (await findCall(db, call.oxyUserId, call.id)) ?? current;
}

export const appChannel: CallChannelProvider = { channel: 'app', place, hangUp };
