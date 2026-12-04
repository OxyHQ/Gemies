/**
 * The person's own number as caller ID, through Twilio's Verified Outgoing Caller IDs
 * (docs/calls-api.md): we ask Twilio to ring the number, and whoever answers types the code the
 * person was shown. Only then is the number theirs to call from.
 *
 * Twilio's list of verified numbers is one for the whole account, so who a number belongs to is
 * decided here: a number is pending for one person at a time, verified by one person, and a
 * verification is only started for a number Twilio does not hold already.
 */

import { randomUUID } from 'node:crypto';
import {
  countVerificationStarts,
  insertCallAuditEvent,
} from '../../db/calls/callAuditRepository.js';
import {
  clearPendingNumber,
  deleteCallerIdRow,
  findCallerIdByNumber,
  findCallerIdByVerification,
  findCallerIdOf,
  setVerifiedNumber,
  startPendingNumber,
  type CallerIdRow,
} from '../../db/calls/callerIdRepository.js';
import { getDb } from '../../db/index.js';
import { CALL_LIMITS, CallRefusal } from '../../domain/call.js';
import { sql } from 'drizzle-orm';
import { log } from '../logger.js';
import { audit } from './audit.js';
import { callableNumber } from './phone-numbers.js';
import { phoneProvider, PhoneProviderError, type PhoneProvider } from './twilio/provider.js';

/** What a caller ID we asked for is labelled at Twilio: it ties it to that one verification. */
const LABEL_PREFIX = 'gemies ';
const labelOf = (verificationId: string) => `${LABEL_PREFIX}${verificationId}`;

/** The path Twilio reports a verification's outcome to, under the API's public origin. */
export const VERIFICATION_CALLBACK_PATH = '/webhooks/twilio/caller-id';

export function requirePhoneProvider(): PhoneProvider {
  const provider = phoneProvider();
  if (!provider)
    throw new CallRefusal('not_configured', 'Phone calls are not set up on Gemies yet.');
  return provider;
}

/** A provider failure is the channel's, said in our words. */
export async function fromProvider<T>(work: Promise<T>): Promise<T> {
  try {
    return await work;
  } catch (error) {
    if (!(error instanceof PhoneProviderError)) throw error;
    log.general.warn(
      { status: error.status, providerCode: error.providerCode },
      'The telephone provider refused a request',
    );
    throw new CallRefusal('provider_error', 'The telephone service did not answer. Try again.');
  }
}

export interface CallerIdState {
  /** Whether phone calls are set up on this deployment at all. */
  readonly configured: boolean;
  readonly phoneNumber: string | null;
  readonly pendingPhoneNumber: string | null;
  readonly pendingExpiresAt: string | null;
}

const stateOf = (configured: boolean, row: CallerIdRow | null): CallerIdState => ({
  configured,
  phoneNumber: row?.phoneNumber ?? null,
  pendingPhoneNumber: row?.pendingNumber ?? null,
  pendingExpiresAt: row?.pendingExpiresAt?.toISOString() ?? null,
});

async function removeAtProvider(provider: PhoneProvider, sid: string): Promise<void> {
  await provider
    .deleteCallerId(sid)
    .catch((err: unknown) => log.general.warn({ err }, 'A caller ID was not removed at Twilio'));
}

/** The pending number is verified: it replaces whatever the person called from before. */
async function adopt(provider: PhoneProvider, row: CallerIdRow, sid: string): Promise<void> {
  const phoneNumber = row.pendingNumber!;
  await setVerifiedNumber(getDb(), {
    oxyUserId: row.oxyUserId,
    phoneNumber,
    providerSid: sid,
  });
  await audit({
    oxyUserId: row.oxyUserId,
    actor: 'provider',
    event: 'caller_id.verified',
    toNumber: phoneNumber,
  });
  if (row.providerSid && row.providerSid !== sid) await removeAtProvider(provider, row.providerSid);
}

/**
 * Settle a pending verification from what Twilio holds, for a callback that never arrived. Only the
 * caller ID labelled with THIS verification counts: the same number verified any other way is not
 * proof that this person answered it.
 */
async function reconcile(provider: PhoneProvider, row: CallerIdRow): Promise<void> {
  if (!row.pendingNumber || !row.verificationId) return;
  const found = await fromProvider(provider.findCallerId(row.pendingNumber));
  if (found?.label === labelOf(row.verificationId)) await adopt(provider, row, found.sid);
  else if ((row.pendingExpiresAt?.getTime() ?? 0) < Date.now())
    await clearPendingNumber(getDb(), row.oxyUserId);
}

export async function callerIdState(oxyUserId: string): Promise<CallerIdState> {
  const provider = phoneProvider();
  let row = await findCallerIdOf(getDb(), oxyUserId);
  if (provider && row?.pendingNumber) {
    await reconcile(provider, row).catch((err: unknown) =>
      log.general.warn({ err }, 'A pending caller ID could not be checked'),
    );
    row = await findCallerIdOf(getDb(), oxyUserId);
  }
  return stateOf(provider !== null, row);
}

/** Count the attempt under a lock, so a burst of requests cannot ring past the limit. */
async function admitVerification(oxyUserId: string, phoneNumber: string): Promise<void> {
  await getDb().transaction(async (tx) => {
    for (const key of [`gemies:verify:${oxyUserId}`, `gemies:verify-number:${phoneNumber}`])
      await tx.execute(sql`select pg_advisory_xact_lock(hashtextextended(${key}, 0))`);
    const counts = await countVerificationStarts(tx, oxyUserId, phoneNumber);
    if (
      counts.personHour >= CALL_LIMITS.verificationsPerPersonPerHour ||
      counts.personDay >= CALL_LIMITS.verificationsPerPersonPerDay ||
      counts.numberDay >= CALL_LIMITS.verificationsPerNumberPerDay
    )
      throw new CallRefusal('rate_limited', 'Too many verifications. Try again later.');
    await insertCallAuditEvent(tx, {
      oxyUserId,
      actor: 'person',
      event: 'caller_id.started',
      toNumber: phoneNumber,
    });
  });
}

