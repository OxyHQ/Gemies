import { randomBytes, randomUUID } from 'node:crypto';
import { and, asc, eq, gt, inArray, lt, lte, notExists, or, sql } from 'drizzle-orm';
import { alias } from 'drizzle-orm/pg-core';
import type { ChannelId } from '../../lib/channels/types.js';
import type { ApiDatabase, Executor } from '../index.js';
import { createNotification } from '../notifications/notificationRepository.js';
import { channelInbound } from '../schema/bots.js';
import { channelReplies } from '../schema/channel-replies.js';
import {
  channelTurnToolKey,
  refundChannelTurn,
} from '../../lib/channels/channel-turn-checkpoint.js';
import { clearTurnToolJournal, readTurnToolRuns } from '../chat/turnToolJournalRepository.js';
import { turnActionReceipt } from '../../domain/turn-tool-journal.js';
import {
  settleChannelInbound,
  withChannelInboundLease,
  type ChannelInboundWork,
} from './channelInboundRepository.js';

export const CHANNEL_REPLY_LEASE_MS = 45_000;
export const CHANNEL_REPLY_MAX_ATTEMPTS = 5;
export const WHATSAPP_UNCERTAIN_MS = 60_000;
const FAILURE_NOTICE_INDEX = -1;
const FAILURE_NOTICE =
  'I couldn’t finish that reply. Check for any actions already taken before asking again.';
const WHATSAPP_STATUS_WAIT_MS = 15 * 60_000;

export type ChannelReply = typeof channelReplies.$inferSelect;
export type ChannelReplyWork = ChannelReply & { maySend: boolean };

const previousChunk = alias(channelReplies, 'previous_chunk');
const live = () => inArray(channelReplies.status, ['reserved', 'sending']);
const clock = (now?: Date) => now ?? sql`clock_timestamp()`;

function later(ms: number, now?: Date) {
  return now
    ? new Date(now.getTime() + ms)
    : sql`clock_timestamp() + ${ms} * interval '1 millisecond'`;
}

/** Equal jitter avoids synchronized retries without losing the increasing delay. */
export function replyRetryDelay(attempts: number, random = Math.random()): number {
  const ceiling = Math.min(120_000, 10_000 * 2 ** Math.max(0, attempts - 1));
  return Math.round(ceiling * (0.5 + 0.5 * random));
}

async function captureActionReceipt(db: Executor, inboundId: string) {
  const key = channelTurnToolKey(inboundId);
  const calls = Object.values(await readTurnToolRuns(db, key)).filter(
    ({ effect, state }) => effect && state !== 'reserved',
  );
  await clearTurnToolJournal(db, key);
  if (calls.length) {
    await db
      .update(channelInbound)
      .set({
        actionReceipt: turnActionReceipt(calls, true),
        updatedAt: channelInbound.updatedAt,
      })
      .where(eq(channelInbound.id, inboundId));
  }
}

/** Commit the fenced inbound transition and every outbound chunk in one transaction. */
export async function reserveChannelReply(
  db: ApiDatabase,
  work: ChannelInboundWork,
  input: { platform: ChannelId; chunks: string[]; ownerOxyUserId: string | null },
  now?: Date,
): Promise<boolean> {
  if (!input.chunks.length) throw new Error('Cannot reserve an empty channel reply');
  return db.transaction(async (tx) => {
    if (!(await settleChannelInbound(tx, work, 'reply_pending', now))) return false;
    await captureActionReceipt(tx, work.id);
    await tx.insert(channelReplies).values(
      input.chunks.map((body, chunkIndex) => ({
        id: randomBytes(16).toString('base64url'),
        inboundId: work.id,
        platform: input.platform,
        destination: work.message.chatId,
        replyToId: work.message.replyToId,
        threadId: work.message.threadId,
        ownerOxyUserId: input.ownerOxyUserId,
        body,
        chunkIndex,
        nextAttemptAt: clock(now),
      })),
    );
    return true;
  });
}

