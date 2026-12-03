/**
 * The permission questions of one streamed turn with an external agent (ADR 0043 §5): each is kept
 * as it is asked, answered without asking when the person allowed it for the session, shown to the
 * conversation with the answers it offers, and closed when the turn ends however it ends.
 *
 * The daemon's frames arrive one at a time and the stream writes in order, so the work is chained:
 * a question is stored before its answer can be matched, and the turn's end waits for both.
 */
import type {
  ExternalApprovalAnswer,
  ExternalApprovalEvent,
  ExternalApprovalOption,
  ExternalApprovalOutcome,
} from '../../domain/external-agent.js';
import { log } from '../logger.js';
import { answerOf, grantScopeOf, offeredOptions } from './approvals.js';
import type { getDb } from '../../db/index.js';
import {
  closeApprovalRequest,
  closeTurnApprovals,
  decideApprovalRequest,
  findApprovalRequest,
  hasApprovalGrant,
  recordApprovalRequest,
} from '../../db/agents/externalApprovalRepository.js';

/** What the conversation's stream is told. */
export type ApprovalStreamEvent =
  | {
      readonly kind: 'request';
      readonly requestId: string;
      readonly tool: string;
      readonly summary?: string;
      readonly expiresAt: string;
      readonly options: readonly ExternalApprovalOption[];
    }
  | {
      readonly kind: 'resolved';
      readonly requestId: string;
      readonly outcome: ExternalApprovalOutcome;
      /** The person did not answer: their earlier "allow for this session" did. */
      readonly auto?: true;
    };

export interface TurnApprovalsInput {
  readonly agentId: string;
  readonly ownerOxyUserId: string;
  /** The conversation whose session a "for this session" answer belongs to. */
  readonly conversationId?: string;
  /** The stream carrying the questions: what ends with it is closed with it. */
  readonly turnId: string;
  readonly emit: (event: ApprovalStreamEvent) => void;
}

/** What the tracker needs from outside, so a test can stand in for the database and the socket. */
export interface TurnApprovalsDeps {
  readonly db: ReturnType<typeof getDb>;
  readonly answer: (agentId: string, requestId: string, answer: ExternalApprovalAnswer) => void;
  readonly now?: () => Date;
}

export interface TurnApprovals {
  /** What the daemon says about a question: it was asked, or it closed. */
  onApproval(event: ExternalApprovalEvent): void;
  /** The turn is over (completed, stopped, failed, or its daemon went away): nothing stays open. */
  close(): Promise<void>;
}

export function createTurnApprovals(
  input: TurnApprovalsInput,
  deps: TurnApprovalsDeps,
): TurnApprovals {
  const { db } = deps;
  const now = deps.now ?? (() => new Date());
  let chain: Promise<void> = Promise.resolve();
  const enqueue = (work: () => Promise<void>): void => {
    chain = chain.then(work).catch((err: unknown) => {
      log.general.warn({ err, agentId: input.agentId }, 'Could not keep a permission question');
    });
  };

  const handleRequest = async (event: Extract<ExternalApprovalEvent, { kind: 'request' }>) => {
    const subject = {
      tool: event.tool,
      ...(event.summary ? { summary: event.summary } : {}),
      ...(event.options ? { options: event.options } : {}),
      conversationId: input.conversationId,
    };
    await recordApprovalRequest(db, {
      agentId: input.agentId,
      requestId: event.requestId,
      ownerOxyUserId: input.ownerOxyUserId,
      ...(input.conversationId ? { conversationId: input.conversationId } : {}),
      turnId: input.turnId,
      tool: event.tool,
      ...(event.summary ? { summary: event.summary } : {}),
      ...(event.options ? { options: event.options } : {}),
      expiresAt: new Date(event.expiresAt),
    });
    const options = offeredOptions(subject);
    const request: ApprovalStreamEvent = {
      kind: 'request',
      requestId: event.requestId,
      tool: event.tool,
      ...(event.summary ? { summary: event.summary } : {}),
      expiresAt: event.expiresAt,
      options,
    };

    // The person already allowed exactly this for the session: answer without asking, and say so.
    const scope = grantScopeOf(subject);
    if (
      input.conversationId !== undefined &&
      scope !== undefined &&
      (await hasApprovalGrant(db, {
        agentId: input.agentId,
        conversationId: input.conversationId,
        ...scope,
        now: now(),
      }))
    ) {
      const decided = await decideApprovalRequest(db, {
        agentId: input.agentId,
        requestId: event.requestId,
        ownerOxyUserId: input.ownerOxyUserId,
        decision: 'allow_session',
        now: now(),
      });
      if (decided.kind === 'decided') {
        deps.answer(
          input.agentId,
          event.requestId,
          answerOf({ ok: true, decision: 'allow_session' }),
        );
        input.emit(request);
        input.emit({
          kind: 'resolved',
          requestId: event.requestId,
          outcome: 'allow_session',
          auto: true,
        });
        return;
      }
    }
    input.emit(request);
  };

  const handleResolved = async (event: Extract<ExternalApprovalEvent, { kind: 'resolved' }>) => {
    const row = await findApprovalRequest(db, {
      agentId: input.agentId,
      requestId: event.requestId,
    });
    // The person's answer repeats as the daemon echoes it, as what they chose rather than the
    // yes or no the daemon knows.
    if (row?.status === 'decided' && row.decision) {
      input.emit({ kind: 'resolved', requestId: event.requestId, outcome: row.decision });
      return;
    }
    // Nobody answered: it timed out, or the daemon denied it because the turn was cut short.
    const outcome = event.decision === 'expired' ? 'expired' : 'ended';
    await closeApprovalRequest(db, {
      agentId: input.agentId,
      requestId: event.requestId,
      status: outcome,
    });
    input.emit({ kind: 'resolved', requestId: event.requestId, outcome });
  };

  return {
    onApproval(event) {
      enqueue(() => (event.kind === 'request' ? handleRequest(event) : handleResolved(event)));
    },
    async close() {
      await chain;
      try {
        const closed = await closeTurnApprovals(db, {
          agentId: input.agentId,
          turnId: input.turnId,
        });
        for (const requestId of closed)
          input.emit({ kind: 'resolved', requestId, outcome: 'ended' });
      } catch (err: unknown) {
        log.general.warn(
          { err, agentId: input.agentId },
          "Could not close a turn's permission questions",
        );
      }
    },
  };
}