export interface StartedVerification {
  /** What the person types on the telephone Twilio is ringing. */
  readonly validationCode: string;
  readonly phoneNumber: string;
  readonly expiresAt: string;
}

export async function startVerification(
  oxyUserId: string,
  input: string,
): Promise<StartedVerification> {
  const provider = requirePhoneProvider();
  const phoneNumber = callableNumber(input);
  if (!phoneNumber)
    throw new CallRefusal(
      'number_not_allowed',
      'Use an ordinary landline or mobile number in international format (+34…).',
    );
  const unavailable = () =>
    new CallRefusal('number_unavailable', 'That number cannot be verified from this account.');

  // Settle anything outstanding first: our own previous attempt, or somebody's lapsed one.
  const own = await findCallerIdOf(getDb(), oxyUserId);
  if (own) await reconcile(provider, own);
  const holder = await findCallerIdByNumber(getDb(), phoneNumber);
  if (holder && holder.oxyUserId !== oxyUserId) await reconcile(provider, holder);

  const current = await findCallerIdByNumber(getDb(), phoneNumber);
  if (current && current.oxyUserId !== oxyUserId) throw unavailable();
  if (current?.phoneNumber === phoneNumber)
    throw new CallRefusal('invalid_request', 'That number is already verified.');
  await admitVerification(oxyUserId, phoneNumber);
  // Verified at Twilio with no owner here: it is not this person's to take.
  if (await fromProvider(provider.findCallerId(phoneNumber))) throw unavailable();

  const verificationId = randomUUID();
  const pending = await startPendingNumber(getDb(), {
    oxyUserId,
    phoneNumber,
    verificationId,
    ttlMs: CALL_LIMITS.verificationTtlMs,
  });
  if (!pending) throw unavailable();
  try {
    const { validationCode } = await provider.startVerification({
      phoneNumber,
      label: labelOf(verificationId),
      statusCallback: `${provider.publicUrl}${VERIFICATION_CALLBACK_PATH}/${verificationId}`,
    });
    return {
      validationCode,
      phoneNumber,
      expiresAt: new Date(Date.now() + CALL_LIMITS.verificationTtlMs).toISOString(),
    };
  } catch (error) {
    await clearPendingNumber(getDb(), oxyUserId);
    if (error instanceof PhoneProviderError && error.alreadyVerified) throw unavailable();
    return fromProvider(Promise.reject(error));
  }
}

/** Twilio's report of a verification, its signature already checked. */
export async function applyVerificationResult(
  verificationId: string,
  result: { readonly status: string; readonly callerIdSid: string | undefined },
): Promise<void> {
  const provider = requirePhoneProvider();
  const row = await findCallerIdByVerification(getDb(), verificationId);
  if (result.status === 'success' && result.callerIdSid) {
    const callerId = await fromProvider(provider.getCallerId(result.callerIdSid));
    if (!callerId) return;
    if (row && row.pendingNumber === callerId.phoneNumber) {
      await adopt(provider, row, callerId.sid);
      return;
    }
    // A superseded attempt of ours that succeeded late: nobody here owns it, so Twilio should not.
    if (
      callerId.label.startsWith(LABEL_PREFIX) &&
      !(await findCallerIdByNumber(getDb(), callerId.phoneNumber))
    )
      await removeAtProvider(provider, callerId.sid);
    return;
  }
  if (!row) return;
  await clearPendingNumber(getDb(), row.oxyUserId);
  await audit({
    oxyUserId: row.oxyUserId,
    actor: 'provider',
    event: 'caller_id.failed',
    toNumber: row.pendingNumber,
    detail: result.status,
  });
}

/** The person stops calling from their number. */
export async function removeCallerId(oxyUserId: string): Promise<void> {
  const provider = requirePhoneProvider();
  const row = await findCallerIdOf(getDb(), oxyUserId);
  if (!row) return;
  if (row.providerSid) await fromProvider(provider.deleteCallerId(row.providerSid));
  await deleteCallerIdRow(getDb(), oxyUserId);
  await audit({
    oxyUserId,
    actor: 'person',
    event: 'caller_id.removed',
    toNumber: row.phoneNumber ?? row.pendingNumber,
  });
}

/** The person's verified number, without asking Twilio. */
export async function verifiedNumberOf(oxyUserId: string): Promise<string | null> {
  return (await findCallerIdOf(getDb(), oxyUserId))?.phoneNumber ?? null;
}

/**
 * Before a call is placed from it: `number` is the person's verified one and Twilio still holds it
 * as exactly that number.
 */
export async function assertCallerId(oxyUserId: string, number: string): Promise<void> {
  const provider = requirePhoneProvider();
  const row = await findCallerIdOf(getDb(), oxyUserId);
  const required = () =>
    new CallRefusal('caller_id_required', 'Verify your phone number before calling from it.');
  if (!row?.providerSid || row.phoneNumber !== number) throw required();
  const held = await fromProvider(provider.getCallerId(row.providerSid));
  if (held?.phoneNumber !== number) {
    await deleteCallerIdRow(getDb(), oxyUserId);
    throw required();
  }
}
