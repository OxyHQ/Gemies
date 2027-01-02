import { createdAt, generatedId, timestamptz, updatedAt } from '@oxy.so/db';
import { sql } from 'drizzle-orm';
import { boolean, index, jsonb, pgTable, text, uniqueIndex } from 'drizzle-orm/pg-core';
import {
  SUPPORT_CATEGORIES,
  SUPPORT_CHANNELS,
  SUPPORT_SENDER_TYPES,
  SUPPORT_STATUSES,
  type SupportCategory,
  type SupportChannel,
  type SupportSenderType,
  type SupportStatus,
} from '../../domain/support';
import { checkOneOf } from './columns';

/**
 * A request for a person, from any tenant's support widget (`routes/support.ts`).
 *
 * Every row names its tenant, and every read and write in `db/support/` filters by it: one backend
 * serves many products, and a ticket of one is never visible from another. `user_id` is the Oxy
 * account the widget was signed in as, or null for a visitor who left an email.
 */
export const supportTickets = pgTable(
  'support_tickets',
  {
    id: generatedId(),
    tenantId: text().notNull(),
    conversationId: text(),
    sessionId: text(),
    userId: text(),
    requesterEmail: text(),
    requesterName: text(),
    channel: text({ enum: SUPPORT_CHANNELS }).$type<SupportChannel>().notNull().default('widget'),
    category: text({ enum: SUPPORT_CATEGORIES })
      .$type<SupportCategory>()
      .notNull()
      .default('general'),
    status: text({ enum: SUPPORT_STATUSES }).$type<SupportStatus>().notNull().default('open'),
    subject: text().notNull(),
    reason: text(),
    /** The wording of the "you are talking to an AI" notice the visitor was shown (EU AI Act, Art. 50). */
    aiNoticeVersion: text(),
    locale: text(),
    clientContext: text(),
    assigneeId: text(),
    /** The Message-ID of the email that opened or continued this ticket, for Step 3's inbound lane. */
    externalEmailMessageId: text(),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
    resolvedAt: timestamptz(),
  },
  (t) => [
    index('support_tickets_inbox_idx').on(t.tenantId, t.status, t.createdAt),
    index('support_tickets_user_idx').on(t.tenantId, t.userId),
    index('support_tickets_conversation_idx').on(t.tenantId, t.conversationId),
    uniqueIndex('support_tickets_email_message_uidx')
      .on(t.tenantId, t.externalEmailMessageId)
      .where(sql`${t.externalEmailMessageId} is not null`),
    checkOneOf('support_tickets_channel_check', t.channel, SUPPORT_CHANNELS),
    checkOneOf('support_tickets_category_check', t.category, SUPPORT_CATEGORIES),
    checkOneOf('support_tickets_status_check', t.status, SUPPORT_STATUSES),
  ],
);

export const supportMessages = pgTable(
  'support_messages',
  {
    id: generatedId(),
    ticketId: text()
      .notNull()
      .references(() => supportTickets.id, { onDelete: 'cascade' }),
    tenantId: text().notNull(),
    senderType: text({ enum: SUPPORT_SENDER_TYPES }).$type<SupportSenderType>().notNull(),
    senderId: text(),
    senderName: text(),
    body: text().notNull(),
    isInternalNote: boolean().notNull().default(false),
    metadata: jsonb().$type<Record<string, unknown>>().notNull().default({}),
    createdAt: createdAt(),
  },
  (t) => [
    index('support_messages_ticket_idx').on(t.ticketId, t.createdAt),
    checkOneOf('support_messages_sender_type_check', t.senderType, SUPPORT_SENDER_TYPES),
  ],
);

/**
 * What the assistant and the people behind it did, one row per event: a chat turn (with the AI
 * notice version shown), a tool call, a handoff. `action` is open text on purpose: Step 3 adds
 * staff actions, and a CHECK here would make each a migration.
 */
export const supportAuditLogs = pgTable(
  'support_audit_logs',
  {
    id: generatedId(),
    tenantId: text().notNull(),
    ticketId: text().references(() => supportTickets.id, { onDelete: 'set null' }),
    conversationId: text(),
    userId: text(),
    action: text().notNull(),
    toolName: text(),
    aiNoticeVersion: text(),
    metadata: jsonb().$type<Record<string, unknown>>().notNull().default({}),
    createdAt: createdAt(),
  },
  (t) => [
    index('support_audit_logs_tenant_idx').on(t.tenantId, t.createdAt),
    index('support_audit_logs_ticket_idx').on(t.ticketId),
    index('support_audit_logs_conversation_idx').on(t.tenantId, t.conversationId),
  ],
);
