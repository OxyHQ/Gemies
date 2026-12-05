/** A gemie's phone policy as the call and the owner see it: resolved down from owner, group and gemie. */

import { eq } from 'drizzle-orm';
import { findAgentById } from '../../db/agents/agentRepository.js';
import {
  findPolicy,
  levelOf,
  upsertPolicy,
  type PolicyRow,
} from '../../db/calls/phoneAccessRepository.js';
import { getDb } from '../../db/index.js';
import { agents } from '../../db/schema/agents.js';
import { CallRefusal } from '../../domain/call.js';
import {
  PHONE_ACCESS_MODES,
  TRUSTED_NUMBERS_NOTICE_VERSION,
  resolvePhonePolicy,
  type PhoneAccessMode,
  type PhonePolicy,
} from '../../domain/phone-access.js';
import { ownsGemie } from './ownership.js';

export interface GemieScope {
  readonly agentId: string;
  readonly ownerOxyUserId: string;
  /** The gemie's group: its space. */
  readonly groupId: string | null;
}

/** Who a gemie belongs to and which group it is in. */
export async function scopeOfGemie(agentId: string): Promise<GemieScope | null> {
  const record = await findAgentById(getDb(), agentId);
  if (!record) return null;
  const [row] = await getDb()
    .select({ spaceId: agents.spaceId })
    .from(agents)
    .where(eq(agents.id, agentId));
  return {
    agentId,
    ownerOxyUserId: record.ownerOxyAccountId ?? record.author,
    groupId: row?.spaceId ?? null,
  };
}

/** The policy in force for a gemie. Anything not said anywhere is the system's safest. */
export async function policyOf(scope: GemieScope): Promise<PhonePolicy> {
  const db = getDb();
  const [gemie, group, owner] = await Promise.all([
    findPolicy(db, 'gemie', scope.agentId),
    scope.groupId ? findPolicy(db, 'group', scope.groupId) : Promise.resolve(null),
    findPolicy(db, 'owner', scope.ownerOxyUserId),
  ]);
  return resolvePhonePolicy({
    gemie: levelOf(gemie),
    group: levelOf(group),
    owner: levelOf(owner),
  });
}

export interface PolicyChange {
  readonly accessMode?: PhoneAccessMode | null;
  readonly trustedNumbersEnabled?: boolean | null;
  /** The owner's acknowledgement that caller numbers can be spoofed. Required to turn trusted numbers on. */
  readonly acknowledgedNoticeVersion?: string;
  readonly perCallerMemory?: boolean | null;
  readonly recording?: 'off' | 'on' | null;
}

/** Whether somebody may set the policy at one scope: the owner of the gemie, or of the owner's defaults. */
export async function assertMayEdit(
  owner: string,
  scopeKind: 'gemie' | 'group' | 'owner',
  scopeId: string,
): Promise<void> {
  if (scopeKind === 'owner') {
    if (scopeId !== owner) throw new CallRefusal('not_found', 'There is no such gemie.');
    return;
  }
  if (scopeKind === 'gemie') {
    if (!(await ownsGemie(owner, scopeId)))
      throw new CallRefusal('not_found', 'There is no such gemie.');
    return;
  }
  // A group is a space; it is the owner's when they have a gemie in it.
  const [row] = await getDb()
    .select({ id: agents.id })
    .from(agents)
    .where(eq(agents.spaceId, scopeId))
    .limit(5);
  if (!row || !(await ownsGemie(owner, row.id)))
    throw new CallRefusal('not_found', 'There is no such group.');
}

/**
 * Change a policy. Only its owner, in their own signed-in session. Turning trusted numbers ON needs
 * the acknowledgement of the current notice, which is stored with when it was given; nothing sets
 * recording to `on`, because nothing records audio.
 */
export async function setPolicy(
  owner: string,
  scopeKind: 'gemie' | 'group' | 'owner',
  scopeId: string,
  change: PolicyChange,
  now: Date = new Date(),
): Promise<PolicyRow> {
  await assertMayEdit(owner, scopeKind, scopeId);
  if (
    change.accessMode !== undefined &&
    change.accessMode !== null &&
    !PHONE_ACCESS_MODES.includes(change.accessMode)
  )
    throw new CallRefusal('invalid_request', 'Unknown access mode.');
  if (change.recording === 'on')
    throw new CallRefusal(
      'not_enabled',
      'Gemie phone does not record calls, so recording cannot be turned on.',
    );
  const turningOn = change.trustedNumbersEnabled === true;
  if (turningOn && change.acknowledgedNoticeVersion !== TRUSTED_NUMBERS_NOTICE_VERSION)
    throw new CallRefusal(
      'invalid_request',
      'Acknowledge that caller numbers can be spoofed to turn trusted numbers on.',
    );
  return upsertPolicy(
    getDb(),
    { scopeKind, scopeId, ownerOxyUserId: owner },
    {
      ...(change.accessMode !== undefined ? { accessMode: change.accessMode } : {}),
      ...(change.trustedNumbersEnabled !== undefined
        ? { trustedNumbersEnabled: change.trustedNumbersEnabled }
        : {}),
      ...(turningOn
        ? { trustedAcknowledgedAt: now, trustedNoticeVersion: TRUSTED_NUMBERS_NOTICE_VERSION }
        : {}),
      ...(change.perCallerMemory !== undefined ? { perCallerMemory: change.perCallerMemory } : {}),
      ...(change.recording !== undefined ? { recording: change.recording } : {}),
    },
  );
}
