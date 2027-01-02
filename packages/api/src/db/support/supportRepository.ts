/**
 * Support tickets, their messages and the audit trail (`db/schema/support.ts`).
 *
 * Every function names its tenant and filters by it: a ticket of one product is not reachable
 * from another's id.
 */
import { and, asc, eq } from 'drizzle-orm';
import type { SupportCategory, SupportChannel, SupportSenderType } from '../../domain/support';
import type { ApiDatabase, Executor } from '../index';
import { supportAuditLogs, supportMessages, supportTickets } from '../schema/support';

export type SupportTicket = typeof supportTickets.$inferSelect;
export type SupportMessage = typeof supportMessages.$inferSelect;
export type SupportAuditLog = typeof supportAuditLogs.$inferSelect;

export interface NewSupportMessage {
  senderType: SupportSenderType;
  senderId?: string | null;
  senderName?: string | null;
  body: string;
  isInternalNote?: boolean;
  metadata?: Record<string, unknown>;
}

export interface NewSupportTicket {
  tenantId: string;
  conversationId?: string | null;
  sessionId?: string | null;
  userId?: string | null;
  requesterEmail?: string | null;
  requesterName?: string | null;
  channel?: SupportChannel;
  category: SupportCategory;
  subject: string;
  reason?: string | null;
  aiNoticeVersion?: string | null;
  locale?: string | null;
  clientContext?: string | null;
}

export interface NewSupportAuditLog {
  tenantId: string;
  ticketId?: string | null;
  conversationId?: string | null;
  userId?: string | null;
  action: string;
  toolName?: string | null;
  aiNoticeVersion?: string | null;
  metadata?: Record<string, unknown>;
}

export async function insertSupportAuditLog(db: Executor, entry: NewSupportAuditLog) {
  await db.insert(supportAuditLogs).values({
    tenantId: entry.tenantId,
    ticketId: entry.ticketId ?? null,
    conversationId: entry.conversationId ?? null,
    userId: entry.userId ?? null,
    action: entry.action,
    toolName: entry.toolName ?? null,
    aiNoticeVersion: entry.aiNoticeVersion ?? null,
    metadata: entry.metadata ?? {},
  });
}

/**
 * The ticket, its transcript and the audit entry of the handoff, in one transaction: a person is
 * never asked to look at a ticket whose conversation did not arrive.
 */
export async function createSupportTicket(
  db: ApiDatabase,
  ticket: NewSupportTicket,
  transcript: readonly NewSupportMessage[],
  audit: Omit<NewSupportAuditLog, 'tenantId' | 'ticketId'>,
): Promise<SupportTicket> {
  return db.transaction(async (tx) => {
    const [row] = await tx
      .insert(supportTickets)
      .values({
        tenantId: ticket.tenantId,
        conversationId: ticket.conversationId ?? null,
        sessionId: ticket.sessionId ?? null,
        userId: ticket.userId ?? null,
        requesterEmail: ticket.requesterEmail ?? null,
        requesterName: ticket.requesterName ?? null,
        channel: ticket.channel ?? 'widget',
        category: ticket.category,
        subject: ticket.subject,
        reason: ticket.reason ?? null,
        aiNoticeVersion: ticket.aiNoticeVersion ?? null,
        locale: ticket.locale ?? null,
        clientContext: ticket.clientContext ?? null,
      })
      .returning();
    if (!row) throw new Error('Could not save a support ticket');
    if (transcript.length > 0) {
      // One statement. The conversation's order is the timestamps': a millisecond apart each, because
      // ids minted in the same millisecond sort arbitrarily (`db/schema/CONVENTIONS.md`), and a
      // transcript read out of order answers a question nobody asked.
      const start = Date.now();
      await tx.insert(supportMessages).values(
        transcript.map((message, index) => ({
          ticketId: row.id,
          tenantId: ticket.tenantId,
          senderType: message.senderType,
          senderId: message.senderId ?? null,
          senderName: message.senderName ?? null,
          body: message.body,
          isInternalNote: message.isInternalNote ?? false,
          metadata: message.metadata ?? {},
          createdAt: new Date(start + index),
        })),
      );
    }
    await insertSupportAuditLog(tx, { ...audit, tenantId: ticket.tenantId, ticketId: row.id });
    return row;
  });
}

export async function findSupportTicket(db: Executor, tenantId: string, id: string) {
  const [row] = await db
    .select()
    .from(supportTickets)
    .where(and(eq(supportTickets.tenantId, tenantId), eq(supportTickets.id, id)));
  return row ?? null;
}

export function listSupportMessages(db: Executor, tenantId: string, ticketId: string) {
  return db
    .select()
    .from(supportMessages)
    .where(and(eq(supportMessages.tenantId, tenantId), eq(supportMessages.ticketId, ticketId)))
    .orderBy(asc(supportMessages.createdAt), asc(supportMessages.id));
}

export function listSupportAuditLogs(db: Executor, tenantId: string, ticketId: string) {
  return db
    .select()
    .from(supportAuditLogs)
    .where(and(eq(supportAuditLogs.tenantId, tenantId), eq(supportAuditLogs.ticketId, ticketId)))
    .orderBy(asc(supportAuditLogs.createdAt), asc(supportAuditLogs.id));
}