async function queueFailureNotice(
  db: Executor,
  row: Pick<ChannelReply, 'inboundId' | 'platform' | 'destination' | 'threadId' | 'ownerOxyUserId'>,
  reason: string,
  now?: Date,
) {
  await db.insert(channelReplies).values({
    ...row,
    id: randomBytes(16).toString('base64url'),
    chunkIndex: FAILURE_NOTICE_INDEX,
    body: FAILURE_NOTICE,
    nextAttemptAt: clock(now),
  });
  if (!row.ownerOxyUserId) return;
  const [inbound] = await db
    .select({ actionReceipt: channelInbound.actionReceipt })
    .from(channelInbound)
    .where(eq(channelInbound.id, row.inboundId));
  await createNotification(db, {
    oxyUserId: row.ownerOxyUserId,
    type: 'integration_event',
    title: 'Shared bot reply failed',
    body: inbound?.actionReceipt ? `${reason}\n\n${inbound.actionReceipt}` : reason,
    channels: ['in_app'],
    deliveryStatus: {},
    priority: 'normal',
    data: { platform: row.platform, inboundId: row.inboundId },
  });
}

export async function failChannelInbound(
  db: ApiDatabase,
  work: ChannelInboundWork,
  platform: ChannelId,
  senderOxyUserId: string | null,
  reason: string,
  now?: Date,
) {
  await withChannelInboundLease(
    db,
    work,
    async (tx, row) => {
      await refundChannelTurn(tx, row.turnCheckpoint);
      if (!(await settleChannelInbound(tx, work, 'failed', now)))
        throw new Error('Inbound turn lease lost');
      await captureActionReceipt(tx, work.id);
      await queueFailureNotice(
        tx,
        {
          inboundId: work.id,
          platform,
          destination: work.message.chatId,
          threadId: work.message.threadId ?? null,
          ownerOxyUserId: row.turnCheckpoint?.ownerOxyUserId ?? senderOxyUserId,
        },
        reason,
        now,
      );
    },
    now,
  );
}

/** Skip other workers' rows, and admit only the earliest undelivered chunk per reply. */
export async function claimChannelReplies(db: ApiDatabase, limit: number, now?: Date) {
  return db.transaction(async (tx) => {
    const due = await tx
      .select({
        id: channelReplies.id,
        attempts: channelReplies.attempts,
        providerMessageId: channelReplies.providerMessageId,
      })
      .from(channelReplies)
      .where(
        and(
          live(),
          lte(channelReplies.nextAttemptAt, now ?? sql`statement_timestamp()`),
          notExists(
            tx
              .select({ id: previousChunk.id })
              .from(previousChunk)
              .where(
                and(
                  eq(previousChunk.inboundId, channelReplies.inboundId),
                  lt(previousChunk.chunkIndex, channelReplies.chunkIndex),
                  sql`${previousChunk.status} <> 'delivered'`,
                ),
              ),
          ),
        ),
      )
      .orderBy(asc(channelReplies.nextAttemptAt), asc(channelReplies.id))
      .limit(limit)
      .for('update', { skipLocked: true });
    if (!due.length) return [];
    const leaseUntil = later(CHANNEL_REPLY_LEASE_MS, now);
    const rows = await tx
      .update(channelReplies)
      .set({
        status: 'sending',
        attempts: sql`case when ${channelReplies.providerMessageId} is null then least(${channelReplies.attempts} + 1, ${CHANNEL_REPLY_MAX_ATTEMPTS}) else ${channelReplies.attempts} end`,
        leaseToken: randomUUID(),
        leaseUntil,
        nextAttemptAt: leaseUntil,
        updatedAt: clock(now),
      })
      .where(
        inArray(
          channelReplies.id,
          due.map(({ id }) => id),
        ),
      )
      .returning();
    const sendable = new Set(
      due
        .filter(
          ({ attempts, providerMessageId }) =>
            attempts < CHANNEL_REPLY_MAX_ATTEMPTS && !providerMessageId,
        )
        .map(({ id }) => id),
    );
    return rows.map((row): ChannelReplyWork => ({ ...row, maySend: sendable.has(row.id) }));
  });
}

