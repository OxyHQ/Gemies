/**
 * A call to a gemie's own number (docs/calls-api.md, "Inbound calls"), whichever provider carried
 * it. Anyone may call it, the owner and strangers alike, and the gemie answers: the AI speaks, and
 * is the only one who does.
 *
 * Admission is the same for every provider and is all data: the number must be a gemie's, its
 * country must be switched on (`call_countries`), and the abuse limits must have room. Who is
 * calling decides only what the gemie KNOWS: a caller ID equal to the owner's verified number gets
 * the owner's context; anybody else gets none of it. A caller ID can be spoofed, so recognising it
 * never gives the line any authority (`inboundCallInstructions`).
 */

import { randomUUID } from 'node:crypto';
import {
  countInboundCalls,
  findCallByProviderId,
  insertInboundCall,
  type CallRow,
} from '../../db/calls/callRepository.js';
import { findCallerIdOf } from '../../db/calls/callerIdRepository.js';
import { findGemieNumber } from '../../db/calls/sipRepository.js';
import { findAgentById } from '../../db/agents/agentRepository.js';
import { getDb } from '../../db/index.js';
import { CALL_LIMITS, CallRefusal, type CallProviderId } from '../../domain/call.js';
import type { Attestation } from '../../domain/phone-access.js';
import { attachAgentIdentity } from '../agent-identity.js';
import { log } from '../logger.js';
import { auditCall } from './audit.js';
import { grantInboundCallConsent } from './consent.js';
import { callConversation } from './conversation.js';
import { publishCall } from './events.js';
import { countryGate } from './gate.js';
import { lineUsable } from './line-fees.js';
import {
  carrierUsdPerMinute,
  holdForCall,
  releaseCallHold,
  type CallHold,
} from './phone-ledger.js';
import { countryOfNumber } from './phone-numbers.js';

export type InboundRefusal =
  | 'unknown_number'
  | 'not_enabled'
  | 'busy'
  | 'rate_limited'
  /** The gemie's phone credit, and its plan's allowance, do not cover the call; or no price covers it. */
  | 'no_funds';

export type AdmittedInbound =
  | { readonly admitted: true; readonly call: CallRow; readonly callerIdMatchesOwner: boolean }
  /** The same provider call again (a replayed event): nothing new to do. */
  | { readonly admitted: false; readonly refusal: 'duplicate'; readonly call: CallRow }
  | { readonly admitted: false; readonly refusal: InboundRefusal };

/** What the callers of a number speak, by where they call from; the gemie follows them anyway. */
const LANGUAGE_OF_COUNTRY: Readonly<Record<string, string>> = {
  ES: 'es-ES',
  MX: 'es-MX',
  US: 'en-US',
  CA: 'en-CA',
  GB: 'en-GB',
  IE: 'en-IE',
  FR: 'fr-FR',
  DE: 'de-DE',
  AT: 'de-AT',
  IT: 'it-IT',
  PT: 'pt-PT',
};

export function languageOfCaller(callerNumber: string | null, calledNumber: string): string {
  const country =
    (callerNumber ? countryOfNumber(callerNumber) : null) ?? countryOfNumber(calledNumber) ?? '';
  return Object.hasOwn(LANGUAGE_OF_COUNTRY, country)
    ? (LANGUAGE_OF_COUNTRY[country] ?? 'en-US')
    : 'en-US';
}

/**
 * Whether a caller ID is the owner's verified number. A hint for the record and for how the call is
 * shown to the owner, **never** a reason to tell the gemie anything or let it do anything: a caller
 * ID is spoofable and authenticates nobody (`inbound-elevation.ts`).
 */
async function callerIdMatchesOwner(
  ownerId: string,
  callerNumber: string | null,
): Promise<boolean> {
  if (callerNumber === null) return false;
  return (await findCallerIdOf(getDb(), ownerId))?.phoneNumber === callerNumber;
}

