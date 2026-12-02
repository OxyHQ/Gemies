import { isAcknowledgement } from './contribution.js';
import type { RoomDecision, RoomSelectionInput } from './decision.js';
import type { RoomMember } from './policy.js';
import { textOf } from './transcript.js';

/** One following selection can recover a transient error. A persistent outage ends the round. */
export const MAX_CONSECUTIVE_SELECTION_FAILURES = 2;

const addressKey = (name: string) =>
  name.normalize('NFKD').replace(/\p{M}/gu, '').trim().replace(/^@/u, '').toLowerCase();

const addressedQuestion =
  /^(@?[\p{L}\p{N}][\p{L}\p{N}_. -]{0,78})[,:][ \t]+(¿?[^.!?:;¿\r\n]+[?])$/u;
const questionWord =
  /^(?:what|when|where|why|who|which|how|que|cuando|donde|por que|quien|cual|como)\b/u;

/** Route only simple, uniquely addressed questions when the entire request has clear assignments. */
export function directedRoomFallback(input: RoomSelectionInput): RoomDecision | null {
  const triggerIndex = input.rows.findIndex((row) => row.id === input.triggerId);
  const request = textOf(input.rows[triggerIndex]?.content).trim();
  const assignments = new Map<string, { member: RoomMember; question: string }>();
  for (const line of request.split('\n')) {
    const [, name, question] = addressedQuestion.exec(line.trim()) ?? [];
    if (
      !name ||
      !question ||
      question.length > 1_000 ||
      isAcknowledgement(question) ||
      !questionWord.test(addressKey(question.replace(/^¿/u, '')))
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
  const answered = new Set(
    input.rows
      .slice(triggerIndex + 1)
      .filter((row) => row.role === 'assistant')
      .map((row) => row.agentId),
  );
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
