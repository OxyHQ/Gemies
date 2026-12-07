/**
 * Trusted numbers (docs/calls-api.md, "Trusted numbers"): numbers an owner proved they hold, with a
 * one-time code sent to the number and entered in the signed-in app.
 *
 * A code is six digits, valid ten minutes, stored only as a salted scrypt hash, sent at most three
 * times an hour to one number and ten times a day for one owner, and guessed at five times. With no
 * {@link SmsSender} nothing can be sent and the answer is `not_configured`: no number becomes
 * trusted without a code.
 *
 * The same code mechanism proves a CALLER holds their number during a call, before anything stored
 * about them is read back (`inbound-tools.ts`).
 */

import { randomInt, randomBytes, scryptSync, timingSafeEqual } from 'node:crypto';
import { parsePhoneNumberFromString } from 'libphonenumber-js/max';
import {
  addTrustedNumber,
  consumeChallenge,
  countAttempt,
  countRecentSends,
  findChallenge,
  insertChallenge,
  listTrustedNumbers,
  revokeTrustedNumber,
  type TrustedNumberRow,
} from '../../db/calls/phoneAccessRepository.js';
import { getDb } from '../../db/index.js';
import { CallRefusal } from '../../domain/call.js';
import { OTP_LIMITS } from '../../domain/phone-access.js';
import { log } from '../logger.js';
import { assertMayEdit, policyOf, scopeOfGemie } from './phone-policy.js';
import { smsSender } from './sms.js';

const hash = (code: string, salt: string): string => scryptSync(code, salt, 32).toString('hex');

const newCode = (): string =>
  String(randomInt(0, 10 ** OTP_LIMITS.digits)).padStart(OTP_LIMITS.digits, '0');

/** A number that could be somebody's: strict E.164 and valid. */
export function validNumber(input: string): string | null {
  if (!/^\+[1-9]\d{7,14}$/.test(input)) return null;
  const parsed = parsePhoneNumberFromString(input);
  return parsed?.isValid() && parsed.number === input ? input : null;
}

export interface SentCode {
  readonly challengeId: string;
  readonly expiresAt: string;
}

/** Send a code to a number. Refuses without a sender, past the limits, or for a number that is not one. */
export async function sendCode(input: {
  readonly purpose: 'trusted_number' | 'caller_check' | 'consent';
  readonly ownerOxyUserId: string;
  readonly agentId: string | null;
  readonly callId?: string;
  readonly phoneNumber: string;
}): Promise<SentCode> {
  const sender = smsSender();
  if (!sender)
    throw new CallRefusal('not_configured', 'Text messages are not set up on Gemies yet.');
  const number = validNumber(input.phoneNumber);
  if (!number) throw new CallRefusal('number_not_allowed', 'That is not a phone number.');
  const db = getDb();
  if (
    (await countRecentSends(db, { phoneNumber: number, sinceMs: 60 * 60_000 })) >=
      OTP_LIMITS.sendsPerNumberPerHour ||
    (await countRecentSends(db, { owner: input.ownerOxyUserId, sinceMs: 24 * 60 * 60_000 })) >=
      OTP_LIMITS.sendsPerOwnerPerDay
  )
    throw new CallRefusal('rate_limited', 'Too many codes sent. Try again later.');
  const code = newCode();
  const salt = randomBytes(16).toString('hex');
  const expiresAt = new Date(Date.now() + OTP_LIMITS.ttlMs);
  const challenge = await insertChallenge(db, {
    purpose: input.purpose,
    ownerOxyUserId: input.ownerOxyUserId,
    agentId: input.agentId,
    callId: input.callId ?? null,
    phoneNumber: number,
    codeHash: hash(code, salt),
    salt,
    expiresAt,
  });
  try {
    await sender.send(number, `Your Gemie phone code is ${code}. It expires in 10 minutes.`);
  } catch (err) {
    log.general.warn({ err }, 'A phone code was not sent');
    await consumeChallenge(db, challenge.id);
    throw new CallRefusal('provider_error', 'The code could not be sent. Try again.');
  }
  return { challengeId: challenge.id, expiresAt: expiresAt.toISOString() };
}

/** Whether a code is right for a challenge. Every guess is counted first; a right one is spent. */
export async function checkCode(
  challengeId: string,
  code: string,
  expect: {
    readonly purpose: 'trusted_number' | 'caller_check' | 'consent';
    readonly ownerOxyUserId: string;
    readonly callId?: string;
  },
): Promise<{ readonly ok: true; readonly phoneNumber: string; readonly agentId: string | null }> {
  const db = getDb();
  const found = await findChallenge(db, challengeId);
  if (
    !found ||
    found.purpose !== expect.purpose ||
    found.ownerOxyUserId !== expect.ownerOxyUserId ||
    (expect.callId !== undefined && found.callId !== expect.callId) ||
    found.consumedAt !== null ||
    found.expiresAt.getTime() < Date.now()
  )
    throw new CallRefusal('invalid_request', 'That code has expired. Ask for a new one.');
  const counted = await countAttempt(db, challengeId);
  if (!counted || counted.attempts > OTP_LIMITS.attemptsPerCode)
    throw new CallRefusal('rate_limited', 'Too many tries. Ask for a new code.');
  const given = Buffer.from(hash(code.trim(), counted.salt), 'hex');
  const stored = Buffer.from(counted.codeHash, 'hex');
  if (given.length !== stored.length || !timingSafeEqual(given, stored))
    throw new CallRefusal('invalid_request', 'That code is not right.');
  if (!(await consumeChallenge(db, challengeId)))
    throw new CallRefusal('invalid_request', 'That code was already used.');
  return { ok: true, phoneNumber: counted.phoneNumber, agentId: counted.agentId };
}

/* --------------------------------- trusted numbers --------------------------------- */

/** Start adding a trusted number for a gemie (or, with no gemie, for all of the owner's). */
export async function startTrustedNumber(
  owner: string,
  agentId: string | null,
  phoneNumber: string,
): Promise<SentCode> {
  await assertMayEdit(owner, agentId ? 'gemie' : 'owner', agentId ?? owner);
  const enabled = agentId
    ? await scopeOfGemie(agentId).then((scope) => (scope ? policyOf(scope) : null))
    : null;
  if (agentId && !enabled?.trustedNumbersEnabled)
    throw new CallRefusal('not_enabled', 'Turn trusted numbers on for this gemie first.');
  return sendCode({ purpose: 'trusted_number', ownerOxyUserId: owner, agentId, phoneNumber });
}

export async function confirmTrustedNumber(
  owner: string,
  challengeId: string,
  code: string,
): Promise<TrustedNumberRow> {
  const { phoneNumber, agentId } = await checkCode(challengeId, code, {
    purpose: 'trusted_number',
    ownerOxyUserId: owner,
  });
  const row = await addTrustedNumber(getDb(), { owner, agentId, phoneNumber });
  if (row) return row;
  // Already trusted: the same row.
  const existing = (await listTrustedNumbers(getDb(), owner, agentId)).find(
    (entry) => entry.phoneNumber === phoneNumber,
  );
  if (!existing) throw new CallRefusal('provider_error', 'The number could not be saved.');
  return existing;
}

export const trustedNumbersOf = (owner: string, agentId: string | null) =>
  listTrustedNumbers(getDb(), owner, agentId);

export async function removeTrustedNumber(owner: string, id: string): Promise<boolean> {
  return (await revokeTrustedNumber(getDb(), { owner, id, reason: 'removed_by_owner' })) > 0;
}
