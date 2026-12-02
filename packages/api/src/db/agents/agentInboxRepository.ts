/**
 * An agent's inbox and subscriptions (ADR 0026).
 *
 * Inbox writes deduplicate events per agent. Wake admission is serialized in agentWorkRepository.
 */

import { and, asc, desc, eq, inArray, lt, or, sql } from 'drizzle-orm';
import { readInboxWakesPerHour } from '../../domain/agent';
import type { ApiDatabase } from '../index';
import { agentInboxItems, agentSubscriptions } from '../schema/agent-runtime';
import { agents } from '../schema/agents';

type Executor = Pick<ApiDatabase, 'select' | 'insert' | 'update' | 'delete'>;

export interface AgentSubscriptionRow {
  id: string;
  agentId: string;
  ownerAccountId: string;
  sourceAccountId: string;
  appId: string;
  eventType: string;
  enabled: boolean;
}

export interface AgentInboxItemRow {
  id: string;
  agentId: string;
  ownerAccountId: string;
  appId: string;
  eventType: string;
  summary: Record<string, unknown>;
  status: 'pending' | 'delivered' | 'dismissed';
  receivedAt: Date;
}

/** The most a stored summary may weigh. A projection is a few fields, never a body. */
export const INBOX_SUMMARY_MAX_BYTES = 2_048;

/** Subscriptions an agent may hold: a bound on routing fan-out per event. */
export const MAX_SUBSCRIPTIONS_PER_AGENT = 25;

/** Items one wake-up hands the agent. The rest wait for the next one. */
export const INBOX_ITEMS_PER_WAKE = 20;

/** Pending items older than this are dismissed instead of delivered: stale news is not news. */
export const INBOX_ITEM_MAX_AGE_MS = 3 * 24 * 60 * 60 * 1000;

// Reserve space for the work ID that ties a delivered item to its batch.
const INBOX_SUMMARY_DATA_MAX_BYTES = INBOX_SUMMARY_MAX_BYTES - 64;

function capSummary(data: Record<string, unknown>): Record<string, unknown> {
  const clean = { ...data };
  delete clean._wakeWorkId;
  const json = JSON.stringify(clean);
  if (Buffer.byteLength(json, 'utf8') <= INBOX_SUMMARY_DATA_MAX_BYTES) return clean;
  // Keep whole small fields, drop what does not fit: a truncated JSON string is not JSON.
  const kept: Record<string, unknown> = {};
  let size = 2;
  for (const [key, value] of Object.entries(clean)) {
    const part = Buffer.byteLength(JSON.stringify({ [key]: value }), 'utf8');
    if (size + part > INBOX_SUMMARY_DATA_MAX_BYTES) continue;
    kept[key] = value;
    size += part;
  }
  return kept;
}

/** Subscriptions that an event of `appId`/`eventType` on `sourceAccountId` matches. */
export async function matchingAgentSubscriptions(
  db: Executor,
  event: { accountId: string; appId: string; eventType: string },
  options: { wakeEligible?: boolean } = {},
): Promise<AgentSubscriptionRow[]> {
  return db
    .select({
      id: agentSubscriptions.id,
      agentId: agentSubscriptions.agentId,
      ownerAccountId: agentSubscriptions.ownerAccountId,
      sourceAccountId: agentSubscriptions.sourceAccountId,
      appId: agentSubscriptions.appId,
      eventType: agentSubscriptions.eventType,
      enabled: agentSubscriptions.enabled,
    })
    .from(agentSubscriptions)
    .innerJoin(agents, eq(agents.id, agentSubscriptions.agentId))
    .where(
      and(
        eq(agentSubscriptions.sourceAccountId, event.accountId),
        eq(agents.identity, 'oxy'),
        eq(agents.ownerOxyAccountId, agentSubscriptions.ownerAccountId),
        or(
          eq(agents.ownerOxyAccountId, agentSubscriptions.sourceAccountId),
          eq(agents.oxyAccountId, agentSubscriptions.sourceAccountId),
        ),
        eq(agentSubscriptions.enabled, true),
        options.wakeEligible ? inboxWakeEnabled() : undefined,
        inArray(agentSubscriptions.appId, [event.appId, '*']),
        inArray(agentSubscriptions.eventType, [event.eventType, '*']),
      ),
    )
    .orderBy(asc(agentSubscriptions.createdAt), asc(agentSubscriptions.id));
}

