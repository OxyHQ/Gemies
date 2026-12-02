import { and, desc, eq, gt, inArray, isNull, lt, lte, ne, or, sql } from 'drizzle-orm';
import { approvalOriginKey, type ApprovalScope } from '../../domain/action-approval';
import { lockMessageThread } from '../chat/messageLock';
import type { ApiDatabase, Executor } from '../index';
import { agentSessions } from '../schema/agent-sessions';
import { actionApprovals } from '../schema/action-approvals';

export type ActionApproval = typeof actionApprovals.$inferSelect;
type NewActionApproval = typeof actionApprovals.$inferInsert;

function requestKeyOf(row: Pick<ActionApproval, 'requestKey' | 'origin' | 'originId'>) {
  return row.requestKey ?? approvalOriginKey(row.origin, row.originId);
}

async function hasRejection(
  db: Executor,
  owner: string,
  scope: ApprovalScope,
  intentFingerprint?: string | null,
) {
  const ancestry = scope.ancestors.length
    ? inArray(
        sql<string>`${actionApprovals.origin} || ':' || ${actionApprovals.originId}`,
        scope.ancestors,
      )
    : undefined;
  const exact = intentFingerprint
    ? eq(actionApprovals.intentFingerprint, intentFingerprint)
    : undefined;
  if (!ancestry && !exact) return false;
  const [rejected] = await db
    .select({ id: actionApprovals.id })
    .from(actionApprovals)
    .where(
      and(
        eq(actionApprovals.oxyUserId, owner),
        eq(actionApprovals.requestKey, scope.requestKey),
        eq(actionApprovals.status, 'rejected'),
        or(ancestry, exact),
      ),
    )
    .limit(1);
  return rejected !== undefined;
}

export function hasRejectedApprovalAncestor(db: Executor, owner: string, scope: ApprovalScope) {
  return hasRejection(db, owner, scope);
}

type ScopedDraft = NewActionApproval & { requestKey: string; ancestorOriginKeys: string[] };

export async function draftUnlessVetoed(db: ApiDatabase, draft: ScopedDraft) {
  return db.transaction(async (tx) => {
    await lockMessageThread(tx, draft.oxyUserId, draft.requestKey);
    if (await vetoOf(tx, draft)) return { veto: 'rejected' } as const;
    return { row: await insertActionApproval(tx, draft) } as const;
  });
}

export async function insertActionApproval(db: Executor, draft: NewActionApproval) {
  const [inserted] = await db
    .insert(actionApprovals)
    .values(draft)
    .onConflictDoNothing({
      target: [actionApprovals.oxyUserId, actionApprovals.origin, actionApprovals.originId],
    })
    .returning();
  return inserted ?? findOriginApproval(db, draft.oxyUserId, draft.origin, draft.originId);
}

export async function findOriginApproval(
  db: Executor,
  userId: string,
  origin: ActionApproval['origin'],
  originId: string,
) {
  const [row] = await db
    .select()
    .from(actionApprovals)
    .where(
      and(
        eq(actionApprovals.oxyUserId, userId),
        eq(actionApprovals.origin, origin),
        eq(actionApprovals.originId, originId),
      ),
    );
  return row ?? null;
}

export async function getActionApproval(db: Executor, userId: string, id: string) {
  const [row] = await db
    .select()
    .from(actionApprovals)
    .where(and(eq(actionApprovals.oxyUserId, userId), eq(actionApprovals.id, id)));
  return row ?? null;
}

export function listActionApprovals(db: Executor, userId: string, conversationId?: string) {
  return db
    .select()
    .from(actionApprovals)
    .where(
      and(
        eq(actionApprovals.oxyUserId, userId),
        conversationId !== undefined
          ? eq(actionApprovals.conversationId, conversationId)
          : and(eq(actionApprovals.status, 'pending'), gt(actionApprovals.expiresAt, new Date())),
      ),
    )
    .orderBy(desc(actionApprovals.createdAt), desc(actionApprovals.id))
    .limit(100);
}

export async function expireActionApprovals(db: Executor, now: Date, id?: string) {
  await db
    .update(actionApprovals)
    .set({ status: 'expired', decidedAt: now, finishedAt: now })
    .where(
      and(
        id === undefined ? undefined : eq(actionApprovals.id, id),
        eq(actionApprovals.status, 'pending'),
        lte(actionApprovals.expiresAt, now),
      ),
    );
}

export async function decideActionApproval(
  db: ApiDatabase,
  userId: string,
  id: string,
  decision: 'approved' | 'rejected',
  now = new Date(),
) {
  return db.transaction(async (tx) => {
    const initial = await getActionApproval(tx, userId, id);
    if (!initial || initial.status !== 'pending') return initial;
    await lockMessageThread(tx, userId, requestKeyOf(initial));
    const row = await getActionApproval(tx, userId, id);
    if (!row || row.status !== 'pending') return row;
    if (row.expiresAt <= now) {
      await expireActionApprovals(tx, now, id);
      return getActionApproval(tx, userId, id);
    }
    const status = decision === 'approved' && (await vetoOf(tx, row)) ? 'rejected' : decision;
    const [decided] = await tx
      .update(actionApprovals)
      .set({
        status,
        decidedBy: userId,
        decidedAt: now,
        ...(status === 'approved' ? {} : { finishedAt: now }),
      })
      .where(
        and(
          eq(actionApprovals.id, id),
          eq(actionApprovals.oxyUserId, userId),
          eq(actionApprovals.status, 'pending'),
        ),
      )
      .returning();
    return decided ?? getActionApproval(tx, userId, id);
  });
}

