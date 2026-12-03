import { and, asc, eq, gt } from 'drizzle-orm';
import type { ApiDatabase } from '../index.js';
import { externalApprovalGrants, externalApprovalRequests } from '../schema/external-approvals.js';
import type {
  ExternalApprovalDecision,
  ExternalApprovalGrantScope,
  ExternalApprovalOption,
} from '../../domain/external-agent.js';

export type ApprovalRequestRow = typeof externalApprovalRequests.$inferSelect;

/** A question the CLI asked, as the stream saw it. First write wins: a replayed frame changes nothing. */
export async function recordApprovalRequest(
  db: ApiDatabase,
  input: {
    agentId: string;
    requestId: string;
    ownerOxyUserId: string;
    conversationId?: string;
    turnId: string;
    tool: string;
    summary?: string;
    options?: readonly ExternalApprovalOption[];
    expiresAt: Date;
  },
): Promise<void> {
  const { options, ...rest } = input;
  await db
    .insert(externalApprovalRequests)
    .values({ ...rest, ...(options ? { options: [...options] } : {}) })
    .onConflictDoNothing();
}

export async function findApprovalRequest(
  db: ApiDatabase,
  input: { agentId: string; requestId: string },
): Promise<ApprovalRequestRow | undefined> {
  const [row] = await db
    .select()
    .from(externalApprovalRequests)
    .where(
      and(
        eq(externalApprovalRequests.agentId, input.agentId),
        eq(externalApprovalRequests.requestId, input.requestId),
      ),
    )
    .limit(1);
  return row;
}

/** What answering a question came to. */
export type DecideApprovalResult =
  /** This call answered it. */
  | { kind: 'decided'; row: ApprovalRequestRow }
  /** It was already answered; `row` says how, so a repeat of the same answer can be told from another. */
  | { kind: 'answered'; row: ApprovalRequestRow }
  /** It is no longer open: timed out, or closed with its turn. */
  | { kind: 'closed' }
  | { kind: 'missing' };

/**
 * Answers a waiting question in ONE conditional UPDATE, so two screens answering at once cannot
 * both win: the first writes, the second reads what the first wrote.
 */
export async function decideApprovalRequest(
  db: ApiDatabase,
  input: {
    agentId: string;
    requestId: string;
    ownerOxyUserId: string;
    decision: ExternalApprovalDecision;
    optionId?: string;
    feedback?: string;
    now: Date;
  },
): Promise<DecideApprovalResult> {
  const [won] = await db
    .update(externalApprovalRequests)
    .set({
      status: 'decided',
      decision: input.decision,
      optionId: input.optionId ?? null,
      feedback: input.feedback ?? null,
      decidedAt: input.now,
    })
    .where(
      and(
        eq(externalApprovalRequests.agentId, input.agentId),
        eq(externalApprovalRequests.requestId, input.requestId),
        eq(externalApprovalRequests.ownerOxyUserId, input.ownerOxyUserId),
        eq(externalApprovalRequests.status, 'pending'),
        gt(externalApprovalRequests.expiresAt, input.now),
      ),
    )
    .returning();
  if (won) return { kind: 'decided', row: won };
  const row = await findApprovalRequest(db, input);
  if (!row || row.ownerOxyUserId !== input.ownerOxyUserId) return { kind: 'missing' };
  return row.status === 'decided' ? { kind: 'answered', row } : { kind: 'closed' };
}

/**
 * Closes what a turn left waiting, and says which questions that was so each can be shown closed.
 * Only a question still waiting changes: an answer already given stands.
 */
export async function closeTurnApprovals(
  db: ApiDatabase,
  input: { agentId: string; turnId: string },
): Promise<string[]> {
  const rows = await db
    .update(externalApprovalRequests)
    .set({ status: 'ended' })
    .where(
      and(
        eq(externalApprovalRequests.agentId, input.agentId),
        eq(externalApprovalRequests.turnId, input.turnId),
        eq(externalApprovalRequests.status, 'pending'),
      ),
    )
    .returning({ requestId: externalApprovalRequests.requestId });
  return rows.map((r) => r.requestId);
}