/** Add an item to an agent's inbox. False: this event was already there. */
export async function addInboxItem(
  db: Executor,
  input: {
    agentId: string;
    ownerAccountId: string;
    appId: string;
    eventType: string;
    dedupeKey: string;
    summary: Record<string, unknown>;
    now?: Date;
  },
): Promise<boolean> {
  const rows = await db
    .insert(agentInboxItems)
    .values({
      agentId: input.agentId,
      ownerAccountId: input.ownerAccountId,
      appId: input.appId,
      eventType: input.eventType,
      dedupeKey: input.dedupeKey,
      summary: capSummary(input.summary),
      status: 'pending',
      ...(input.now ? { receivedAt: input.now } : {}),
    })
    .onConflictDoNothing({ target: [agentInboxItems.agentId, agentInboxItems.dedupeKey] })
    .returning({ id: agentInboxItems.id });
  return rows.length === 1;
}

export async function countPendingInboxItems(db: Executor, agentId: string): Promise<number> {
  const [row] = await db
    .select({ n: sql<number>`count(*)::int` })
    .from(agentInboxItems)
    .where(and(eq(agentInboxItems.agentId, agentId), eq(agentInboxItems.status, 'pending')));
  return row?.n ?? 0;
}

/**
 * The agent's items, NEWEST first, for the owner to read: with a cap, what is cut is the oldest, not
 * what just arrived. (Delivery to the agent is the other way round: `takeInboxItems` hands the
 * oldest first.)
 */
export async function listInboxItems(
  db: Executor,
  agentId: string,
  options: { status?: AgentInboxItemRow['status']; limit?: number } = {},
): Promise<AgentInboxItemRow[]> {
  const rows = await db
    .select()
    .from(agentInboxItems)
    .where(
      and(
        eq(agentInboxItems.agentId, agentId),
        ...(options.status ? [eq(agentInboxItems.status, options.status)] : []),
      ),
    )
    .orderBy(desc(agentInboxItems.receivedAt))
    .limit(options.limit ?? 100);
  return rows.map(({ summary, ...row }) => {
    const { _wakeWorkId, ...projection } = summary;
    return { ...row, summary: projection };
  });
}

/**
 * Take up to `limit` pending items for one wake-up, marking them `delivered` in the same statement so a
 * concurrent heartbeat gets different ones (the rows it picks are locked with `SKIP LOCKED`). Items past {@link INBOX_ITEM_MAX_AGE_MS} are dismissed
 * first and never handed over.
 */
export async function takeInboxItems(
  db: Executor,
  agentId: string,
  now: Date,
  limit: number = INBOX_ITEMS_PER_WAKE,
  ownerAccountId?: string,
  workId?: string,
): Promise<AgentInboxItemRow[]> {
  await db
    .update(agentInboxItems)
    .set({ status: 'dismissed' })
    .where(
      and(
        eq(agentInboxItems.agentId, agentId),
        eq(agentInboxItems.status, 'pending'),
        lt(agentInboxItems.receivedAt, new Date(now.getTime() - INBOX_ITEM_MAX_AGE_MS)),
      ),
    );
  // The rows this taker will hand over, locked. `ARRAY(…)` makes the pick an init plan, evaluated once:
  // inside `id IN (SELECT … FOR UPDATE SKIP LOCKED)` the planner may run the subquery again per row,
  // and each run skips more locked rows, so the LIMIT would no longer bound the total.
  const picked = db
    .select({ id: agentInboxItems.id })
    .from(agentInboxItems)
    .where(
      and(
        eq(agentInboxItems.agentId, agentId),
        eq(agentInboxItems.status, 'pending'),
        ownerAccountId ? eq(agentInboxItems.ownerAccountId, ownerAccountId) : undefined,
      ),
    )
    .orderBy(asc(agentInboxItems.receivedAt), asc(agentInboxItems.id))
    .limit(limit)
    // A concurrent taker skips the rows this one has locked instead of waiting for them and taking
    // them too: `UPDATE … WHERE id IN (SELECT … LIMIT n)` evaluates the pick once from a snapshot, so
    // without the lock two heartbeats both handed over the same items.
    .for('update', { skipLocked: true });
  const taken = await db
    .update(agentInboxItems)
    .set({
      status: 'delivered',
      deliveredAt: now,
      ...(workId && {
        summary: sql`${agentInboxItems.summary} || jsonb_build_object('_wakeWorkId', ${workId}::text)`,
      }),
    })
    .where(
      and(
        sql`${agentInboxItems.id} = ANY (ARRAY(${picked}))`,
        // Rechecked against the row as it is once its lock is free, as a second line.
        eq(agentInboxItems.status, 'pending'),
      ),
    )
    .returning();
  return taken.sort(
    (a, b) => a.receivedAt.getTime() - b.receivedAt.getTime() || a.id.localeCompare(b.id),
  );
}

