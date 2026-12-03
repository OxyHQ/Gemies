import { randomUUID } from 'node:crypto';
import { and, asc, eq, gt, inArray, lt, lte, notExists, or, sql } from 'drizzle-orm';
import type { ChannelInboundMessage } from '../../lib/channels/types.js';
import type { ApiDatabase, Executor } from '../index';
import { botUsers, channelInbound } from '../schema/bots';
import { channelReplies } from '../schema/channel-replies.js';

export interface ChannelInboundLease {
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
  exhausted?: boolean;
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
const SENDER_INTERVAL_MS = 6_000;
const SENDER_BURST_MS = 5 * SENDER_INTERVAL_MS;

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
    .values({ ...input, ...(now ? { createdAt: now, updatedAt: now, availableAt: now } : {}) })
    .onConflictDoNothing({ target: channelInbound.dedupeKey })
    .returning({ id: channelInbound.id });
  return row?.id ?? null;
}

/**
 * Pace new messages per verified provider bot user. A committed message always gets a slot.
 * Duplicate provider retries do not consume capacity.
 */
export async function enqueuePacedChannelInbound(
  db: ApiDatabase,
  input: AcceptChannelInbound,
  now?: Date,
) {
  return db.transaction(async (tx) => {
    const [sender] = await tx
      .select({
        next: botUsers.inboundNextAt,
        now: sql<Date>`clock_timestamp()`.mapWith(botUsers.updatedAt),
      })
      .from(botUsers)
      .where(eq(botUsers.id, input.botUserId))
      .for('no key update');
    const acceptedAt = now ?? sender.now;
    const id = await acceptChannelInbound(tx, input, acceptedAt);
    if (!id) return null;
    const next = Math.max(acceptedAt.getTime(), sender.next?.getTime() ?? 0);
    const availableAt = new Date(Math.max(acceptedAt.getTime(), next - SENDER_BURST_MS));
    await tx
      .update(botUsers)
      .set({ inboundNextAt: new Date(next + SENDER_INTERVAL_MS) })
      .where(eq(botUsers.id, input.botUserId));
    if (availableAt > acceptedAt) {
      await tx.update(channelInbound).set({ availableAt }).where(eq(channelInbound.id, id));
    }
    return { id, deferredMs: availableAt.getTime() - acceptedAt.getTime() };
  });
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
    .where(
      and(
        eq(channelInbound.id, id),
        eq(channelInbound.status, 'received'),
        lte(channelInbound.availableAt, dbTime(now)),
      ),
    )
    .returning();
  return toWork(row);
}

export async function withChannelInboundLease<T>(
  db: ApiDatabase,
  work: ChannelInboundLease,
  run: (tx: Executor, row: typeof channelInbound.$inferSelect) => Promise<T>,
  now?: Date,
): Promise<T> {
  return db.transaction(async (tx) => {
    const [row] = await tx.select().from(channelInbound).where(ownsLease(work, now)).for('update');
    if (!row) throw new Error('Inbound turn lease lost');
    return run(tx, row);
  });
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
 * Release the turn lease and clear the original payload. A queued reply keeps the inbound
 * row pending until the outbox confirms delivery or records permanent failure.
 */
export async function settleChannelInbound(
  db: Executor,
  work: ChannelInboundLease,
  status: 'reply_pending' | 'done' | 'failed',
  now?: Date,
): Promise<boolean> {
  const [row] = await db
    .update(channelInbound)
    .set({ status, message: null, leaseToken: null, turnCheckpoint: null, updatedAt: dbTime(now) })
    .where(ownsLease(work, now))
    .returning({ id: channelInbound.id });
  return Boolean(row);
}

export async function releaseChannelInbound(db: Executor, work: ChannelInboundLease) {
  await db
    .update(channelInbound)
    .set({
      status: 'received',
      leaseToken: null,
      updatedAt: dbTime(),
      availableAt: dbTime(),
    })
    .where(ownsLease(work));
}

/** Recover an unclaimed message or an expired lease. Both the scan and each write check expiry. */
export async function claimStalledChannelInbound(
  db: Executor,
  options: { now?: Date; maxAgeMs: number; maxAttempts: number; limit: number; botId?: string },
): Promise<ChannelInboundWork[]> {
  const { now, maxAgeMs, maxAttempts, limit, botId } = options;
  const eligible = and(
    botId ? eq(channelInbound.botId, botId) : undefined,
    or(
      and(
        eq(channelInbound.status, 'received'),
        lte(channelInbound.availableAt, now ?? sql`statement_timestamp()`),
      ),
      and(
        eq(channelInbound.status, 'processing'),
        lte(channelInbound.updatedAt, beforeBy(CHANNEL_INBOUND_LEASE_MS, now)),
      ),
    ),
  );
  const candidates = await db
    .select({
      id: channelInbound.id,
      attempts: channelInbound.attempts,
      expired: sql<boolean>`${channelInbound.updatedAt} <= ${now ? sql`${new Date(now.getTime() - maxAgeMs).toISOString()}::timestamptz` : beforeBy(maxAgeMs)}`,
    })
    .from(channelInbound)
    .where(eligible)
    .orderBy(asc(channelInbound.availableAt))
    .limit(limit);
  const claimed: ChannelInboundWork[] = [];
  for (const row of candidates) {
    const stillEligible = and(
      eq(channelInbound.id, row.id),
      eq(channelInbound.attempts, row.attempts),
      eligible,
    );
    const exhausted = row.attempts >= maxAttempts || (row.attempts > 0 && row.expired);
    const [won] = await db
      .update(channelInbound)
      .set({ ...nextLease(now), ...(exhausted ? { attempts: row.attempts } : {}) })
      .where(stillEligible)
      .returning();
    const work = toWork(won);
    if (work) claimed.push({ ...work, ...(exhausted ? { exhausted: true } : {}) });
  }
  return claimed;
}

/** Clear expired payloads while retaining their provider dedupe keys. */
export async function purgeChannelInbound(
  db: Executor,
  options: { now?: Date; settledMs: number },
): Promise<void> {
  const { now, settledMs } = options;
  await db.delete(channelInbound).where(
    and(
      inArray(channelInbound.status, ['done', 'failed']),
      lt(channelInbound.updatedAt, beforeBy(settledMs, now)),
      notExists(
        db
          .select({ id: channelReplies.id })
          .from(channelReplies)
          .where(
            and(
              eq(channelReplies.inboundId, channelInbound.id),
              inArray(channelReplies.status, ['reserved', 'sending']),
            ),
          ),
      ),
    ),
  );
}
