import { randomUUID } from 'node:crypto';
import { and, asc, eq, gt, inArray, lt, lte, sql } from 'drizzle-orm';
import type { ChannelInboundMessage } from '../../lib/channels/types.js';
import type { ApiDatabase } from '../index';
import { channelInbound } from '../schema/bots';

type Executor = Pick<ApiDatabase, 'select' | 'insert' | 'update' | 'delete'>;

interface ChannelInboundLease {
  id: string;
  leaseToken: string;
}

export interface ChannelInboundWork extends ChannelInboundLease {
  channelType: string;
  botId: string;
  botUserId: string;
  message: ChannelInboundMessage;
  createdAt: Date;
  attempts: number;
}

interface AcceptChannelInbound {
  dedupeKey: string;
  kind: 'system';
  channelType: string;
  botId: string;
  botUserId: string;
  message: ChannelInboundMessage;
}

export const CHANNEL_INBOUND_LEASE_MS = 5 * 60_000;

// Use the database clock across instances. Tests can pass explicit timestamps.
function dbTime(now?: Date) {
  return now ?? sql`clock_timestamp()`;
}

function beforeBy(ms: number, now?: Date) {
  return now
    ? new Date(now.getTime() - ms)
    : sql`statement_timestamp() - ${ms} * interval '1 millisecond'`;
}

/** Store a provider message before acknowledging it. Its key lasts for the whole retention window. */
export async function acceptChannelInbound(
  db: Executor,
  input: AcceptChannelInbound,
  now?: Date,
): Promise<string | null> {
  const [row] = await db
    .insert(channelInbound)
    .values({ ...input, ...(now ? { createdAt: now, updatedAt: now } : {}) })
    .onConflictDoNothing({ target: channelInbound.dedupeKey })
    .returning({ id: channelInbound.id });
  return row?.id ?? null;
}

function pending() {
  return inArray(channelInbound.status, ['received', 'processing']);
}

function ownsLease(work: ChannelInboundLease, now?: Date) {
  const staleBefore = now
    ? beforeBy(CHANNEL_INBOUND_LEASE_MS, now)
    : sql`clock_timestamp() - ${CHANNEL_INBOUND_LEASE_MS} * interval '1 millisecond'`;
  return and(
    eq(channelInbound.id, work.id),
    eq(channelInbound.status, 'processing'),
    eq(channelInbound.leaseToken, work.leaseToken),
    gt(channelInbound.updatedAt, staleBefore),
  );
}

function toWork(row: typeof channelInbound.$inferSelect | undefined): ChannelInboundWork | null {
  if (!row?.message || !row.leaseToken) return null;
  return {
    id: row.id,
    leaseToken: row.leaseToken,
    channelType: row.channelType,
    botId: row.botId,
    botUserId: row.botUserId,
    message: row.message,
    createdAt: row.createdAt,
    attempts: row.attempts,
  };
}

function nextLease(now?: Date) {
  return {
    status: 'processing' as const,
    attempts: sql`${channelInbound.attempts} + 1`,
    leaseToken: randomUUID(),
    updatedAt: dbTime(now),
  };
}

export async function claimChannelInbound(
  db: Executor,
  id: string,
  now?: Date,
): Promise<ChannelInboundWork | null> {
  const [row] = await db
    .update(channelInbound)
    .set(nextLease(now))
    .where(and(eq(channelInbound.id, id), eq(channelInbound.status, 'received')))
    .returning();
  return toWork(row);
}

export async function renewChannelInbound(
  db: Executor,
  work: ChannelInboundLease,
  now?: Date,
): Promise<boolean> {
  const [row] = await db
    .update(channelInbound)
    .set({ updatedAt: dbTime(now) })
    .where(ownsLease(work, now))
    .returning({ id: channelInbound.id });
  return Boolean(row);
}

/**
 * A fenced terminal transition. Before any outbound reply, the owner commits `done` and drops
 * the payload. This is the one durable send reservation per inbound row. Even a crash after a
 * provider accepts the reply, or an ambiguous network error, can never reopen the send.
 */
export async function settleChannelInbound(
  db: Executor,
  work: ChannelInboundLease,
  status: 'done' | 'failed',
  now?: Date,
): Promise<boolean> {
  const [row] = await db
    .update(channelInbound)
    .set({ status, message: null, leaseToken: null, updatedAt: dbTime(now) })
    .where(ownsLease(work, now))
    .returning({ id: channelInbound.id });
  return Boolean(row);
}

/** Recover an unclaimed message or an expired lease. Both the scan and each write check expiry. */
export async function claimStalledChannelInbound(
  db: Executor,
  options: { now?: Date; maxAgeMs: number; maxAttempts: number; limit: number },
): Promise<ChannelInboundWork[]> {
  const { now, maxAgeMs, maxAttempts, limit } = options;
  const eligible = and(
    pending(),
    lte(channelInbound.updatedAt, beforeBy(CHANNEL_INBOUND_LEASE_MS, now)),
    gt(channelInbound.createdAt, beforeBy(maxAgeMs, now)),
  );
  const candidates = await db
    .select({ id: channelInbound.id, attempts: channelInbound.attempts })
    .from(channelInbound)
    .where(eligible)
    .orderBy(asc(channelInbound.createdAt))
    .limit(limit);
  const claimed: ChannelInboundWork[] = [];
  for (const row of candidates) {
    const stillEligible = and(
      eq(channelInbound.id, row.id),
      eq(channelInbound.attempts, row.attempts),
      eligible,
    );
    if (row.attempts >= maxAttempts) {
      await db
        .update(channelInbound)
        .set({ status: 'failed', message: null, leaseToken: null, updatedAt: dbTime(now) })
        .where(stillEligible);
      continue;
    }
    const [won] = await db
      .update(channelInbound)
      .set(nextLease(now))
      .where(stillEligible)
      .returning();
    const work = toWork(won);
    if (work) claimed.push(work);
  }
  return claimed;
}

/** Clear expired payloads while retaining their provider dedupe keys. */
export async function purgeChannelInbound(
  db: Executor,
  options: { now?: Date; settledMs: number; abandonedMs: number },
): Promise<void> {
  const { now, settledMs, abandonedMs } = options;
  await db
    .update(channelInbound)
    .set({ status: 'failed', message: null, leaseToken: null, updatedAt: dbTime(now) })
    .where(and(pending(), lte(channelInbound.updatedAt, beforeBy(abandonedMs, now))));
  await db
    .delete(channelInbound)
    .where(
      and(
        inArray(channelInbound.status, ['done', 'failed']),
        lt(channelInbound.updatedAt, beforeBy(settledMs, now)),
      ),
    );
}
