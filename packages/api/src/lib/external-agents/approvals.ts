/**
 * The vocabulary of a coding CLI's permission questions, and the rules that keep an answer honest
 * (Gemies ADR 0043 §5): which answers a question offers, whether the one the person gave is among
 * them, what a session allowance covers, and what the daemon is told.
 *
 * Pure: nothing here reads the database or the socket, so the rules are tested alone and the route,
 * the relay and the stream all apply the same ones.
 */
import {
  EXTERNAL_APPROVAL_FEEDBACK_MAX,
  EXTERNAL_APPROVAL_OPTION_ID_MAX,
  EXTERNAL_APPROVAL_OPTION_LABEL_MAX,
  EXTERNAL_APPROVAL_OPTIONS_MAX,
  EXTERNAL_APPROVAL_DAEMON_SUMMARY_MAX,
  EXTERNAL_APPROVAL_DECISIONS,
  EXTERNAL_APPROVAL_SESSION_TOOLS,
  type ExternalApprovalAnswer,
  type ExternalApprovalDecision,
  type ExternalApprovalGrantScope,
  type ExternalApprovalOption,
} from '../../domain/external-agent.js';

/** What a request is, as far as the rules here care. */
export interface ApprovalSubject {
  readonly tool: string;
  readonly summary?: string | undefined;
  /** The conversation whose session an allowance would belong to; without one nothing can be scoped. */
  readonly conversationId?: string | undefined;
  /** The agent's own options as they were stored; absent when it offered none. */
  readonly options?: readonly ExternalApprovalOption[] | undefined;
}

const isDecision = (value: unknown): value is ExternalApprovalDecision =>
  typeof value === 'string' && (EXTERNAL_APPROVAL_DECISIONS as readonly string[]).includes(value);

// biome-ignore lint/suspicious/noControlCharactersInRegex: an id with a control character is refused, not shown
const CONTROL_CHARACTERS = /[\u0000-\u001f\u007f]/;

/**
 * The options an agent offered, from the wire: each checked, none rewritten. An id is the agent's
 * and passes through exactly, so one that is too long or holds a control character drops the option
 * rather than being cut into a different id; a label is only words for the person and is shortened.
 * `undefined` when the agent offered nothing usable, which is the same as offering nothing.
 */
export function sanitizeApprovalOptions(raw: unknown): ExternalApprovalOption[] | undefined {
  if (!Array.isArray(raw)) return undefined;
  const options: ExternalApprovalOption[] = [];
  for (const item of raw) {
    if (options.length === EXTERNAL_APPROVAL_OPTIONS_MAX) break;
    if (item === null || typeof item !== 'object') continue;
    const { id, kind, label } = item as Record<string, unknown>;
    if (typeof id !== 'string' || id === '' || id.length > EXTERNAL_APPROVAL_OPTION_ID_MAX)
      continue;
    if (CONTROL_CHARACTERS.test(id) || !isDecision(kind)) continue;
    if (options.some((o) => o.id === id)) continue;
    options.push({
      id,
      kind,
      ...(typeof label === 'string' && label.trim() !== ''
        ? { label: label.trim().slice(0, EXTERNAL_APPROVAL_OPTION_LABEL_MAX) }
        : {}),
    });
  }
  return options.length > 0 ? options : undefined;
}

/** An answer that came over the bus, checked: the daemon is only ever sent what `answerOf` makes. */
export function sanitizeAnswer(raw: unknown): ExternalApprovalAnswer | null {
  if (raw === null || typeof raw !== 'object') return null;
  const { decision, outcome, optionId, feedback } = raw as Record<string, unknown>;
  if (decision !== 'allow' && decision !== 'deny') return null;
  return {
    decision,
    ...(isDecision(outcome) ? { outcome } : {}),
    ...(typeof optionId === 'string' && optionId.length <= EXTERNAL_APPROVAL_OPTION_ID_MAX
      ? { optionId }
      : {}),
    ...(typeof feedback === 'string' && feedback.trim() !== ''
      ? { feedback: feedback.slice(0, EXTERNAL_APPROVAL_FEEDBACK_MAX) }
      : {}),
  };
}

/**
 * Whether the person may be offered "allow for this session" for this request. An allowance answers
 * later requests unasked, so it is offered only where the summary is certainly the whole of what is
 * asked: the request belongs to a conversation (whose session scopes it), its tool is named
 * completely by one path or URL (`EXTERNAL_APPROVAL_SESSION_TOOLS`), and that one arrived exactly —
 * not cut, and with no whitespace for the daemon to have collapsed. Anything else, a shell command
 * above all, is answered one at a time.
 */
