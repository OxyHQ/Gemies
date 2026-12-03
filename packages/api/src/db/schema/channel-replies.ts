import { createdAt, timestamptz, updatedAt } from '@oxy.so/db';
import { sql } from 'drizzle-orm';
import { index, integer, pgTable, text, uniqueIndex } from 'drizzle-orm/pg-core';
import { channelInbound } from './bots';
import { checkOneOf } from './columns';

const STATUSES = ['reserved', 'sending', 'delivered', 'failed'] as const;
const PLATFORMS = ['discord', 'slack', 'whatsapp'] as const;

export const channelReplies = pgTable(
  'channel_replies',
  {
    /** Random 128-bit identifier encoded in 22 characters, also Discord's nonce. */
    id: text().primaryKey(),
    inboundId: text()
      .notNull()
      .references(() => channelInbound.id, { onDelete: 'cascade' }),
    chunkIndex: integer().notNull(),
    platform: text({ enum: PLATFORMS }).notNull(),
    destination: text().notNull(),
    threadId: text(),
    replyToId: text(),
    /** Cleared on a terminal transition, including when a predecessor fails. */
    body: text(),
    ownerOxyUserId: text(),
    status: text({ enum: STATUSES }).notNull().default('reserved'),
    attempts: integer().notNull().default(0),
    nextAttemptAt: timestamptz().notNull().defaultNow(),
    leaseToken: text(),
    leaseUntil: timestamptz(),
    /** Earliest potentially accepted POST whose outcome is still unknown. */
    uncertainSince: timestamptz(),
    /** Only known nonterminal for WhatsApp, while Meta is still handling delivery. */
    providerMessageId: text(),
    lastError: text(),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
    deliveredAt: timestamptz(),
  },
  (t) => [
    uniqueIndex('channel_replies_chunk_key').on(t.inboundId, t.chunkIndex),
    index('channel_replies_due_idx')
      .on(t.nextAttemptAt)
      .where(sql`${t.status} in ('reserved', 'sending')`),
    index('channel_replies_provider_message_idx')
      .on(t.platform, t.providerMessageId)
      .where(sql`${t.providerMessageId} is not null`),
    checkOneOf('channel_replies_status_check', t.status, STATUSES),
    checkOneOf('channel_replies_platform_check', t.platform, PLATFORMS),
  ],
);