function vetoOf(
  db: Executor,
  row: Pick<ActionApproval, 'oxyUserId' | 'origin' | 'originId' | 'requestKey'> &
    Partial<Pick<ActionApproval, 'ancestorOriginKeys' | 'intentFingerprint'>>,
) {
  return hasRejection(
    db,
    row.oxyUserId,
    {
      requestKey: requestKeyOf(row),
      ancestors: row.ancestorOriginKeys ?? [],
    },
    row.intentFingerprint,
  );
}

export async function claimActionExecution(
  db: ApiDatabase,
  approval: Pick<ActionApproval, 'id' | 'oxyUserId'>,
) {
  return db.transaction(async (tx) => {
    const row = await getActionApproval(tx, approval.oxyUserId, approval.id);
    if (!row || row.status !== 'approved') return null;
    await lockMessageThread(tx, row.oxyUserId, requestKeyOf(row));
    const now = new Date();
    const veto = await vetoOf(tx, row);
    const [claimed] = await tx
      .update(actionApprovals)
      .set(
        veto ? { status: 'rejected', finishedAt: now } : { status: 'executing', executingAt: now },
      )
      .where(and(eq(actionApprovals.id, row.id), eq(actionApprovals.status, 'approved')))
      .returning();
    return claimed ?? null;
  });
}

export async function claimChannelApprovalReply(db: Executor, id: string) {
  const [row] = await db
    .update(actionApprovals)
    .set({ channelReplyClaimedAt: new Date() })
    .where(and(eq(actionApprovals.id, id), isNull(actionApprovals.channelReplyClaimedAt)))
    .returning({ id: actionApprovals.id });
  return row !== undefined;
}

export async function settleActionExecution(
  db: Executor,
  id: string,
  outcome: { status: 'executed'; result: unknown } | { status: 'failed'; error: string },
) {
  const [row] = await db
    .update(actionApprovals)
    .set({ ...outcome, finishedAt: new Date() })
    .where(and(eq(actionApprovals.id, id), eq(actionApprovals.status, 'executing')))
    .returning();
  return row ?? null;
}

/** Never retry an effect after losing its worker and the upstream receipt. */
export async function failInterruptedExecutions(db: Executor, before: Date) {
  await db
    .update(actionApprovals)
    .set({
      status: 'failed',
      error: 'The provider outcome is unknown. The action will not run again.',
      finishedAt: new Date(),
    })
    .where(and(eq(actionApprovals.status, 'executing'), lt(actionApprovals.executingAt, before)));
}

export async function parkActionOrigin(
  db: Executor,
  id: string,
  usage?: { promptTokens: number; completionTokens: number; totalTokens: number },
) {
  await db
    .update(actionApprovals)
    .set({
      parkedAt: new Date(),
      parkedPromptTokens: usage?.promptTokens,
      parkedCompletionTokens: usage?.completionTokens,
      parkedTotalTokens: usage?.totalTokens,
    })
    .where(and(eq(actionApprovals.id, id), isNull(actionApprovals.parkedAt)));
}

function readyToResume(now: Date) {
  return and(
    ne(actionApprovals.status, 'pending'),
    ne(actionApprovals.status, 'executing'),
    isNull(actionApprovals.resumedAt),
    sql`not exists (select 1 from ${agentSessions}
      where ${agentSessions.id} = ${actionApprovals.sessionId}
        and ${agentSessions.runnerLeaseExpiresAt} > ${now.toISOString()}::timestamptz)`,
    or(isNull(actionApprovals.resumeUntil), lte(actionApprovals.resumeUntil, now)),
    or(
      lte(actionApprovals.parkedAt, now),
      // Recovery when the original worker stopped between saving the draft and parking the run.
      lte(actionApprovals.createdAt, new Date(now.getTime() - 3 * 60_000)),
    ),
  );
}

export function listActionContinuations(db: Executor, now: Date) {
  return db
    .select({ id: actionApprovals.id })
    .from(actionApprovals)
    .where(readyToResume(now))
    .orderBy(actionApprovals.createdAt)
    .limit(30);
}

export async function claimActionContinuation(db: Executor, id: string, now: Date) {
  const [row] = await db
    .update(actionApprovals)
    .set({ resumeUntil: new Date(now.getTime() + 5 * 60_000) })
    .where(and(eq(actionApprovals.id, id), readyToResume(now)))
    .returning();
  return row ?? null;
}

export async function finishActionContinuation(db: Executor, claim: ActionApproval) {
  if (!claim.resumeUntil) return;
  await db
    .update(actionApprovals)
    .set({ resumedAt: new Date(), resumeUntil: null })
    .where(
      and(eq(actionApprovals.id, claim.id), eq(actionApprovals.resumeUntil, claim.resumeUntil)),
    );
}
