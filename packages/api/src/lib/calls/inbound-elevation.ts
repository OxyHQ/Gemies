/**
 * The single gate to a gemie's private side on a phone line: {@link elevateInboundSession}.
 *
 * A caller ID authenticates nobody, so a call starts as a stranger's. It is cleared in full only when
 * ALL of these hold, and `decideTrust` (`domain/phone-access.ts`) is the one place that says so:
 * the gemie's mode is not `public`, its owner turned trusted numbers on (and acknowledged that
 * numbers can be spoofed), the caller's number is one the owner proved they hold with a code in the
 * app, and the carrier attested `A` (STIR/SHAKEN) for THIS call. A missing, unknown, `B` or `C`
 * attestation is not `A`.
 *
 * Every decision about a trusted number is logged (`phone_unlocks`), the owner can read them, and one
 * tap on "not me" removes the number (`revokeUnlock`).
 */

import {
  findUnlock,
  flagUnlock,
  insertUnlock,
  isTrustedNumber,
  revokeTrustedNumber,
} from '../../db/calls/phoneAccessRepository.js';
import { findCallById } from '../../db/calls/callRepository.js';
import { getDb } from '../../db/index.js';
import {
  decideTrust,
  type CallerClearance,
  type PhonePolicy,
  type TrustVerdict,
} from '../../domain/phone-access.js';
import { policyOf, scopeOfGemie } from './phone-policy.js';

/** How a caller is vouched for. Only the trusted number, with the carrier's attestation, exists. */
export type ElevationMethod = 'trusted_number';

export interface Elevation {
  readonly clearance: CallerClearance;
  readonly verdict: TrustVerdict;
  readonly policy: PhonePolicy;
  /** The caller's number is the owner's verified one: usable to greet them by name, nothing else. */
  readonly greetByName: boolean;
}

const PUBLIC_DENIED = (policy: PhonePolicy): Elevation => ({
  clearance: 'public',
  verdict: { clearance: 'public', reason: 'not_a_trusted_number' },
  policy,
  greetByName: false,
});

export async function elevateInboundSession(
  callId: string,
  _method: ElevationMethod = 'trusted_number',
  callerIsOwnersVerifiedNumber: () => Promise<boolean> = async () => false,
): Promise<Elevation> {
  const db = getDb();
  const call = await findCallById(db, callId);
  const scope = call?.direction === 'inbound' ? await scopeOfGemie(call.agentId) : null;
  if (!call || !scope) {
    return PUBLIC_DENIED({
      accessMode: 'public',
      trustedNumbersEnabled: false,
      perCallerMemory: false,
      recording: 'off',
    });
  }
  const policy = await policyOf(scope);
  const caller = call.fromNumber;
  const trusted =
    caller !== null && (await isTrustedNumber(db, scope.ownerOxyUserId, scope.agentId, caller));
  const verdict = decideTrust({
    policy,
    numberIsTrusted: trusted,
    attestation: call.callerAttestation,
  });
  // A trusted number's every call is on the record, whether it opened anything or not.
  if (trusted || verdict.clearance === 'full')
    await insertUnlock(db, {
      callId: call.id,
      agentId: call.agentId,
      dataControllerOwnerId: scope.ownerOxyUserId,
      callerNumber: caller,
      attestation: call.callerAttestation ?? 'none',
      outcome: verdict.clearance,
      reason: verdict.reason,
    });
  return {
    clearance: verdict.clearance,
    verdict,
    policy,
    // Only a hint, and only to greet: never what the gemie knows or may do.
    greetByName: verdict.clearance === 'public' && (await callerIsOwnersVerifiedNumber()),
  };
}

/** "Not me": the number is no longer trusted and the unlock is flagged. */
export async function revokeUnlock(owner: string, unlockId: string): Promise<boolean> {
  const db = getDb();
  const unlock = await findUnlock(db, owner, unlockId);
  if (!unlock) return false;
  if (unlock.callerNumber)
    await revokeTrustedNumber(db, {
      owner,
      phoneNumber: unlock.callerNumber,
      reason: `not_me:${unlock.id}`,
    });
  await flagUnlock(db, unlock.id);
  return true;
}
