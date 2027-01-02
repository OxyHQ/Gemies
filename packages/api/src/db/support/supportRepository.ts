/**
 * Support tickets, their messages and the audit trail (`db/schema/support.ts`).
 *
 * Every function names its tenant and filters by it: a ticket of one product is not reachable
 * from another's id.
 */
import { isUniqueViolation } from '@oxy.so/db';
import { and, asc, desc, eq, gt, ilike, inArray, isNull, lt, or, sql } from 'drizzle-orm';
import type {
  SupportCategory,
  SupportChannel,
  SupportDecisionKind,
  SupportDecisionOutcome,
  SupportEmailDelivery,
  SupportMessageVia,
  SupportSenderType,
  SupportStatus,
} from '../../domain/support';
import { enqueueEffect } from '../coordination/effectOutboxRepository';
import type { ApiDatabase, Executor } from '../index';
import {
  supportAuditLogs,
  supportDecisions,
  supportMessages,
  supportTickets,
} from '../schema/support';

export type SupportTicket = typeof supportTickets.$inferSelect;
export type SupportMessage = typeof supportMessages.$inferSelect;
export type SupportAuditLog = typeof supportAuditLogs.$inferSelect;
export type SupportDecision = typeof supportDecisions.$inferSelect;

export interface NewSupportMessage {
  senderType: SupportSenderType;
  senderId?: string | null;
  senderName?: string | null;
  body: string;
  isInternalNote?: boolean;
  via?: SupportMessageVia;
  emailMessageId?: string | null;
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
  /** SHA-256 of the secret handed to a visitor; see `supportTickets.customerTokenHash`. */
  customerTokenHash?: string | null;
  /** The Message-ID of the email that opened the ticket. */
  externalEmailMessageId?: string | null;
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
        customerTokenHash: ticket.customerTokenHash ?? null,
        externalEmailMessageId: ticket.externalEmailMessageId ?? null,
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
          via: message.via ?? 'widget',
          emailMessageId: message.emailMessageId ?? null,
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

/* -------------------------------------------------------------------------- */
/*  The inbox                                                                  */
/* -------------------------------------------------------------------------- */

export interface SupportStaffActor {
  userId: string;
  name: string | null;
}

export interface TicketListFilter {
  statuses?: readonly SupportStatus[];
  category?: SupportCategory;
  channel?: SupportChannel;
  /** `'unassigned'`, or an account id (the caller resolves `me`). */
  assignee?: 'unassigned' | { userId: string };
  awaitingStaff?: boolean;
  /** Free text: matched against the subject, the requester and the ticket's id. */
  query?: string;
  limit: number;
  cursor?: string | null;
}

export type TicketRow = SupportTicket & { messageCount: number };

function encodeCursor(row: { lastMessageAt: Date; id: string }): string {
  return Buffer.from(JSON.stringify([row.lastMessageAt.toISOString(), row.id])).toString(
    'base64url',
  );
}

function decodeCursor(cursor: string): { at: Date; id: string } | null {
  try {
    const parsed: unknown = JSON.parse(Buffer.from(cursor, 'base64url').toString('utf8'));
    if (!Array.isArray(parsed) || typeof parsed[0] !== 'string' || typeof parsed[1] !== 'string') {
      return null;
    }
    const at = new Date(parsed[0]);
    return Number.isNaN(at.getTime()) ? null : { at, id: parsed[1] };
  } catch {
    return null;
  }
}

/** `%` and `_` in what a person typed are theirs, not the pattern's. */
function likePattern(text: string): string {
  return `%${text.replace(/[\\%_]/g, (c) => `\\${c}`)}%`;
}

export class InvalidCursorError extends Error {
  constructor() {
    super('The cursor is not one this inbox issued.');
    this.name = 'InvalidCursorError';
  }
}

/** Newest activity first. One extra row is read to know whether there is a next page. */
export async function listSupportTickets(
  db: Executor,
  tenantId: string,
  filter: TicketListFilter,
): Promise<{ tickets: TicketRow[]; nextCursor: string | null }> {
  const conditions = [eq(supportTickets.tenantId, tenantId)];
  if (filter.statuses?.length)
    conditions.push(inArray(supportTickets.status, [...filter.statuses]));
  if (filter.category) conditions.push(eq(supportTickets.category, filter.category));
  if (filter.channel) conditions.push(eq(supportTickets.channel, filter.channel));
  if (filter.assignee === 'unassigned') conditions.push(isNull(supportTickets.assigneeId));
  else if (filter.assignee) conditions.push(eq(supportTickets.assigneeId, filter.assignee.userId));
  if (filter.awaitingStaff !== undefined) {
    conditions.push(eq(supportTickets.awaitingStaff, filter.awaitingStaff));
  }
  if (filter.query) {
    const pattern = likePattern(filter.query);
    const match = or(
      ilike(supportTickets.subject, pattern),
      ilike(supportTickets.requesterEmail, pattern),
      ilike(supportTickets.requesterName, pattern),
      eq(supportTickets.id, filter.query),
    );
    if (match) conditions.push(match);
  }
  if (filter.cursor) {
    const cursor = decodeCursor(filter.cursor);
    if (!cursor) throw new InvalidCursorError();
    const after = or(
      lt(supportTickets.lastMessageAt, cursor.at),
      and(eq(supportTickets.lastMessageAt, cursor.at), lt(supportTickets.id, cursor.id)),
    );
    if (after) conditions.push(after);
  }
  const rows = await db
    .select({
      ticket: supportTickets,
      // Table-qualified by hand: inside a single-table select drizzle writes `"ticket_id" = "id"`,
      // which compares the messages' own columns.
      messageCount: sql<number>`(
        select count(*)::int from support_messages m
        where m.ticket_id = support_tickets.id
          and m.is_internal_note = false
          and m.sender_type <> 'system'
      )`,
    })
    .from(supportTickets)
    .where(and(...conditions))
    .orderBy(desc(supportTickets.lastMessageAt), desc(supportTickets.id))
    .limit(filter.limit + 1);
  const page = rows.slice(0, filter.limit);
  const last = page[page.length - 1];
  return {
    tickets: page.map((row) => ({ ...row.ticket, messageCount: row.messageCount })),
    nextCursor: rows.length > filter.limit && last ? encodeCursor(last.ticket) : null,
  };
}

export async function countSupportTickets(db: Executor, tenantId: string) {
  const rows = await db
    .select({
      status: supportTickets.status,
      total: sql<number>`count(*)::int`,
      unassigned: sql<number>`count(*) filter (where ${supportTickets.assigneeId} is null)::int`,
    })
    .from(supportTickets)
    .where(eq(supportTickets.tenantId, tenantId))
    .groupBy(supportTickets.status);
  const counts = { open: 0, pending: 0, resolved: 0, closed: 0, unassigned: 0 };
  for (const row of rows) {
    counts[row.status] = row.total;
    // "Unassigned" is the queue still to be taken: a finished ticket is nobody's work.
    if (row.status === 'open' || row.status === 'pending') counts.unassigned += row.unassigned;
  }
  return counts;
}

export async function ticketMessageCount(db: Executor, tenantId: string, ticketId: string) {
  const [row] = await db
    .select({ total: sql<number>`count(*)::int` })
    .from(supportMessages)
    .where(
      and(
        eq(supportMessages.tenantId, tenantId),
        eq(supportMessages.ticketId, ticketId),
        eq(supportMessages.isInternalNote, false),
        sql`${supportMessages.senderType} <> 'system'`,
      ),
    );
  return row?.total ?? 0;
}

export function listSupportDecisions(db: Executor, tenantId: string, ticketId: string) {
  return db
    .select()
    .from(supportDecisions)
    .where(and(eq(supportDecisions.tenantId, tenantId), eq(supportDecisions.ticketId, ticketId)))
    .orderBy(asc(supportDecisions.decidedAt), asc(supportDecisions.id));
}

async function touchTicket(
  tx: Executor,
  tenantId: string,
  ticketId: string,
  set: Partial<typeof supportTickets.$inferInsert>,
): Promise<SupportTicket> {
  const [row] = await tx
    .update(supportTickets)
    .set({ ...set, updatedAt: sql`date_trunc('milliseconds', now())` })
    .where(and(eq(supportTickets.tenantId, tenantId), eq(supportTickets.id, ticketId)))
    .returning();
  if (!row) throw new Error('Support ticket vanished during an update');
  return row;
}

export class SupportTicketClosedError extends Error {
  constructor() {
    super('The ticket is closed.');
    this.name = 'SupportTicketClosedError';
  }
}

export interface StaffReplyInput {
  tenantId: string;
  ticketId: string;
  staff: SupportStaffActor;
  body: string;
  clientRequestId?: string | null;
  /** The Message-ID minted for the email, when the reply goes out by email. */
  emailMessageId?: string | null;
}

/**
 * A staff reply: the message, the ticket's new state, the audit entry and (when it goes by email)
 * the job that sends it, in one transaction, so a reply that is visible is a reply that will be
 * mailed, and a retry of the same `clientRequestId` stores and sends it once.
 */
export async function addStaffReply(
  db: ApiDatabase,
  input: StaffReplyInput,
): Promise<{ message: SupportMessage; ticket: SupportTicket; replayed: boolean }> {
  try {
    return await db.transaction(async (tx) => {
      const ticket = await findSupportTicketForUpdate(tx, input.tenantId, input.ticketId);
      if (!ticket) throw new SupportTicketMissingError();
      if (input.clientRequestId) {
        const [existing] = await tx
          .select()
          .from(supportMessages)
          .where(
            and(
              eq(supportMessages.ticketId, ticket.id),
              eq(supportMessages.clientRequestId, input.clientRequestId),
            ),
          );
        if (existing) return { message: existing, ticket, replayed: true };
      }
      const byEmail = input.emailMessageId != null;
      const [message] = await tx
        .insert(supportMessages)
        .values({
          ticketId: ticket.id,
          tenantId: input.tenantId,
          senderType: 'staff',
          senderId: input.staff.userId,
          senderName: input.staff.name,
          body: input.body,
          via: 'staff',
          emailMessageId: input.emailMessageId ?? null,
          emailDelivery: byEmail ? 'pending' : 'none',
          clientRequestId: input.clientRequestId ?? null,
        })
        .returning();
      if (!message) throw new Error('Could not save a support reply');
      const updated = await touchTicket(tx, input.tenantId, ticket.id, {
        // A reply waits on the customer; it also reopens a finished ticket, the way a person would.
        status: 'pending',
        resolvedAt: null,
        awaitingStaff: false,
        lastMessageAt: message.createdAt,
        ...(ticket.assigneeId === null
          ? { assigneeId: input.staff.userId, assigneeName: input.staff.name }
          : {}),
      });
      if (byEmail) {
        await enqueueEffect(tx, {
          kind: 'support.email.send',
          dedupeKey: `support.email.send:${message.id}`,
          payload: { tenantId: input.tenantId, ticketId: ticket.id, messageId: message.id },
        });
      }
      await insertSupportAuditLog(tx, {
        tenantId: input.tenantId,
        ticketId: ticket.id,
        userId: input.staff.userId,
        action: 'staff_reply',
        metadata: { messageId: message.id, email: byEmail },
      });
      return { message, ticket: updated, replayed: false };
    });
  } catch (error) {
    // A parallel request with the same `clientRequestId` won the unique index: answer with its row.
    if (input.clientRequestId && isUniqueViolation(error, 'support_messages_client_request_uidx')) {
      const [existing] = await db
        .select()
        .from(supportMessages)
        .where(
          and(
            eq(supportMessages.tenantId, input.tenantId),
            eq(supportMessages.ticketId, input.ticketId),
            eq(supportMessages.clientRequestId, input.clientRequestId),
          ),
        );
      const ticket = await findSupportTicket(db, input.tenantId, input.ticketId);
      if (existing && ticket) return { message: existing, ticket, replayed: true };
    }
    throw error;
  }
}

export class SupportTicketMissingError extends Error {
  constructor() {
    super('No such ticket.');
    this.name = 'SupportTicketMissingError';
  }
}

function findSupportTicketForUpdate(tx: Executor, tenantId: string, id: string) {
  return tx
    .select()
    .from(supportTickets)
    .where(and(eq(supportTickets.tenantId, tenantId), eq(supportTickets.id, id)))
    .for('update')
    .then((rows) => rows[0] ?? null);
}

/** An internal note: staff-only, never listed by `listCustomerMessages`, never mailed. */
export async function addInternalNote(
  db: ApiDatabase,
  input: {
    tenantId: string;
    ticketId: string;
    staff: SupportStaffActor;
    body: string;
    clientRequestId?: string | null;
  },
): Promise<SupportMessage> {
  return db.transaction(async (tx) => {
    const ticket = await findSupportTicketForUpdate(tx, input.tenantId, input.ticketId);
    if (!ticket) throw new SupportTicketMissingError();
    if (input.clientRequestId) {
      const [existing] = await tx
        .select()
        .from(supportMessages)
        .where(
          and(
            eq(supportMessages.ticketId, ticket.id),
            eq(supportMessages.clientRequestId, input.clientRequestId),
          ),
        );
      if (existing) return existing;
    }
    const [message] = await tx
      .insert(supportMessages)
      .values({
        ticketId: ticket.id,
        tenantId: input.tenantId,
        senderType: 'staff',
        senderId: input.staff.userId,
        senderName: input.staff.name,
        body: input.body,
        isInternalNote: true,
        via: 'staff',
        clientRequestId: input.clientRequestId ?? null,
      })
      .returning();
    if (!message) throw new Error('Could not save an internal note');
    await insertSupportAuditLog(tx, {
      tenantId: input.tenantId,
      ticketId: ticket.id,
      userId: input.staff.userId,
      action: 'staff_note',
      metadata: { messageId: message.id },
    });
    return message;
  });
}

export async function assignSupportTicket(
  db: ApiDatabase,
  input: {
    tenantId: string;
    ticketId: string;
    by: SupportStaffActor;
    assignee: { userId: string; name: string | null } | null;
  },
): Promise<SupportTicket> {
  return db.transaction(async (tx) => {
    const ticket = await findSupportTicketForUpdate(tx, input.tenantId, input.ticketId);
    if (!ticket) throw new SupportTicketMissingError();
    const updated = await touchTicket(tx, input.tenantId, ticket.id, {
      assigneeId: input.assignee?.userId ?? null,
      assigneeName: input.assignee?.name ?? null,
    });
    await insertSupportAuditLog(tx, {
      tenantId: input.tenantId,
      ticketId: ticket.id,
      userId: input.by.userId,
      action: input.assignee ? 'ticket_assigned' : 'ticket_unassigned',
      metadata: { from: ticket.assigneeId, to: input.assignee?.userId ?? null },
    });
    return updated;
  });
}

export async function setSupportTicketStatus(
  db: ApiDatabase,
  input: { tenantId: string; ticketId: string; by: SupportStaffActor; status: SupportStatus },
): Promise<SupportTicket> {
  return db.transaction(async (tx) => {
    const ticket = await findSupportTicketForUpdate(tx, input.tenantId, input.ticketId);
    if (!ticket) throw new SupportTicketMissingError();
    const finished = input.status === 'resolved' || input.status === 'closed';
    const updated = await touchTicket(tx, input.tenantId, ticket.id, {
      status: input.status,
      resolvedAt: finished ? (ticket.resolvedAt ?? new Date()) : null,
    });
    await insertSupportAuditLog(tx, {
      tenantId: input.tenantId,
      ticketId: ticket.id,
      userId: input.by.userId,
      action: 'status_changed',
      metadata: { from: ticket.status, to: input.status },
    });
    return updated;
  });
}

export interface NewSupportDecision {
  tenantId: string;
  ticketId: string;
  kind: SupportDecisionKind;
  outcome: SupportDecisionOutcome;
  note: string;
  amountMinor?: number | null;
  currency?: string | null;
  reviewer: SupportStaffActor;
}

/** The reviewer and the time are the server's: the caller's session and `now()`, never a body field. */
export async function recordSupportDecision(
  db: ApiDatabase,
  input: NewSupportDecision,
): Promise<SupportDecision> {
  return db.transaction(async (tx) => {
    const ticket = await findSupportTicketForUpdate(tx, input.tenantId, input.ticketId);
    if (!ticket) throw new SupportTicketMissingError();
    const [row] = await tx
      .insert(supportDecisions)
      .values({
        ticketId: ticket.id,
        tenantId: input.tenantId,
        kind: input.kind,
        outcome: input.outcome,
        note: input.note,
        amountMinor: input.amountMinor ?? null,
        currency: input.currency ?? null,
        reviewerId: input.reviewer.userId,
        reviewerName: input.reviewer.name,
      })
      .returning();
    if (!row) throw new Error('Could not record a support decision');
    await insertSupportAuditLog(tx, {
      tenantId: input.tenantId,
      ticketId: ticket.id,
      userId: input.reviewer.userId,
      action: 'decision_recorded',
      metadata: {
        decisionId: row.id,
        kind: input.kind,
        outcome: input.outcome,
        identity: ticket.userId ? 'account' : 'unverified',
      },
    });
    return row;
  });
}

/* -------------------------------------------------------------------------- */
/*  The customer's side                                                        */
/* -------------------------------------------------------------------------- */

/** What a customer may read of a conversation: never a note, never a system line. */
export async function listCustomerMessages(
  db: Executor,
  tenantId: string,
  ticketId: string,
  after: { at: Date; id: string } | null,
  limit: number,
): Promise<SupportMessage[]> {
  const conditions = [
    eq(supportMessages.tenantId, tenantId),
    eq(supportMessages.ticketId, ticketId),
    eq(supportMessages.isInternalNote, false),
    sql`${supportMessages.senderType} <> 'system'`,
  ];
  if (after) {
    const later = or(
      gt(supportMessages.createdAt, after.at),
      and(eq(supportMessages.createdAt, after.at), gt(supportMessages.id, after.id)),
    );
    if (later) conditions.push(later);
  }
  return db
    .select()
    .from(supportMessages)
    .where(and(...conditions))
    .orderBy(asc(supportMessages.createdAt), asc(supportMessages.id))
    .limit(limit);
}

/** The newest message a customer can see: where a widget that already shows the conversation starts listening. */
export async function lastCustomerMessage(db: Executor, tenantId: string, ticketId: string) {
  const [row] = await db
    .select()
    .from(supportMessages)
    .where(
      and(
        eq(supportMessages.tenantId, tenantId),
        eq(supportMessages.ticketId, ticketId),
        eq(supportMessages.isInternalNote, false),
        sql`${supportMessages.senderType} <> 'system'`,
      ),
    )
    .orderBy(desc(supportMessages.createdAt), desc(supportMessages.id))
    .limit(1);
  return row ?? null;
}

/** The open and pending tickets a signed-in person opened, newest first. */
export function listOwnSupportTickets(
  db: Executor,
  tenantId: string,
  userId: string,
  limit: number,
) {
  return db
    .select()
    .from(supportTickets)
    .where(
      and(
        eq(supportTickets.tenantId, tenantId),
        eq(supportTickets.userId, userId),
        inArray(supportTickets.status, ['open', 'pending']),
      ),
    )
    .orderBy(desc(supportTickets.lastMessageAt), desc(supportTickets.id))
    .limit(limit);
}

/** A customer's follow-up. It reopens a ticket that was waiting on them or resolved; a closed one stays closed. */
export async function addCustomerMessage(
  db: ApiDatabase,
  input: {
    tenantId: string;
    ticketId: string;
    body: string;
    userId: string | null;
    name: string | null;
    clientRequestId?: string | null;
  },
): Promise<{ message: SupportMessage; ticket: SupportTicket }> {
  try {
    return await db.transaction(async (tx) => {
      const ticket = await findSupportTicketForUpdate(tx, input.tenantId, input.ticketId);
      if (!ticket) throw new SupportTicketMissingError();
      if (input.clientRequestId) {
        const [existing] = await tx
          .select()
          .from(supportMessages)
          .where(
            and(
              eq(supportMessages.ticketId, ticket.id),
              eq(supportMessages.clientRequestId, input.clientRequestId),
            ),
          );
        if (existing) return { message: existing, ticket };
      }
      if (ticket.status === 'closed') throw new SupportTicketClosedError();
      const [message] = await tx
        .insert(supportMessages)
        .values({
          ticketId: ticket.id,
          tenantId: input.tenantId,
          senderType: 'customer',
          senderId: input.userId,
          senderName: input.name,
          body: input.body,
          via: 'widget',
          clientRequestId: input.clientRequestId ?? null,
        })
        .returning();
      if (!message) throw new Error('Could not save a support message');
      const updated = await touchTicket(tx, input.tenantId, ticket.id, {
        status: 'open',
        resolvedAt: null,
        awaitingStaff: true,
        lastMessageAt: message.createdAt,
      });
      await insertSupportAuditLog(tx, {
        tenantId: input.tenantId,
        ticketId: ticket.id,
        userId: input.userId,
        action: 'customer_message',
        metadata: { messageId: message.id, reopened: ticket.status !== 'open' },
      });
      return { message, ticket: updated };
    });
  } catch (error) {
    if (input.clientRequestId && isUniqueViolation(error, 'support_messages_client_request_uidx')) {
      const [existing] = await db
        .select()
        .from(supportMessages)
        .where(
          and(
            eq(supportMessages.tenantId, input.tenantId),
            eq(supportMessages.ticketId, input.ticketId),
            eq(supportMessages.clientRequestId, input.clientRequestId),
          ),
        );
      const ticket = await findSupportTicket(db, input.tenantId, input.ticketId);
      if (existing && ticket) return { message: existing, ticket };
    }
    throw error;
  }
}

/* -------------------------------------------------------------------------- */
/*  Email out                                                                  */
/* -------------------------------------------------------------------------- */

export async function markSupportEmailDelivery(
  db: Executor,
  tenantId: string,
  messageId: string,
  delivery: SupportEmailDelivery,
) {
  await db
    .update(supportMessages)
    .set({ emailDelivery: delivery })
    .where(and(eq(supportMessages.tenantId, tenantId), eq(supportMessages.id, messageId)));
}

export async function findSupportMessage(db: Executor, tenantId: string, id: string) {
  const [row] = await db
    .select()
    .from(supportMessages)
    .where(and(eq(supportMessages.tenantId, tenantId), eq(supportMessages.id, id)));
  return row ?? null;
}

/** The Message-IDs of the mail already exchanged on a ticket, oldest first: the next mail's References. */
export async function listTicketEmailMessageIds(db: Executor, tenantId: string, ticketId: string) {
  const rows = await db
    .select({ emailMessageId: supportMessages.emailMessageId })
    .from(supportMessages)
    .where(
      and(
        eq(supportMessages.tenantId, tenantId),
        eq(supportMessages.ticketId, ticketId),
        sql`${supportMessages.emailMessageId} is not null`,
        or(eq(supportMessages.via, 'email'), eq(supportMessages.emailDelivery, 'sent')),
      ),
    )
    .orderBy(asc(supportMessages.createdAt), asc(supportMessages.id));
  return rows.flatMap((row) => (row.emailMessageId ? [row.emailMessageId] : []));
}

/* -------------------------------------------------------------------------- */
/*  Email in                                                                   */
/* -------------------------------------------------------------------------- */

export interface InboundSupportEmail {
  tenantId: string;
  /** The Message-ID header: the idempotency key of the whole delivery. */
  emailMessageId: string;
  inReplyTo: string | null;
  references: readonly string[];
  fromAddress: string;
  fromName: string | null;
  subject: string;
  body: string;
  attachments: readonly { filename: string; contentType: string; size: number }[];
}

export interface InboundSupportEmailResult {
  ticket: SupportTicket;
  created: boolean;
  duplicate: boolean;
  /** The ticket it joined, when it did. */
  threaded: boolean;
}

/**
 * File one received email, once.
 *
 * - The same Message-ID twice (a retried delivery) is the first one's answer.
 * - A reply joins the ticket its `In-Reply-To` / `References` name, **only if the sender is that
 *   ticket's requester** and the ticket is not closed. Anything else opens a ticket of its own, with
 *   a staff-only note pointing at the one it looks like a reply to: a sender address alone never
 *   puts words into somebody else's conversation, and a header a stranger can copy never does either.
 * - An email never sets `userId`: a `From` header is not a login.
 */
export async function ingestInboundSupportEmail(
  db: ApiDatabase,
  email: InboundSupportEmail,
): Promise<InboundSupportEmailResult> {
  const sender = email.fromAddress.trim().toLowerCase();
  const existingFor = async () => {
    const [row] = await db
      .select({ ticket: supportTickets })
      .from(supportMessages)
      .innerJoin(supportTickets, eq(supportTickets.id, supportMessages.ticketId))
      .where(
        and(
          eq(supportMessages.tenantId, email.tenantId),
          eq(supportMessages.emailMessageId, email.emailMessageId),
        ),
      );
    return row?.ticket ?? null;
  };
  const already = await existingFor();
  if (already) return { ticket: already, created: false, duplicate: true, threaded: false };

  const candidates = [...new Set([email.inReplyTo, ...email.references].filter(Boolean))].slice(
    0,
    20,
  ) as string[];
  const receivedMetadata = { attachments: email.attachments };

  try {
    return await db.transaction(async (tx) => {
      let parent: SupportTicket | null = null;
      if (candidates.length > 0) {
        const [row] = await tx
          .select({ ticket: supportTickets })
          .from(supportMessages)
          .innerJoin(supportTickets, eq(supportTickets.id, supportMessages.ticketId))
          .where(
            and(
              eq(supportMessages.tenantId, email.tenantId),
              inArray(supportMessages.emailMessageId, candidates),
            ),
          )
          .orderBy(desc(supportMessages.createdAt))
          .limit(1);
        parent = row?.ticket ?? null;
      }
      const sameRequester =
        parent !== null &&
        parent.requesterEmail?.toLowerCase() === sender &&
        parent.status !== 'closed';

      if (parent && sameRequester) {
        const locked = await findSupportTicketForUpdate(tx, email.tenantId, parent.id);
        const [message] = await tx
          .insert(supportMessages)
          .values({
            ticketId: parent.id,
            tenantId: email.tenantId,
            senderType: 'customer',
            senderId: null,
            senderName: email.fromName,
            body: email.body,
            via: 'email',
            emailMessageId: email.emailMessageId,
            metadata: receivedMetadata,
          })
          .returning();
        if (!message || !locked) throw new Error('Could not file an email on its ticket');
        const ticket = await touchTicket(tx, email.tenantId, parent.id, {
          status: 'open',
          resolvedAt: null,
          awaitingStaff: true,
          lastMessageAt: message.createdAt,
        });
        await insertSupportAuditLog(tx, {
          tenantId: email.tenantId,
          ticketId: parent.id,
          action: 'email_received',
          metadata: {
            messageId: message.id,
            threaded: true,
            attachments: email.attachments.length,
          },
        });
        return { ticket, created: false, duplicate: false, threaded: true };
      }

      const [ticket] = await tx
        .insert(supportTickets)
        .values({
          tenantId: email.tenantId,
          channel: 'email',
          category: 'general',
          subject: email.subject,
          requesterEmail: sender,
          requesterName: email.fromName,
          externalEmailMessageId: email.emailMessageId,
        })
        .returning();
      if (!ticket) throw new Error('Could not save a support ticket');
      await tx.insert(supportMessages).values({
        ticketId: ticket.id,
        tenantId: email.tenantId,
        senderType: 'customer',
        senderId: null,
        senderName: email.fromName,
        body: email.body,
        via: 'email',
        emailMessageId: email.emailMessageId,
        metadata: receivedMetadata,
      });
      if (parent) {
        await tx.insert(supportMessages).values({
          ticketId: ticket.id,
          tenantId: email.tenantId,
          senderType: 'system',
          senderName: null,
          body:
            parent.status === 'closed'
              ? `Replies to ticket ${parent.id}, which is closed.`
              : `Looks like a reply to ticket ${parent.id}, but the sender is not that ticket's requester.`,
          isInternalNote: true,
          via: 'staff',
          createdAt: new Date(Date.now() + 1),
        });
      }
      await insertSupportAuditLog(tx, {
        tenantId: email.tenantId,
        ticketId: ticket.id,
        action: 'email_received',
        metadata: {
          threaded: false,
          relatedTicketId: parent?.id ?? null,
          attachments: email.attachments.length,
        },
      });
      return { ticket, created: true, duplicate: false, threaded: false };
    });
  } catch (error) {
    // Two deliveries of one message raced; the loser answers with the winner's ticket.
    if (isUniqueViolation(error)) {
      const winner = await existingFor();
      if (winner) return { ticket: winner, created: false, duplicate: true, threaded: false };
    }
    throw error;
  }
}
