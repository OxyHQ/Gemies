/**
 * Everything an inbound call needs to know about who is calling, decided once when it opens
 * (docs/calls-api.md, "Who is calling"): the gemie's policy, whether the caller is cleared in full,
 * what the gemie may say of what it remembers, what it may recall about this caller, and what it
 * tells them first.
 */

import { findCallerIdOf } from '../../db/calls/callerIdRepository.js';
import type { CallRow } from '../../db/calls/callRepository.js';
import { getDb } from '../../db/index.js';
import {
  takesMessageOnly,
  type CallerClearance,
  type PhonePolicy,
} from '../../domain/phone-access.js';
import type { HydratedAgent } from '../agent-identity.js';
import { oxy } from '../oxy.js';
import { elevateInboundSession } from './inbound-elevation.js';
import { callerSummary, type InboundToolContext } from './inbound-tools.js';
import { memorySection } from './phone-memory.js';
import { scopeOfGemie } from './phone-policy.js';

export interface InboundAccess {
  readonly policy: PhonePolicy;
  readonly clearance: CallerClearance;
  /** `owner_only` and not cleared: the gemie only takes a message. */
  readonly takeMessageOnly: boolean;
  /** The owner's first name, only when the caller ID is their verified number: to greet, nothing else. */
  readonly greetName: string | null;
  /** What the gemie may say of what it remembers, already filtered to this caller. */
  readonly memory: string;
  /** What it may use to personalise a call with a caller it has met: never personal data. */
  readonly callerSummary: string;
  readonly toolContext: InboundToolContext;
}

const firstNameOf = async (ownerId: string): Promise<string | null> => {
  const profile = await Promise.race([
    oxy.users.get(ownerId).catch(() => null),
    new Promise<null>((resolve) => setTimeout(() => resolve(null), 3_000).unref?.()),
  ]);
  return profile?.name?.first || profile?.name?.full?.split(' ')[0] || null;
};

export async function loadInboundAccess(
  call: CallRow,
  gemie: HydratedAgent | null,
): Promise<InboundAccess> {
  const scope = await scopeOfGemie(call.agentId);
  const ownerId = scope?.ownerOxyUserId ?? call.oxyUserId;
  const ownersNumber = async () =>
    call.fromNumber !== null &&
    (await findCallerIdOf(getDb(), ownerId))?.phoneNumber === call.fromNumber;
  const elevation = await elevateInboundSession(call.id, 'trusted_number', ownersNumber);
  const { policy, clearance } = elevation;
  const messageOnly = takesMessageOnly(policy, clearance);
  const toolContext: InboundToolContext = {
    call,
    ownerOxyUserId: ownerId,
    groupId: scope?.groupId ?? null,
    callerNumber: call.fromNumber,
    perCallerMemory: policy.perCallerMemory && !messageOnly,
  };
  const known = clearance === 'full' || elevation.greetByName;
  const greetName = known && (await ownersNumber()) ? await firstNameOf(ownerId) : null;
  return {
    policy,
    clearance,
    takeMessageOnly: messageOnly,
    greetName,
    memory: messageOnly
      ? ''
      : await memorySection({
          agentId: call.agentId,
          ownerOxyUserId: ownerId,
          ownRecords: gemie?.memoryStore === 'gemie',
          clearance,
        }),
    callerSummary: messageOnly ? '' : await callerSummary(toolContext),
    toolContext,
  };
}
