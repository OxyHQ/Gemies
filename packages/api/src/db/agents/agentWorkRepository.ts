import type { ApprovalScope } from '../../domain/action-approval.js';
import { randomUUID } from 'node:crypto';
import { and, desc, eq, gt, lte, or, sql } from 'drizzle-orm';
import { readInboxWakesPerHour } from '../../domain/agent';
import type { ApiDatabase, Executor } from '../index';
import { agents } from '../schema/agents';
import { agentWorkItems } from '../schema/agent-work';
import { agentSessions } from '../schema/agent-sessions';
import {
  hasFreshInboxItems,
  inboxWakeEnabled,
  takeInboxItems,
  type AgentInboxItemRow,
} from './agentInboxRepository';

/** Serialize admission for this actor, including across replicas. No network calls while held. */
export async function lockAgentWork(db: Executor, agentId: string) {
  await db.select({ id: agents.id }).from(agents).where(eq(agents.id, agentId)).for('update');
}

const WAKE_WINDOW_MS = 60 * 60_000;

type WakeAdmission = { kind: 'idle' | 'busy' | 'accepted' } | { kind: 'capped'; retryAt: Date };

/** Acknowledge the inbox and create its work together, within the gemie's rolling wake budget. */
export async function acceptInboxWake(
  db: ApiDatabase,
  agentId: string,
  now: Date,
  render: (items: AgentInboxItemRow[]) => string,
): Promise<WakeAdmission> {
  return db.transaction(async (tx) => {
    await lockAgentWork(tx, agentId);
    const [agent] = await tx
      .select({
        owner: agents.ownerOxyAccountId,
        config: agents.archetypeConfig,
      })
      .from(agents)
      .where(and(eq(agents.id, agentId), inboxWakeEnabled(), hasFreshInboxItems(now)));
    if (!agent?.owner) return { kind: 'idle' };

    // A terminal session releases its inbox work slot before the next wake, even when the
    // periodic dispatcher has yet to reconcile that session.
    await tx.execute(sql`update agent_work_items w set status = s.status, updated_at = now()
      from agent_sessions s where w.agent_id = ${agentId} and w.session_id = s.id
      and w.kind = 'heartbeat' and w.status = 'running'
      and s.status in ('completed', 'failed', 'cancelled')`);
    const [busy] = await tx
      .select({
        active: sql<boolean>`exists (select 1 from ${agentWorkItems}
          where ${agentWorkItems.agentId} = ${agentId} and ${agentWorkItems.kind} = 'heartbeat'
            and ${agentWorkItems.status} in ('pending', 'running'))
          or exists (select 1 from ${agentSessions} where ${agentSessions.agentId} = ${agentId}
            and ${agentSessions.oxyUserId} = ${agent.owner} and ${agentSessions.status} in ('queued', 'running'))`,
      })
      .from(agents)
      .where(eq(agents.id, agentId));
    if (busy?.active) return { kind: 'busy' };

    const retryAt = await nextInboxWakeSlot(tx, agentId, readInboxWakesPerHour(agent.config), now);
    if (retryAt) return { kind: 'capped', retryAt };

    const id = randomUUID();
    const items = await takeInboxItems(tx, agentId, now, undefined, agent.owner, id);
    if (!items.length) return { kind: 'idle' };
    await tx.insert(agentWorkItems).values({
      id,
      rootId: id,
      agentId,
      ownerAccountId: agent.owner,
      kind: 'heartbeat',
      objective: render(items),
      dueAt: now,
      createdAt: now,
    });
    await tx.update(agents).set({ lastHeartbeatAt: now }).where(eq(agents.id, agentId));
    return { kind: 'accepted' };
  });
}

/** Earliest time the rolling window has room. Shared by admission and owner-facing status. */
async function nextInboxWakeSlot(db: Executor, agentId: string, limit: number, now: Date) {
  const [blockingWake] = await db
    .select({ at: agentWorkItems.createdAt })
    .from(agentWorkItems)
    .where(
      and(
        eq(agentWorkItems.agentId, agentId),
        eq(agentWorkItems.kind, 'heartbeat'),
        gt(agentWorkItems.createdAt, new Date(now.getTime() - WAKE_WINDOW_MS)),
      ),
    )
    .orderBy(desc(agentWorkItems.createdAt))
    .offset(limit - 1)
    .limit(1);
  return blockingWake ? new Date(blockingWake.at.getTime() + WAKE_WINDOW_MS) : null;
}

export async function pendingWork(db: Executor, now: Date, agentId?: string) {
  return db
    .select()
    .from(agentWorkItems)
    .where(
      and(
        eq(agentWorkItems.status, 'pending'),
        agentId ? eq(agentWorkItems.agentId, agentId) : undefined,
        lte(agentWorkItems.dueAt, now),
        sql`not exists (select 1 from agent_sessions s where s.agent_id = ${agentWorkItems.agentId} and s.oxy_user_id = ${agentWorkItems.ownerAccountId} and s.status in ('queued', 'running'))`,
      ),
    )
    .orderBy(agentWorkItems.dueAt, agentWorkItems.id)
    .limit(100);
}