/**
 * Closes one question nobody answered: it timed out (`expired`), or its turn went on without it
 * (`ended`). Only a question still waiting changes; true when it was.
 */
export async function closeApprovalRequest(
  db: ApiDatabase,
  input: { agentId: string; requestId: string; status: 'expired' | 'ended' },
): Promise<boolean> {
  const rows = await db
    .update(externalApprovalRequests)
    .set({ status: input.status })
    .where(
      and(
        eq(externalApprovalRequests.agentId, input.agentId),
        eq(externalApprovalRequests.requestId, input.requestId),
        eq(externalApprovalRequests.status, 'pending'),
      ),
    )
    .returning({ requestId: externalApprovalRequests.requestId });
  return rows.length > 0;
}

// ---- what the person allowed for the session ------------------------------------------------------

export type ApprovalGrantRow = typeof externalApprovalGrants.$inferSelect;

/**
 * Allows one tool on one target for a conversation's session. Allowing it again renews the
 * deadline rather than stacking a second row.
 */
export async function grantApproval(
  db: ApiDatabase,
  input: ExternalApprovalGrantScope & {
    id: string;
    agentId: string;
    ownerOxyUserId: string;
    conversationId: string;
    expiresAt: Date;
  },
): Promise<void> {
  await db
    .insert(externalApprovalGrants)
    .values(input)
    .onConflictDoUpdate({
      target: [
        externalApprovalGrants.agentId,
        externalApprovalGrants.conversationId,
        externalApprovalGrants.tool,
        externalApprovalGrants.target,
      ],
      set: { expiresAt: input.expiresAt },
    });
}

/** Whether a live allowance covers this tool on this target in this session. */
export async function hasApprovalGrant(
  db: ApiDatabase,
  input: ExternalApprovalGrantScope & { agentId: string; conversationId: string; now: Date },
): Promise<boolean> {
  const rows = await db
    .select({ id: externalApprovalGrants.id })
    .from(externalApprovalGrants)
    .where(
      and(
        eq(externalApprovalGrants.agentId, input.agentId),
        eq(externalApprovalGrants.conversationId, input.conversationId),
        eq(externalApprovalGrants.tool, input.tool),
        eq(externalApprovalGrants.target, input.target),
        gt(externalApprovalGrants.expiresAt, input.now),
      ),
    )
    .limit(1);
  return rows.length > 0;
}

/** The live allowances of one conversation's session, oldest first. */
export async function listApprovalGrants(
  db: ApiDatabase,
  input: { agentId: string; ownerOxyUserId: string; conversationId: string; now: Date },
): Promise<ApprovalGrantRow[]> {
  return db
    .select()
    .from(externalApprovalGrants)
    .where(
      and(
        eq(externalApprovalGrants.agentId, input.agentId),
        eq(externalApprovalGrants.ownerOxyUserId, input.ownerOxyUserId),
        eq(externalApprovalGrants.conversationId, input.conversationId),
        gt(externalApprovalGrants.expiresAt, input.now),
      ),
    )
    .orderBy(asc(externalApprovalGrants.createdAt));
}

/** Takes one allowance back. True when it was the person's and was still there. */
export async function revokeApprovalGrant(
  db: ApiDatabase,
  input: { id: string; agentId: string; ownerOxyUserId: string },
): Promise<boolean> {
  const rows = await db
    .delete(externalApprovalGrants)
    .where(
      and(
        eq(externalApprovalGrants.id, input.id),
        eq(externalApprovalGrants.agentId, input.agentId),
        eq(externalApprovalGrants.ownerOxyUserId, input.ownerOxyUserId),
      ),
    )
    .returning({ id: externalApprovalGrants.id });
  return rows.length > 0;
}

/** Every allowance of an agent goes with its link: nothing it allowed outlives it. */
export async function revokeAgentApprovalGrants(db: ApiDatabase, agentId: string): Promise<void> {
  await db.delete(externalApprovalGrants).where(eq(externalApprovalGrants.agentId, agentId));
}