export function sessionAllowanceOffered(
  subject: ApprovalSubject,
): subject is ApprovalSubject & { summary: string; conversationId: string } {
  const { summary } = subject;
  return (
    subject.conversationId !== undefined &&
    EXTERNAL_APPROVAL_SESSION_TOOLS.includes(subject.tool) &&
    summary !== undefined &&
    summary.length < EXTERNAL_APPROVAL_DAEMON_SUMMARY_MAX &&
    !summary.endsWith('…') &&
    !/\s/.test(summary)
  );
}

const BUILT_IN: readonly ExternalApprovalDecision[] = ['allow', 'allow_session', 'deny', 'cancel'];

/**
 * Every way this request can be answered. The agent's own options when it gave some, passed through
 * with their ids and labels; otherwise the built-in four. Either way a request can always be
 * declined (docs/internals: "ensure every request can be declined"), and `allow_session` is only
 * offered where an allowance can be scoped safely.
 */
export function offeredOptions(subject: ApprovalSubject): ExternalApprovalOption[] {
  const sessionOk = sessionAllowanceOffered(subject);
  const own = (subject.options ?? []).filter((o) => sessionOk || o.kind !== 'allow_session');
  const options: ExternalApprovalOption[] =
    own.length > 0
      ? [...own]
      : BUILT_IN.filter((kind) => sessionOk || kind !== 'allow_session').map((kind) => ({
          id: kind,
          kind,
        }));
  if (!options.some((o) => o.kind === 'deny' || o.kind === 'cancel')) {
    options.push({
      id: options.some((o) => o.id === 'deny') ? 'gemies:deny' : 'deny',
      kind: 'deny',
    });
  }
  return options;
}

/** What the person sent. */
export interface DecisionInput {
  readonly decision: ExternalApprovalDecision;
  readonly optionId?: string | undefined;
  readonly feedback?: string | undefined;
}

export type DecisionCheck =
  | {
      readonly ok: true;
      readonly decision: ExternalApprovalDecision;
      readonly optionId?: string;
      readonly feedback?: string;
    }
  | {
      readonly ok: false;
      readonly reason: 'unknown_option' | 'not_offered' | 'feedback_not_allowed';
    };

/**
 * Whether the answer is one the question offered. An `optionId` must be one of its options, and the
 * `decision` must be what that option means; without one, some offered option must mean the
 * decision. Feedback is for a denial only — an approval has nothing to explain to the agent — and
 * words that are only whitespace are no feedback.
 */
export function checkDecision(
  offered: readonly ExternalApprovalOption[],
  input: DecisionInput,
): DecisionCheck {
  if (input.optionId !== undefined) {
    const option = offered.find((o) => o.id === input.optionId);
    if (!option) return { ok: false, reason: 'unknown_option' };
    if (option.kind !== input.decision) return { ok: false, reason: 'not_offered' };
  } else if (!offered.some((o) => o.kind === input.decision)) {
    return { ok: false, reason: 'not_offered' };
  }
  const feedback = input.feedback?.trim();
  if (feedback !== undefined && feedback !== '') {
    if (input.decision !== 'deny') return { ok: false, reason: 'feedback_not_allowed' };
  }
  return {
    ok: true,
    decision: input.decision,
    ...(input.optionId === undefined ? {} : { optionId: input.optionId }),
    ...(feedback === undefined || feedback === ''
      ? {}
      : { feedback: feedback.slice(0, EXTERNAL_APPROVAL_FEEDBACK_MAX) }),
  };
}

/**
 * The answer as the daemon gets it: the yes or no it has always understood, and beside it what the
 * person actually chose, for a daemon that knows more.
 */
export function answerOf(check: Extract<DecisionCheck, { ok: true }>): ExternalApprovalAnswer {
  const yes = check.decision === 'allow' || check.decision === 'allow_session';
  return {
    decision: yes ? 'allow' : 'deny',
    ...(check.decision === 'allow' || check.decision === 'deny' ? {} : { outcome: check.decision }),
    ...(check.optionId === undefined ? {} : { optionId: check.optionId }),
    ...(check.feedback === undefined ? {} : { feedback: check.feedback }),
  };
}

/**
 * What allowing this request for the session would cover, or `undefined` when it cannot be allowed
 * for one.
 */
export const grantScopeOf = (subject: ApprovalSubject): ExternalApprovalGrantScope | undefined =>
  sessionAllowanceOffered(subject) ? { tool: subject.tool, target: subject.summary } : undefined;