/** A future continuation remains associated with its source session and bounded history. */
export async function addAgentFollowUp(
  db: ApiDatabase,
  input: {
    agentId: string;
    ownerAccountId: string;
    sourceSessionId: string;
    approvalScope?: ApprovalScope;
    at: Date;
    note: string;
    /** Asked for in a live chat turn (its source session holds a chat lease). */
    fromChat?: boolean;
    toolCallId?: string;
  },
) {
  return db.transaction(async (tx) => {
    await lockAgentWork(tx, input.agentId);
    const [source] = await tx
      .select()
      .from(agentSessions)
      .where(
        and(
          eq(agentSessions.id, input.sourceSessionId),
          eq(agentSessions.agentId, input.agentId),
          eq(agentSessions.oxyUserId, input.ownerAccountId),
        ),
      );
    if (!source) return null;
    if (input.fromChat && (source.status !== 'running' || !source.chatLeaseExpiresAt)) return null;
    const [agent] = await tx.select().from(agents).where(eq(agents.id, input.agentId));
    if (agent?.status !== 'active') return null;
    const [parent] = await tx
      .select()
      .from(agentWorkItems)
      .where(eq(agentWorkItems.sessionId, source.id));
    if (parent && (parent.status === 'cancelled' || parent.status === 'failed')) return null;
    // A tool replay must not schedule the same continuation twice.
    const [existing] = await tx
      .select()
      .from(agentWorkItems)
      .where(
        and(
          eq(agentWorkItems.sourceSessionId, source.id),
          or(
            input.toolCallId ? eq(agentWorkItems.sourceToolCallId, input.toolCallId) : undefined,
            and(eq(agentWorkItems.dueAt, input.at), eq(agentWorkItems.objective, input.note)),
          ),
        ),
      );
    if (existing) return existing;
    const pending = await tx
      .select({ id: agentWorkItems.id })
      .from(agentWorkItems)
      .where(
        and(
          eq(agentWorkItems.agentId, input.agentId),
          eq(agentWorkItems.kind, 'follow_up'),
          eq(agentWorkItems.status, 'pending'),
        ),
      );
    if (pending.length >= 5) return null;
    const id = randomUUID();
    const [created] = await tx
      .insert(agentWorkItems)
      .values({
        id,
        rootId: parent?.rootId ?? source.id,
        agentId: input.agentId,
        ownerAccountId: input.ownerAccountId,
        deliveryMode: input.fromChat ? 'requested' : (parent?.deliveryMode ?? 'initiative'),
        kind: 'follow_up',
        dueAt: input.at,
        objective: input.note,
        sourceSessionId: source.id,
        approvalScope: input.approvalScope,
        sourceToolCallId: input.toolCallId,
      })
      .returning();
    return created;
  });
}

export async function listAgentWork(db: Executor, agentId: string) {
  return db
    .select({
      id: agentWorkItems.id,
      status: agentWorkItems.status,
      dueAt: agentWorkItems.dueAt,
      sessionId: agentWorkItems.sessionId,
      reason: agentWorkItems.failure,
    })
    .from(agentWorkItems)
    .where(eq(agentWorkItems.agentId, agentId))
    .orderBy(desc(agentWorkItems.createdAt))
    .limit(50);
}

export async function readAgentWorkState(db: Executor, agentId: string, now = new Date()) {
  const [agent] = await db.select().from(agents).where(eq(agents.id, agentId));
  if (agent?.status !== 'active') return { state: 'paused' as const, reason: null };
  const work = await listAgentWork(db, agentId);
  if (work.some((row) => row.status === 'running'))
    return { state: 'working' as const, reason: null };
  const pending = work.find((row) => row.status === 'pending');
  if (pending?.reason) return { state: 'blocked' as const, reason: pending.reason };
  if (pending)
    return { state: 'scheduled' as const, reason: null, nextWakeAt: pending.dueAt.toISOString() };
  if (!agent.scheduleInterval) return { state: 'paused' as const, reason: null };
  if (agent.identity !== 'oxy') return { state: 'blocked' as const, reason: 'no_background_work' };
  const [inbox] = await db
    .select({ id: agents.id })
    .from(agents)
    .where(and(eq(agents.id, agentId), inboxWakeEnabled(), hasFreshInboxItems(now)));
  if (inbox) {
    const nextWakeAt = await nextInboxWakeSlot(
      db,
      agentId,
      readInboxWakesPerHour(agent.archetypeConfig),
      now,
    );
    if (nextWakeAt)
      return {
        state: 'scheduled' as const,
        reason: 'wake_budget',
        nextWakeAt: nextWakeAt.toISOString(),
      };
  }
  const latest = work[0];
  if (latest?.status === 'failed')
    return { state: 'blocked' as const, reason: latest.reason ?? 'execution_failed' };
  return { state: 'waiting' as const, reason: null };
}
