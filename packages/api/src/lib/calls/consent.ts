/**
 * Consent to be called (docs/calls-api.md, "Consent to be called").
 *
 * A gemie's voice is an AI's, which the law treats as an artificial voice (in the United States,
 * the TCPA as the FCC read it in 2024): calling a number needs that number's own agreement. In a
 * country whose `call_countries.requires_outbound_consent` is true, an outbound call is refused
 * unless the destination has an active opt-in for THIS gemie. That holds when `pstn_enabled` is on:
 * switching a country on never bypasses it.
 *
 * **Only the recipient creates a consent.** Two ways, and nobody can grant it for somebody else, the
 * gemie's owner included:
 * - `inbound_call`: the number called the gemie first (the call's id is the evidence);
 * - `app_confirm`: a signed-in person confirms for a number they proved they hold, by their verified
 *   caller ID or by a code texted to it. The route takes no number: the number is theirs or nothing.
 *
 * **Revoking is immediate.** A stop request on a call (`isStopRequest`) revokes every consent that
 * number gave to the gemie's owner's gemies, at once; the recipient or the owner may revoke through the
 * API. A revoked consent is never used again; a new opt-in is a new row.
 */

import { findCallerIdOf } from '../../db/calls/callerIdRepository.js';
import {
  countryRequiresConsent,
  findActiveConsent,
  findConsent,
  insertConsent,
  listConsentsOfNumber,
  listConsentsOfOwner,
  revokeConsents,
  type ConsentRow,
} from '../../db/calls/consentRepository.js';
import { getDb } from '../../db/index.js';
import { CallRefusal } from '../../domain/call.js';
import { CONSENT_REFUSAL_TEXT, type ConsentEvidence } from '../../domain/phone-consent.js';
import { log } from '../logger.js';
import { ownsGemie } from './ownership.js';
import { scopeOfGemie } from './phone-policy.js';
import { checkCode, sendCode, type SentCode } from './trusted-numbers.js';

/** The gate: refuses an outbound call to a number that has not agreed to this gemie, where it is needed. */
export async function assertOutboundConsent(
  agentId: string,
  destinationNumber: string,
  country: string,
): Promise<void> {
  const db = getDb();
  if (!(await countryRequiresConsent(db, country))) return;
  if (await findActiveConsent(db, destinationNumber, agentId)) return;
  throw new CallRefusal('consent_required', CONSENT_REFUSAL_TEXT);
}

async function ownerOf(agentId: string): Promise<string> {
  const scope = await scopeOfGemie(agentId);
  if (!scope) throw new CallRefusal('not_found', 'There is no such gemie.');
  return scope.ownerOxyUserId;
}

async function grant(
  agentId: string,
  destinationNumber: string,
  source: ConsentRow['source'],
  evidence: ConsentEvidence,
): Promise<{ consent: ConsentRow; created: boolean }> {
  const db = getDb();
  const created = await insertConsent(db, {
    destinationNumber,
    agentId,
    ownerOxyUserId: await ownerOf(agentId),
    source,
    grantedAt: new Date(),
    evidence,
  });
  if (created) return { consent: created, created: true };
  const standing = await findActiveConsent(db, destinationNumber, agentId);
  if (!standing) throw new Error('A consent was neither written nor found');
  return { consent: standing, created: false };
}

/**
 * The recipient called the gemie first. The call's id is the evidence. (A spoken "yes, call me back"
 * is a stronger form and is not required in v1; this is the allowed source until it exists.)
 */
export async function grantInboundCallConsent(call: {
  readonly id: string;
  readonly agentId: string;
  readonly fromNumber: string | null;
  readonly provider: string | null;
  readonly callerAttestation: string | null;
}): Promise<void> {
  if (!call.fromNumber) return;
  try {
    await grant(call.agentId, call.fromNumber, 'inbound_call', {
      kind: 'inbound_call',
      callId: call.id,
      provider: call.provider ?? 'unknown',
      attestation: call.callerAttestation ?? 'none',
    });
  } catch (err) {
    // A call is answered whether or not this could be recorded.
    log.general.warn({ err, callId: call.id }, 'An inbound call consent was not recorded');
  }
}

/** The signed-in person confirms, for the number they verified as theirs (their caller ID). */
export async function confirmConsentWithCallerId(
  person: string,
  agentId: string,
): Promise<ConsentRow> {
  const verified = (await findCallerIdOf(getDb(), person))?.phoneNumber ?? null;
  if (!verified)
    throw new CallRefusal(
      'caller_id_required',
      'Verify your phone number first, or confirm it with a code.',
    );
  return (
    await grant(agentId, verified, 'app_confirm', {
      kind: 'app_confirm',
      accountId: person,
      via: 'verified_caller_id',
    })
  ).consent;
}

/** Text a code to a number the person says is theirs. Needs an SMS sender; with none, `not_configured`. */
export async function startConsentCode(
  person: string,
  agentId: string,
  phoneNumber: string,
): Promise<SentCode> {
  await ownerOf(agentId);
  return sendCode({ purpose: 'consent', ownerOxyUserId: person, agentId, phoneNumber });
}

export async function confirmConsentCode(
  person: string,
  challengeId: string,
  code: string,
): Promise<ConsentRow> {
  const proved = await checkCode(challengeId, code, { purpose: 'consent', ownerOxyUserId: person });
  if (!proved.agentId) throw new CallRefusal('invalid_request', 'That code is not for a gemie.');
  return (
    await grant(proved.agentId, proved.phoneNumber, 'app_confirm', {
      kind: 'app_confirm',
      accountId: person,
      via: 'sms_code',
    })
  ).consent;
}

/**
 * A stop request: everything this number agreed to, for every gemie of the owner whose gemie it was
 * talking to, is revoked now. Returns how many consents ended.
 */
export async function revokeOnStopRequest(input: {
  readonly destinationNumber: string;
  readonly agentId: string;
  readonly callId: string;
}): Promise<number> {
  const owner = await ownerOf(input.agentId);
  return revokeConsents(getDb(), {
    destinationNumber: input.destinationNumber,
    ownerOxyUserId: owner,
    reason: `stop_request:${input.callId}`,
  });
}

/** The recipient's own consents: those for a number they verified. */
export async function consentsOfPerson(person: string): Promise<ConsentRow[]> {
  const verified = (await findCallerIdOf(getDb(), person))?.phoneNumber ?? null;
  const byAccount = verified ? await listConsentsOfNumber(getDb(), verified) : [];
  return byAccount;
}

export const consentsOfOwner = (owner: string, agentId?: string) =>
  listConsentsOfOwner(getDb(), owner, agentId);

/**
 * Revoke one consent. The recipient may (the number is their verified one, or they confirmed it),
 * and the gemie's owner may: ending a consent is never the dangerous direction.
 */
export async function revokeConsent(person: string, consentId: string): Promise<void> {
  const db = getDb();
  const row = await findConsent(db, consentId);
  if (!row) throw new CallRefusal('not_found', 'There is no such consent.');
  const verified = (await findCallerIdOf(db, person))?.phoneNumber ?? null;
  const evidence = row.evidence as { accountId?: string };
  const isRecipient = verified === row.destinationNumber || evidence.accountId === person;
  const isOwner = row.ownerOxyUserId === person && (await ownsGemie(person, row.agentId));
  if (!isRecipient && !isOwner) throw new CallRefusal('not_found', 'There is no such consent.');
  await revokeConsents(db, {
    id: consentId,
    reason: isRecipient ? 'revoked_by_recipient' : 'revoked_by_owner',
  });
}