function ownsLease(work: ChannelReply, now?: Date) {
  return and(
    eq(channelReplies.id, work.id),
    eq(channelReplies.status, 'sending'),
    eq(channelReplies.leaseToken, work.leaseToken ?? ''),
    gt(channelReplies.leaseUntil, clock(now)),
  );
}

/** Persist that dispatch may have begun, even when the following transaction dies. */
export async function markChannelReplyDispatch(db: ApiDatabase, work: ChannelReply, now?: Date) {
  const [marked] = await db
    .update(channelReplies)
    .set({
      uncertainSince: work.uncertainSince ?? clock(now),
      ...(work.platform === 'whatsapp' ? { nextAttemptAt: later(WHATSAPP_UNCERTAIN_MS, now) } : {}),
      updatedAt: clock(now),
    })
    .where(ownsLease(work, now))
    .returning({ id: channelReplies.id });
  return Boolean(marked);
}

/** Recheck the fence at the boundary that sends to a provider. SKIP LOCKED keeps takeover
 * from racing an in-flight POST. The database releases the lock even if the worker freezes. */
export async function withChannelReplyLease<T>(
  db: ApiDatabase,
  work: ChannelReply,
  run: (tx: Executor, current: ChannelReply) => Promise<T>,
  now?: Date,
): Promise<T | undefined> {
  return db.transaction(async (tx) => {
    await tx.execute(sql`set local idle_in_transaction_session_timeout = '24s'`);
    const [current] = await tx
      .select()
      .from(channelReplies)
      .where(ownsLease(work, now))
      .for('update', { skipLocked: true });
    if (current) return run(tx, current);
  });
}

async function settleInbound(
  db: Executor,
  inboundId: string,
  status: 'done' | 'failed',
  now?: Date,
) {
  await db
    .update(channelInbound)
    .set({ status, updatedAt: clock(now) })
    .where(and(eq(channelInbound.id, inboundId), eq(channelInbound.status, 'reply_pending')));
}

async function delivered(
  db: Executor,
  row: Pick<ChannelReply, 'id' | 'inboundId'>,
  messageId: string,
  now?: Date,
) {
  await db
    .update(channelReplies)
    .set({
      status: 'delivered',
      providerMessageId: messageId,
      deliveredAt: clock(now),
      updatedAt: clock(now),
      body: null,
      leaseToken: null,
      leaseUntil: null,
      lastError: null,
      uncertainSince: null,
    })
    .where(eq(channelReplies.id, row.id));
  const [undelivered] = await db
    .select({ id: channelReplies.id })
    .from(channelReplies)
    .where(and(eq(channelReplies.inboundId, row.inboundId), live()))
    .limit(1);
  if (!undelivered) await settleInbound(db, row.inboundId, 'done', now);
}

async function awaitingWhatsApp(db: Executor, id: string, messageId: string, now?: Date) {
  await db
    .update(channelReplies)
    .set({
      status: 'reserved',
      providerMessageId: messageId,
      nextAttemptAt: later(WHATSAPP_STATUS_WAIT_MS, now),
      updatedAt: clock(now),
      leaseToken: null,
      leaseUntil: null,
      lastError: null,
    })
    .where(eq(channelReplies.id, id));
}

/** The provider ID and delivery state are changed in one database write. */
export function recordChannelReplyAccepted(
  db: Executor,
  row: ChannelReply,
  messageId: string,
  now?: Date,
) {
  return row.platform === 'whatsapp'
    ? awaitingWhatsApp(db, row.id, messageId, now)
    : delivered(db, row, messageId, now);
}

