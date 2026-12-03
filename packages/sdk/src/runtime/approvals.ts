/**
 * A coding CLI asking its own user for permission, in the conversation (Gemies ADR 0043 §5).
 *
 * During a turn with an external agent (Claude Code on the person's computer), the CLI may stop and
 * ask whether it can run something there. The turn waits; the stream carries two named events:
 *
 *   `alia.cli_permission_request`   the CLI asks: which tool, on what, and the answers it offers.
 *   `alia.cli_permission_resolved`  the answer was given, or the time ran out, or the turn ended.
 *
 * This is the third-party CLI's prompt to the person who runs it, on their own machine. It is not
 * an Oxy grant: nothing here reaches Oxy, and the SDK does not know the endpoint that carries the
 * answer — the host does (`GemieRuntimeHost.onApprovalDecision`).
 */

/**
 * What the person answers with:
 *
 *   `allow`          this once.
 *   `allow_session`  this tool on this target for the rest of the conversation's session.
 *   `deny`           no; with the words the agent is told, when there are any.
 *   `cancel`         no, and stop the turn.
 */
export type ApprovalDecision = 'allow' | 'allow_session' | 'deny' | 'cancel';

/** How a question ended: an answer, a timeout, or the turn going on (or ending) without one. */
export type ApprovalOutcome = ApprovalDecision | 'expired' | 'ended';

/**
 * One way to answer. `id` and `label` are the agent's own when it offered the option: the label is
 * shown as given and the id goes back as given. A built-in option has no `label`; the thread names
 * it in the person's language.
 */
export interface ApprovalOption {
  readonly id: string;
  readonly kind: ApprovalDecision;
  readonly label?: string;
}

/** What a host's `onApprovalDecision` carries beside the decision. */
export interface ApprovalDetails {
  /** The agent's option the person picked; absent for a built-in answer. */
  readonly optionId?: string;
  /** Words for the agent, with a denial. */
  readonly feedback?: string;
}

export interface ApprovalRequest {
  readonly requestId: string;
  readonly agentId: string;
  /** The CLI's tool: `Bash`, `Edit`, … */
  readonly tool: string;
  /** What it would act on (a command, a path), as the daemon reported it. */
  readonly summary?: string;
  /** ISO time after which the CLI is told no. */
  readonly expiresAt: string;
  /** What can be answered. Always at least one way to say no. */
  readonly options: readonly ApprovalOption[];
}

/** A request and where it stands: waiting for the person, or how it ended. */
export interface ApprovalEntry extends ApprovalRequest {
  readonly outcome: 'pending' | ApprovalOutcome;
  /** The person did not answer: their earlier "allow for this session" did. */
  readonly auto?: boolean;
  /** What the person told the agent with a denial, kept to show beside the answer. */
  readonly feedback?: string;
}

const text = (value: unknown, max: number): string | undefined =>
  typeof value === 'string' && value !== '' ? value.slice(0, max) : undefined;

const DECISIONS: readonly ApprovalDecision[] = ['allow', 'allow_session', 'deny', 'cancel'];
const isDecision = (value: unknown): value is ApprovalDecision =>
  typeof value === 'string' && (DECISIONS as readonly string[]).includes(value);

/** What a server that predates the options offers: a yes and a no. */
export const DEFAULT_APPROVAL_OPTIONS: readonly ApprovalOption[] = [
  { id: 'allow', kind: 'allow' },
  { id: 'deny', kind: 'deny' },
];

/**
 * The options in a request frame, as given. Ids and labels are the agent's: they are not rewritten,
 * only bounded. An option without a usable id or kind is dropped; a request that is left with no
 * way to say no gets one, so a card never traps the person.
 */
function parseOptions(raw: unknown): readonly ApprovalOption[] {
  if (!Array.isArray(raw)) return DEFAULT_APPROVAL_OPTIONS;
  const options: ApprovalOption[] = [];
  for (const item of raw.slice(0, 8)) {
    if (item === null || typeof item !== 'object') continue;
    const { id, kind, label } = item as Record<string, unknown>;
    if (typeof id !== 'string' || id === '' || id.length > 80 || !isDecision(kind)) continue;
    if (options.some((o) => o.id === id)) continue;
    const shown = text(label, 80)?.trim();
    options.push({ id, kind, ...(shown ? { label: shown } : {}) });
  }
  if (options.length === 0) return DEFAULT_APPROVAL_OPTIONS;
  if (!options.some((o) => o.kind === 'deny' || o.kind === 'cancel')) {
    options.push({
      id: options.some((o) => o.id === 'deny') ? 'gemies:deny' : 'deny',
      kind: 'deny',
    });
  }
  return options;
}

