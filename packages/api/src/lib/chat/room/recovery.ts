import { isAcknowledgement } from './contribution.js';
import { canConsiderMember, type RoomDecision, type RoomSelectionInput } from './decision.js';
import type { RoomMember } from './policy.js';
import { textOf } from './transcript.js';

/** One attempt and two short, jittered retries before deterministic recovery. */
export const ROOM_SELECTION_ATTEMPTS = 3;

const addressKey = (name: string) =>
  name.normalize('NFKD').replace(/\p{M}/gu, '').trim().replace(/^@/u, '').toLowerCase();

const namedRequest = /^(@?[\p{L}\p{N}][\p{L}\p{N}_. -]{0,78})[,:][ \t]+(¿?[^.!?;¿\r\n]+[.!?]?)$/u;
const taggedRequest = /^(@[\p{L}\p{N}_.-]+)[ \t]+(¿?[^.!?;¿\r\n]+[.!?]?)$/u;
const requestWord =
  /^(?:what|when|where|why|who|which|how|can|could|would|please|send|check|find|show|tell|give|list|explain|que|cuando|donde|por que|quien|cual|como|puedes|podrias|por favor)\b/u;

function addressedAssignments(input: RoomSelectionInput) {
  const triggerIndex = input.rows.findIndex((row) => row.id === input.triggerId);
  const request = textOf(input.rows[triggerIndex]?.content).trim();
  const assignments = new Map<string, { member: RoomMember; question: string }>();
  for (const line of request.split('\n').filter((part) => part.trim())) {
    const request = line.trim();
    const [, name, question] = namedRequest.exec(request) ?? taggedRequest.exec(request) ?? [];
    if (
      !name ||
      !question ||
      question.length > 1_000 ||
      isAcknowledgement(question) ||
      !requestWord.test(addressKey(question.replace(/^¿/u, '')))
    )
      return null;
    const targets = input.roster.filter((member) =>
      [member.info.name, member.info.handle].some(
        (alias) => addressKey(alias) === addressKey(name),
      ),
    );
    const [target] = targets;
    if (targets.length !== 1 || !target || assignments.has(target.info.id)) return null;
    assignments.set(target.info.id, { member: target, question });
  }
  return assignments.size ? assignments : null;
}

function answeredMembers(input: RoomSelectionInput) {
  const triggerIndex = input.rows.findIndex((row) => row.id === input.triggerId);
  return new Set(
    input.rows
      .slice(triggerIndex + 1)
      .filter((row) => row.role === 'assistant')
      .map((row) => row.agentId),
  );
}

/** Route only simple, uniquely addressed requests when the entire message has clear assignments. */
export function directedRoomFallback(input: RoomSelectionInput): RoomDecision | null {
  const assignments = addressedAssignments(input);
  if (!assignments) return null;
  const answered = answeredMembers(input);
  const next = [...assignments].find(
    ([id]) => !answered.has(id) && !input.excludedSpeakerIds?.includes(id),
  );
  if (!next) return null;
  const [agentId, { member, question }] = next;
  const soleAddressee = assignments.size === 1;
  if (member.available === false) {
    return {
      action: 'unavailable',
      reason: 'unavailable',
      agentId,
      contribution: null,
      soleAddressee,
    };
  }
  return {
    action: 'speak',
    reason: 'directed',
    agentId,
    contribution: question,
    soleAddressee,
  };
}

/** An open request uses room order, with at most one fallback turn per eligible member. */
export function roomFallback(input: RoomSelectionInput): RoomDecision | null {
  if (addressedAssignments(input)) return directedRoomFallback(input);
  const answered = answeredMembers(input);
  const next = input.roster.find(
    (member) =>
      canConsiderMember(input, member) &&
      member.info.id !== input.lastSpeakerId &&
      !answered.has(member.info.id),
  );
  return next
    ? {
        action: 'speak',
        reason: 'contribution',
        agentId: next.info.id,
        soleAddressee: false,
        contribution: 'Address an essential part of the original request within your own remit.',
      }
    : null;
}
