import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  ApprovalExpiredError,
  type ApprovalDecision,
  type ApprovalDetails,
  type ApprovalEntry,
  type ApprovalGrant,
  type ApprovalOutcome,
  firstPending,
} from './approvals';

/** `set` with `id` in it, or without. */
function mark(set: ReadonlySet<string>, id: string, on: boolean): ReadonlySet<string> {
  const next = new Set(set);
  if (on) next.add(id);
  else next.delete(id);
  return next;
}

/** What the thread and the composer's bar are given to show and answer the questions. */
export interface ApprovalActions {
  readonly entries: readonly ApprovalEntry[];
  /** Who is asking: the agent's name, as the thread names it. */
  readonly agentName: string;
  /** False when the host cannot carry an answer: a question is shown with nothing to press. */
  readonly canAnswer: boolean;
  /** Questions whose answer is on its way: nothing is offered for them until it arrives. */
  readonly sending: ReadonlySet<string>;
  /** Those of `sending` whose answer carries words for the agent: a reply steering the turn. */
  readonly steering: ReadonlySet<string>;
  /** Questions whose answer could not be sent: offered again, with a line saying so. */
  readonly failed: ReadonlySet<string>;
  /** The oldest question still waiting: the one the bar and the shortcuts are about. */
  readonly pending: ApprovalEntry | undefined;
  /** What the person allowed for this session, each to be taken back. Empty until there is one. */
  readonly grants: readonly ApprovalGrant[];
  readonly revokeGrant: (grantId: string) => Promise<void>;
  /** Answers one question, once however often it is pressed. Resolves true when it was sent. */
  readonly decide: (
    entry: ApprovalEntry,
    decision: ApprovalDecision,
    details?: ApprovalDetails,
  ) => Promise<boolean>;
}

export interface UseApprovalActionsInput {
  readonly entries: readonly ApprovalEntry[];
  readonly agentName: string;
  /** Carries the answer to Gemies; rejects with `ApprovalExpiredError` when it is no longer open. */
  readonly onDecide:
    | ((
        entry: ApprovalEntry,
        decision: ApprovalDecision,
        details?: ApprovalDetails,
      ) => Promise<void>)
    | undefined;
  /** The answer is known here: show it now. */
  readonly onSettled: (requestId: string, outcome: ApprovalOutcome, feedback?: string) => void;
  /** Stops the running turn, for the answer that says so (`cancel`). */
  readonly onStopTurn?: () => void;
  /** Where the session's allowances are read and taken back; omitted, none are listed. */
  readonly grants?: {
    readonly agentId: string | undefined;
    readonly conversationId: string | undefined;
    readonly list:
      | ((agentId: string, conversationId: string) => Promise<readonly ApprovalGrant[]>)
      | undefined;
    readonly revoke: ((agentId: string, grantId: string) => Promise<void>) | undefined;
  };
}

/**
 * The answering of the CLI's questions, shared by every place that shows them — the thread's row
 * and the composer's bar — so a question answered in one is answered in both, and pressing it twice,
 * or once in each, sends one answer.
 */
export function useApprovalActions({
  entries,
  agentName,
  onDecide,
  onSettled,
  onStopTurn,
  grants: source,
}: UseApprovalActionsInput): ApprovalActions {
  const [sending, setSending] = useState<ReadonlySet<string>>(() => new Set());
  const [steering, setSteering] = useState<ReadonlySet<string>>(() => new Set());
  const [failed, setFailed] = useState<ReadonlySet<string>>(() => new Set());
  // The guard is a ref: two presses in one frame both see the same render's state.
  const inFlight = useRef(new Set<string>());

  const decide = useCallback(
    async (entry: ApprovalEntry, decision: ApprovalDecision, details?: ApprovalDetails) => {
      const id = entry.requestId;
      if (!onDecide || entry.outcome !== 'pending' || inFlight.current.has(id)) return false;
      inFlight.current.add(id);
      setSending((s) => mark(s, id, true));
      if (details?.feedback) setSteering((s) => mark(s, id, true));
      setFailed((f) => mark(f, id, false));
      try {
        await onDecide(entry, decision, details);
        onSettled(id, decision, details?.feedback);
        if (decision === 'cancel') onStopTurn?.();
        return true;
      } catch (error: unknown) {
        if (error instanceof ApprovalExpiredError) onSettled(id, 'expired');
        else setFailed((f) => mark(f, id, true));
        return false;
      } finally {
        inFlight.current.delete(id);
        setSending((s) => mark(s, id, false));
        setSteering((s) => mark(s, id, false));
      }
    },
    [onDecide, onSettled, onStopTurn],
  );

  const pending = useMemo(() => firstPending(entries), [entries]);

  // The allowances are read when this conversation has one to show: after the person allowed
  // something for the session, or a question was answered by what they allowed earlier.
  const [grants, setGrants] = useState<readonly ApprovalGrant[]>([]);
  const allowed = entries.filter((e) => e.outcome === 'allow_session').length;
  const { agentId, conversationId, list, revoke } = source ?? {};
  useEffect(() => {
    if (allowed === 0 || !list || !agentId || !conversationId) {
      // Nothing to list: keep the same empty list, so nothing is drawn again for it.
      setGrants((current) => (current.length === 0 ? current : []));
      return;
    }
    let current = true;
    list(agentId, conversationId).then(
      (found) => current && setGrants(found),
      // Not being able to list them is not a reason to hide the conversation.
      () => current && setGrants((now) => (now.length === 0 ? now : [])),
    );
    return () => {
      current = false;
    };
  }, [allowed, list, agentId, conversationId]);
  const revokeGrant = useCallback(
    async (grantId: string) => {
      if (!revoke || !agentId) return;
      try {
        await revoke(agentId, grantId);
        setGrants((current) => current.filter((g) => g.id !== grantId));
      } catch {
        // Still allowed, and still listed: the person can press it again.
      }
    },
    [revoke, agentId],
  );

  return useMemo(
    () => ({
      entries,
      agentName,
      canAnswer: onDecide !== undefined,
      sending,
      steering,
      failed,
      pending,
      grants,
      revokeGrant,
      decide,
    }),
    [entries, agentName, onDecide, sending, steering, failed, pending, grants, revokeGrant, decide],
  );
}