/** The request in an `alia.cli_permission_request` frame, or `null` when the frame is not one. */
export function parseApprovalRequest(data: unknown): ApprovalRequest | null {
  if (data === null || typeof data !== 'object') return null;
  const d = data as Record<string, unknown>;
  const requestId = text(d.requestId, 100);
  const agentId = text(d.agentId, 100);
  const tool = text(d.tool, 80);
  const expiresAt = text(d.expiresAt, 40);
  if (!requestId || !agentId || !tool || !expiresAt || Number.isNaN(Date.parse(expiresAt))) {
    return null;
  }
  const summary = text(d.summary, 200);
  return {
    requestId,
    agentId,
    tool,
    ...(summary ? { summary } : {}),
    expiresAt,
    options: parseOptions(d.options),
  };
}

/** The answer in an `alia.cli_permission_resolved` frame, or `null` when the frame is not one. */
export function parseApprovalResolved(
  data: unknown,
): { requestId: string; outcome: ApprovalOutcome; auto: boolean } | null {
  if (data === null || typeof data !== 'object') return null;
  const d = data as Record<string, unknown>;
  const requestId = text(d.requestId, 100);
  if (!requestId) return null;
  const decision = d.decision;
  if (!isDecision(decision) && decision !== 'expired' && decision !== 'ended') return null;
  return { requestId, outcome: decision, auto: d.auto === true };
}

/** A request arrived: waiting, once. A repeat of one already here changes nothing. */
export function withApprovalRequest(
  list: readonly ApprovalEntry[],
  request: ApprovalRequest,
): ApprovalEntry[] {
  if (list.some((entry) => entry.requestId === request.requestId)) return [...list];
  return [...list, { ...request, outcome: 'pending' }];
}

/** A request was answered. The first answer stands; an unknown request is ignored. */
export function withApprovalOutcome(
  list: readonly ApprovalEntry[],
  requestId: string,
  outcome: ApprovalOutcome,
  extras: { readonly auto?: boolean; readonly feedback?: string } = {},
): ApprovalEntry[] {
  return list.map((entry) =>
    entry.requestId === requestId && entry.outcome === 'pending'
      ? {
          ...entry,
          outcome,
          ...(extras.auto ? { auto: true } : {}),
          ...(extras.feedback ? { feedback: extras.feedback } : {}),
        }
      : entry,
  );
}

/**
 * Every question still waiting ends as `outcome`. For the moments the stream cannot say it itself
 * — it broke, the person stopped the turn, the conversation changed — so no card stays pressable
 * for a request nobody is waiting on.
 */
export function settlePending(
  list: readonly ApprovalEntry[],
  outcome: ApprovalOutcome,
): ApprovalEntry[] {
  return list.some((entry) => entry.outcome === 'pending')
    ? list.map((entry) => (entry.outcome === 'pending' ? { ...entry, outcome } : entry))
    : [...list];
}

/** What the person is being asked now: the oldest question still waiting, or `undefined`. */
export const firstPending = (list: readonly ApprovalEntry[]): ApprovalEntry | undefined =>
  list.find((entry) => entry.outcome === 'pending');

/**
 * What the person allowed for the rest of a conversation's session: one tool on one path or URL,
 * until `expiresAt` or until they take it back.
 */
export interface ApprovalGrant {
  readonly id: string;
  readonly tool: string;
  /** The path or URL allowed. */
  readonly target: string;
  readonly expiresAt: string;
}

/**
 * What a host's `onApprovalDecision` rejects with when the question is no longer open (answered
 * elsewhere, or its time ran out): the card then reads "Timed out" instead of offering a retry.
 */
export class ApprovalExpiredError extends Error {
  constructor() {
    super('The approval request is no longer open');
    this.name = 'ApprovalExpiredError';
  }
}

/**
 * The options in the order they are laid out: no on the left, yes on the right, as a pair of
 * buttons reads. Options of one kind keep the agent's own order.
 */
const LAYOUT_RANK: Record<ApprovalDecision, number> = {
  cancel: 0,
  deny: 1,
  allow_session: 2,
  allow: 3,
};
export const orderedApprovalOptions = (options: readonly ApprovalOption[]): ApprovalOption[] =>
  [...options].sort((a, b) => LAYOUT_RANK[a.kind] - LAYOUT_RANK[b.kind]);

/**
 * What an option says. The agent's own label is shown exactly as it gave it; a built-in option is
 * named by the person's language (`chat.approval.option.<kind>`).
 */
export const approvalOptionLabel = (option: ApprovalOption, t: (key: string) => string): string =>
  option.label ?? t(`chat.approval.option.${option.kind}`);

/** The option to send for a decision: the first the question offers of that kind. */
export const optionOfKind = (
  entry: Pick<ApprovalEntry, 'options'>,
  kind: ApprovalDecision,
): ApprovalOption | undefined => entry.options.find((o) => o.kind === kind);
