/**
 * The person's answer to a CLI's permission question (ADR 0043 §5), from the request to the daemon.
 *
 * In this order, so every refusal is true and a repeat is harmless: the question must be this
 * person's; an answer already recorded is repeated (same) or refused (different) without being sent
 * again; the answer must be one the question offered; the daemon must be reachable; and only then is
 * the answer recorded — in one conditional write, so two screens answering at once cannot both win —
 * and sent. "Allow for this session" also records the allowance the next question will be matched
 * against.
 */
import { randomUUID } from 'node:crypto';
import {
  EXTERNAL_APPROVAL_GRANT_TTL_MS,
  type ExternalApprovalAnswer,
} from '../../domain/external-agent.js';
import type { getDb } from '../../db/index.js';
import {
  decideApprovalRequest,
  findApprovalRequest,
  grantApproval,
  type ApprovalRequestRow,
} from '../../db/agents/externalApprovalRepository.js';
import {
  answerOf,
  checkDecision,
  grantScopeOf,
  offeredOptions,
  type DecisionInput,
} from './approvals.js';

export type DecideApprovalOutcome =
  /** Answered by this call, or already answered the same way. */
  | { readonly status: 204 }
  /** The answer is not one the question offered, or is malformed. */
  | { readonly status: 400; readonly error: 'decision_not_offered' }
  /** Not this person's question, never asked, or no longer open: the app shows it as timed out. */
  | { readonly status: 404 }
  /** Answered already, differently. */
  | { readonly status: 409; readonly error: 'already_answered' };

export interface DecideApprovalDeps {
  readonly db: ReturnType<typeof getDb>;
  /** Whether the agent's daemon is connected anywhere. */
  readonly reachable: (agentId: string) => Promise<boolean>;
  readonly answer: (agentId: string, requestId: string, answer: ExternalApprovalAnswer) => void;
  readonly now?: () => Date;
}

const subjectOf = (row: ApprovalRequestRow) => ({
  tool: row.tool,
  ...(row.summary ? { summary: row.summary } : {}),
  ...(row.options ? { options: row.options } : {}),
  ...(row.conversationId ? { conversationId: row.conversationId } : {}),
});

/** Whether a recorded answer is this one: the same choice, option and words. */
const sameAnswer = (
  row: ApprovalRequestRow,
  check: { decision: string; optionId?: string; feedback?: string },
): boolean =>
  row.decision === check.decision &&
  (row.optionId ?? undefined) === check.optionId &&
  (row.feedback ?? undefined) === check.feedback;

export async function decideExternalApproval(
  input: { agentId: string; requestId: string; ownerOxyUserId: string; answer: DecisionInput },
  deps: DecideApprovalDeps,
): Promise<DecideApprovalOutcome> {
  const { db } = deps;
  const now = (deps.now ?? (() => new Date()))();
  const row = await findApprovalRequest(db, input);
  if (!row || row.ownerOxyUserId !== input.ownerOxyUserId) return { status: 404 };

  const check = checkDecision(offeredOptions(subjectOf(row)), input.answer);

  if (row.status === 'decided') {
    // The same answer again is the answer; a different one came too late.
    return check.ok && sameAnswer(row, check)
      ? { status: 204 }
      : { status: 409, error: 'already_answered' };
  }
  if (row.status !== 'pending' || row.expiresAt <= now) return { status: 404 };
  if (!check.ok) return { status: 400, error: 'decision_not_offered' };
  if (!(await deps.reachable(input.agentId))) return { status: 404 };

  const decided = await decideApprovalRequest(db, {
    agentId: input.agentId,
    requestId: input.requestId,
    ownerOxyUserId: input.ownerOxyUserId,
    decision: check.decision,
    ...(check.optionId === undefined ? {} : { optionId: check.optionId }),
    ...(check.feedback === undefined ? {} : { feedback: check.feedback }),
    now,
  });
  if (decided.kind === 'answered') {
    return sameAnswer(decided.row, check)
      ? { status: 204 }
      : { status: 409, error: 'already_answered' };
  }
  if (decided.kind !== 'decided') return { status: 404 };

  // `allow_session` passed the check, so the question offered it and has a scope.
  const scope = check.decision === 'allow_session' ? grantScopeOf(subjectOf(row)) : undefined;
  if (scope && row.conversationId) {
    await grantApproval(db, {
      id: randomUUID(),
      agentId: input.agentId,
      ownerOxyUserId: input.ownerOxyUserId,
      conversationId: row.conversationId,
      ...scope,
      expiresAt: new Date(now.getTime() + EXTERNAL_APPROVAL_GRANT_TTL_MS),
    });
  }
  deps.answer(input.agentId, input.requestId, answerOf(check));
  return { status: 204 };
}