export async function admitInbound(input: {
  readonly provider: CallProviderId;
  readonly providerCallId: string;
  readonly calledNumber: string;
  readonly callerNumber: string | null;
  /** The carrier's attestation of the caller's number on this call. */
  readonly attestation?: Attestation;
}): Promise<AdmittedInbound> {
  const db = getDb();
  const existing = await findCallByProviderId(db, input.provider, input.providerCallId);
  if (existing) return { admitted: false, refusal: 'duplicate', call: existing };

  const number = await findGemieNumber(db, input.calledNumber);
  if (!number) return { admitted: false, refusal: 'unknown_number' };
  const country = countryOfNumber(input.calledNumber);
  if (!(await countryGate(country)).enabled) return { admitted: false, refusal: 'not_enabled' };
  // A line whose fee could not be paid, or that its owner cancelled, answers nobody.
  if (!lineUsable(number, new Date())) return { admitted: false, refusal: 'not_enabled' };
  const record = await findAgentById(db, number.agentId);
  if (!record) return { admitted: false, refusal: 'unknown_number' };
  const agent = await attachAgentIdentity(record);
  const ownerId = record.ownerOxyAccountId ?? record.author;

  const load = await countInboundCalls(db, {
    agentId: agent._id,
    callerNumber: input.callerNumber,
  });
  if (load.live >= CALL_LIMITS.inboundLivePerGemie) return { admitted: false, refusal: 'busy' };
  if (
    load.gemieHour >= CALL_LIMITS.inboundPerGemiePerHour ||
    load.callerHour >= CALL_LIMITS.inboundPerCallerPerHour ||
    load.callerDay >= CALL_LIMITS.inboundPerCallerPerDay
  )
    return { admitted: false, refusal: 'rate_limited' };

  const callerIdHint = await callerIdMatchesOwner(ownerId, input.callerNumber);

  // The call is paid for from the gemie's phone (plan allowance first, then its credit) like an
  // outbound one, at the rate for calls to its number: no funds, nobody is answered.
  const callId = `call_${randomUUID()}`;
  let held: CallHold;
  try {
    held = await holdForCall({
      agentId: agent._id,
      ownerOxyUserId: ownerId,
      callId,
      provider: input.provider,
      country: country ?? '',
      destinationType: 'inbound',
    });
  } catch (error) {
    if (error instanceof CallRefusal) return { admitted: false, refusal: 'no_funds' };
    throw error;
  }

  const call = await insertInboundCall(db, {
    id: callId,
    billing: held.billing,
    usdPerMinute: carrierUsdPerMinute(held.rate),
    agentId: agent._id,
    agentName: agent.name ?? agent.handle ?? null,
    oxyUserId: ownerId,
    conversationId: await callConversation(ownerId, agent, undefined),
    calledNumber: input.calledNumber,
    callerNumber: input.callerNumber,
    callerAttestation: input.attestation ?? 'none',
    provider: input.provider,
    providerCallId: input.providerCallId,
    language: languageOfCaller(input.callerNumber, input.calledNumber),
    ringTimeoutMs: CALL_LIMITS.phoneRingSeconds * 1000,
  });
  if (!call) {
    await releaseCallHold(held.billing);
    const raced = await findCallByProviderId(db, input.provider, input.providerCallId);
    return raced
      ? { admitted: false, refusal: 'duplicate', call: raced }
      : { admitted: false, refusal: 'busy' };
  }
  log.general.info(
    { callId: call.id, provider: input.provider, callerIdMatchesOwner: callerIdHint },
    'An inbound phone call was admitted',
  );
  // They called first: that is their opt-in to a call back from this gemie (`consent.ts`).
  await grantInboundCallConsent(call);
  await auditCall(call, 'provider', 'call.placed', {
    detail: `inbound:${input.provider}${callerIdHint ? ':caller_id_matches_owner' : ''}`,
  });
  await publishCall(call);
  return { admitted: true, call, callerIdMatchesOwner: callerIdHint };
}
