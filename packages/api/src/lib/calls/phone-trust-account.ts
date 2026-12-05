/** Who may call a gemie and what they may hear, as its owner reads and sets it (`domain/gemie-phone.ts`). */

import { listValidAgentMemories } from '../../db/agents/agentMemoryRepository.js';
import {
  deleteCallerData,
  exportCallerData,
  findPolicy,
  listMessages,
  listUnlocks,
  setMemoryVisibility,
} from '../../db/calls/phoneAccessRepository.js';
import { getDb } from '../../db/index.js';
import { CallRefusal } from '../../domain/call.js';
import {
  PHONE_VISIBILITIES,
  TRUSTED_NUMBERS_NOTICE,
  TRUSTED_NUMBERS_NOTICE_VERSION,
  type PhoneVisibility,
} from '../../domain/phone-access.js';
import { revokeUnlock } from './inbound-elevation.js';
import { ownsGemie } from './ownership.js';
import { policyOf, scopeOfGemie, setPolicy, type PolicyChange } from './phone-policy.js';
import { trustedNumbersOf } from './trusted-numbers.js';

async function ownScope(owner: string, gemieId: string) {
  if (!(await ownsGemie(owner, gemieId)))
    throw new CallRefusal('not_found', 'There is no such gemie.');
  const scope = await scopeOfGemie(gemieId);
  if (!scope) throw new CallRefusal('not_found', 'There is no such gemie.');
  return scope;
}

const levelWire = (row: Awaited<ReturnType<typeof findPolicy>>) =>
  row
    ? {
        accessMode: row.accessMode,
        trustedNumbersEnabled: row.trustedNumbersEnabled,
        perCallerMemory: row.perCallerMemory,
        recording: row.recording,
        trustedAcknowledgedAt: row.trustedAcknowledgedAt?.toISOString() ?? null,
        trustedNoticeVersion: row.trustedNoticeVersion,
      }
    : null;

export async function gemiePhoneAccess(owner: string, gemieId: string) {
  const scope = await ownScope(owner, gemieId);
  const db = getDb();
  const [policy, gemie, group, ownerLevel, trusted, unlocks] = await Promise.all([
    policyOf(scope),
    findPolicy(db, 'gemie', gemieId),
    scope.groupId ? findPolicy(db, 'group', scope.groupId) : Promise.resolve(null),
    findPolicy(db, 'owner', owner),
    trustedNumbersOf(owner, gemieId),
    listUnlocks(db, owner, 20),
  ]);
  return {
    gemieId,
    policy,
    levels: { gemie: levelWire(gemie), group: levelWire(group), owner: levelWire(ownerLevel) },
    notice: { version: TRUSTED_NUMBERS_NOTICE_VERSION, text: TRUSTED_NUMBERS_NOTICE },
    trustedNumbers: trusted.map((row) => ({
      id: row.id,
      phoneNumber: row.phoneNumber,
      appliesTo: row.agentId === null ? ('all_gemies' as const) : ('this_gemie' as const),
      verifiedAt: row.verifiedAt.toISOString(),
    })),
    recentUnlocks: unlocks
      .filter((row) => row.agentId === gemieId)
      .map((row) => ({
        id: row.id,
        callId: row.callId,
        callerNumber: row.callerNumber,
        attestation: row.attestation,
        outcome: row.outcome,
        reason: row.reason,
        flagged: row.flaggedAt !== null,
        at: row.createdAt.toISOString(),
      })),
  };
}

export async function changeGemiePolicy(owner: string, gemieId: string, change: PolicyChange) {
  await setPolicy(owner, 'gemie', gemieId, change);
  return gemiePhoneAccess(owner, gemieId);
}

export async function gemieMessages(owner: string, gemieId: string) {
  await ownScope(owner, gemieId);
  return (await listMessages(getDb(), owner, gemieId)).map((row) => ({
    id: row.id,
    callerNumber: row.callerNumber,
    callerName: row.callerName,
    text: row.text,
    at: row.createdAt.toISOString(),
  }));
}

export async function gemieMemoryVisibilities(owner: string, gemieId: string) {
  await ownScope(owner, gemieId);
  const rows = await listValidAgentMemories(
    getDb(),
    { agentId: gemieId, oxyUserId: owner },
    new Date(),
  );
  return rows.map((row) => ({
    id: row.id,
    content: row.content,
    sensitivity: row.sensitivity,
    visibility: row.phoneVisibility,
  }));
}

export async function setGemieMemoryVisibility(
  owner: string,
  gemieId: string,
  memoryId: string,
  visibility: PhoneVisibility,
): Promise<void> {
  await ownScope(owner, gemieId);
  if (!PHONE_VISIBILITIES.includes(visibility))
    throw new CallRefusal('invalid_request', 'Unknown visibility.');
  if (!(await setMemoryVisibility(getDb(), { agentId: gemieId, owner, memoryId, visibility })))
    throw new CallRefusal('not_found', 'There is no such memory.');
}

export const revokeGemieUnlock = async (owner: string, unlockId: string) => {
  if (!(await revokeUnlock(owner, unlockId)))
    throw new CallRefusal('not_found', 'There is no such call.');
};

/** Everything callers left with the owner's gemies, to give to the owner (the data controller). */
export async function exportOwnerCallerData(owner: string, gemieId?: string) {
  if (gemieId) await ownScope(owner, gemieId);
  return exportCallerData(getDb(), owner, gemieId);
}

export async function deleteOwnerCallerData(
  owner: string,
  filter: { gemieId?: string; callerNumber?: string },
) {
  if (filter.gemieId) await ownScope(owner, filter.gemieId);
  return deleteCallerData(getDb(), owner, {
    ...(filter.gemieId ? { agentId: filter.gemieId } : {}),
    ...(filter.callerNumber ? { callerNumber: filter.callerNumber } : {}),
  });
}