/** Delivered and dismissed rows past their use. */
export async function purgeInboxItems(
  db: Executor,
  options: { now: Date; keepMs: number },
): Promise<void> {
  await db
    .update(agentInboxItems)
    .set({ status: 'dismissed' })
    .where(
      and(
        eq(agentInboxItems.status, 'pending'),
        lt(agentInboxItems.receivedAt, new Date(options.now.getTime() - INBOX_ITEM_MAX_AGE_MS)),
      ),
    );
  await db
    .delete(agentInboxItems)
    .where(
      and(
        inArray(agentInboxItems.status, ['delivered', 'dismissed']),
        lt(agentInboxItems.receivedAt, new Date(options.now.getTime() - options.keepMs)),
      ),
    );
}

export async function listAgentSubscriptions(
  db: Executor,
  agentId: string,
): Promise<AgentSubscriptionRow[]> {
  return db
    .select()
    .from(agentSubscriptions)
    .where(eq(agentSubscriptions.agentId, agentId))
    .orderBy(asc(agentSubscriptions.createdAt));
}

export async function countAgentSubscriptions(db: Executor, agentId: string): Promise<number> {
  const [row] = await db
    .select({ n: sql<number>`count(*)::int` })
    .from(agentSubscriptions)
    .where(eq(agentSubscriptions.agentId, agentId));
  return row?.n ?? 0;
}

/** Subscribe (or re-enable). Returns the row. */
export async function upsertAgentSubscription(
  db: Executor,
  input: Omit<AgentSubscriptionRow, 'id' | 'enabled'>,
): Promise<AgentSubscriptionRow> {
  const [row] = await db
    .insert(agentSubscriptions)
    .values({ ...input, enabled: true })
    .onConflictDoUpdate({
      target: [
        agentSubscriptions.agentId,
        agentSubscriptions.sourceAccountId,
        agentSubscriptions.appId,
        agentSubscriptions.eventType,
      ],
      set: { enabled: true, ownerAccountId: input.ownerAccountId },
    })
    .returning();
  if (!row) throw new Error('subscription was not stored');
  return row;
}

export async function deleteAgentSubscription(
  db: Executor,
  agentId: string,
  subscriptionId: string,
): Promise<boolean> {
  const rows = await db
    .delete(agentSubscriptions)
    .where(and(eq(agentSubscriptions.agentId, agentId), eq(agentSubscriptions.id, subscriptionId)))
    .returning({ id: agentSubscriptions.id });
  return rows.length === 1;
}

/** Persisted eligibility shared by subscription routing, inbox admission and runner start. */
export function inboxWakeEnabled() {
  return and(
    eq(agents.isPublished, true),
    eq(agents.status, 'active'),
    eq(agents.identity, 'oxy'),
    sql`${agents.scheduleInterval} > 0`,
    sql`${agents.ownerOxyAccountId} is not null`,
  );
}

export function hasFreshInboxItems(now: Date) {
  return sql`exists (select 1 from ${agentInboxItems}
    where ${agentInboxItems.agentId} = ${agents.id} and ${agentInboxItems.status} = 'pending'
      and ${agentInboxItems.ownerAccountId} = ${agents.ownerOxyAccountId}
      and ${agentInboxItems.receivedAt} >= ${new Date(now.getTime() - INBOX_ITEM_MAX_AGE_MS).toISOString()}::timestamptz)`;
}

/** Inbox work left behind by a crash or a lost queue job. */
export async function listPendingInboxWakes(db: Executor, now: Date): Promise<string[]> {
  const rows = await db
    .select({ id: agents.id })
    .from(agents)
    .where(and(inboxWakeEnabled(), hasFreshInboxItems(now)))
    .orderBy(asc(agents.id));
  return rows.map(({ id }) => id);
}

export interface HeartbeatState {
  /** Legacy attention value. Null means attention is off. */
  intervalMinutes: number | null;
  wakesPerHour: number;
  /** When the heartbeat last woke it for its inbox; null when it never has. */
  lastHeartbeatAt: Date | null;
}

/** What the owner needs to read the inbox: the attention cost setting and the last wake. */
export async function findHeartbeatState(
  db: Executor,
  agentId: string,
): Promise<HeartbeatState | null> {
  const [row] = await db
    .select({
      intervalMinutes: agents.scheduleInterval,
      lastHeartbeatAt: agents.lastHeartbeatAt,
      config: agents.archetypeConfig,
    })
    .from(agents)
    .where(eq(agents.id, agentId))
    .limit(1);
  if (!row) return null;
  const { config, ...state } = row;
  return { ...state, wakesPerHour: readInboxWakesPerHour(config) };
}