/** Call with the row locked. Retain the earliest ambiguous send across subsequent failures. */
export async function recordChannelReplyFailure(
  db: Executor,
  row: ChannelReply,
  reason: string,
  options: { uncertainSince: Date | null; delayMs: number; now?: Date; forceFinal?: boolean },
) {
  const { uncertainSince, delayMs, now, forceFinal } = options;
  const final = forceFinal || (row.attempts >= CHANNEL_REPLY_MAX_ATTEMPTS && !uncertainSince);
  await db
    .update(channelReplies)
    .set({
      status: final ? 'failed' : 'reserved',
      nextAttemptAt: later(delayMs, now),
      leaseUntil: null,
      leaseToken: null,
      providerMessageId: final ? row.providerMessageId : null,
      uncertainSince: final ? null : uncertainSince,
      lastError: reason,
      updatedAt: clock(now),
      ...(final ? { body: null } : {}),
    })
    .where(eq(channelReplies.id, row.id));
  if (!final || row.chunkIndex === FAILURE_NOTICE_INDEX) return;

  await db
    .update(channelReplies)
    .set({
      status: 'failed',
      body: null,
      lastError: 'An earlier part of the reply failed.',
      updatedAt: clock(now),
    })
    .where(
      and(
        eq(channelReplies.inboundId, row.inboundId),
        gt(channelReplies.chunkIndex, row.chunkIndex),
        eq(channelReplies.status, 'reserved'),
      ),
    );
  await settleInbound(db, row.inboundId, 'failed', now);
  await queueFailureNotice(
    db,
    {
      inboundId: row.inboundId,
      platform: row.platform,
      destination: row.destination,
      threadId: row.threadId,
      ownerOxyUserId: row.ownerOxyUserId,
    },
    reason,
    now,
  );
}

export interface WhatsAppReplyStatus {
  messageId: string;
  marker?: string;
  status: 'sent' | 'delivered' | 'read' | 'failed';
  errorCode?: number;
}

/** Signed WhatsApp statuses can settle a send whose HTTP acknowledgement was lost. */
export async function recordWhatsAppReplyStatus(
  db: ApiDatabase,
  event: WhatsAppReplyStatus,
  now?: Date,
) {
  const marker = /^([\w-]{22})\.([1-5])$/.exec(event.marker ?? '');
  const attempt = marker ? Number(marker[2]) : null;
  return db.transaction(async (tx) => {
    const [row] = await tx
      .select()
      .from(channelReplies)
      .where(
        and(
          eq(channelReplies.platform, 'whatsapp'),
          live(),
          gt(channelReplies.attempts, 0),
          or(
            eq(channelReplies.providerMessageId, event.messageId),
            marker && attempt !== null
              ? and(eq(channelReplies.id, marker[1]), lte(sql`${attempt}`, channelReplies.attempts))
              : undefined,
          ),
        ),
      )
      .limit(1)
      .for('update');
    if (!row) return;
    if (event.status === 'delivered' || event.status === 'read') {
      await delivered(tx, row, event.messageId, now);
    } else if (event.status === 'sent') {
      if (!row.providerMessageId && row.uncertainSince && attempt === row.attempts)
        await awaitingWhatsApp(tx, row.id, event.messageId, now);
    } else if (
      row.providerMessageId === event.messageId ||
      (!row.providerMessageId && attempt === row.attempts && row.uncertainSince)
    ) {
      const code = event.errorCode ? ` (code ${event.errorCode})` : '';
      await recordChannelReplyFailure(tx, row, `WhatsApp could not deliver this reply${code}.`, {
        uncertainSince: null,
        delayMs: replyRetryDelay(row.attempts),
        now,
      });
    }
  });
}

/** Discord echoes our nonce via the authenticated Gateway on successful message creation. */
export async function recordDiscordReplyReceipt(
  db: ApiDatabase,
  input: { nonce: string; chatId: string; messageId: string },
) {
  return db.transaction(async (tx) => {
    const [row] = await tx
      .select({ id: channelReplies.id, inboundId: channelReplies.inboundId })
      .from(channelReplies)
      .where(
        and(
          eq(channelReplies.platform, 'discord'),
          eq(channelReplies.id, input.nonce),
          eq(channelReplies.destination, input.chatId),
          gt(channelReplies.attempts, 0),
          live(),
          sql`${channelReplies.uncertainSince} is not null`,
        ),
      )
      .for('update');
    if (row) await delivered(tx, row, input.messageId);
  });
}
