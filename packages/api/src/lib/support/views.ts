/**
 * What the routes say about tickets: one shape for the staff inbox, a smaller one for the customer.
 * A customer's view is built from a different function, never by deleting fields from the staff
 * one, so a field added to a ticket or a message is private until somebody decides otherwise.
 */
import type {
  SupportAuditLog,
  SupportDecision,
  SupportMessage,
  SupportTicket,
} from '../../db/support/supportRepository.js';

const iso = (date: Date | null) => (date ? date.toISOString() : null);

export function staffTicketSummary(ticket: SupportTicket, messageCount: number) {
  return {
    id: ticket.id,
    tenantId: ticket.tenantId,
    channel: ticket.channel,
    category: ticket.category,
    status: ticket.status,
    subject: ticket.subject,
    requesterEmail: ticket.requesterEmail,
    requesterName: ticket.requesterName,
    // Only a signed-in widget session proves who someone is. A typed or mailed address never does.
    identity: ticket.userId ? ('account' as const) : ('unverified' as const),
    assigneeId: ticket.assigneeId,
    assigneeName: ticket.assigneeName,
    locale: ticket.locale,
    messageCount,
    lastMessageAt: ticket.lastMessageAt.toISOString(),
    awaitingStaff: ticket.awaitingStaff,
    createdAt: ticket.createdAt.toISOString(),
    updatedAt: ticket.updatedAt.toISOString(),
    resolvedAt: iso(ticket.resolvedAt),
  };
}

export function staffTicketDetail(ticket: SupportTicket, messageCount: number) {
  return {
    ...staffTicketSummary(ticket, messageCount),
    reason: ticket.reason,
    clientContext: ticket.clientContext,
    aiNoticeVersion: ticket.aiNoticeVersion,
    userId: ticket.userId,
  };
}

function attachmentsOf(message: SupportMessage) {
  const raw = message.metadata.attachments;
  if (!Array.isArray(raw)) return [];
  return raw.flatMap((item) => {
    if (typeof item !== 'object' || item === null) return [];
    const { filename, contentType, size } = item as Record<string, unknown>;
    return typeof filename === 'string' &&
      typeof contentType === 'string' &&
      typeof size === 'number'
      ? [{ filename, contentType, size }]
      : [];
  });
}

export function staffMessage(message: SupportMessage) {
  return {
    id: message.id,
    senderType: message.senderType,
    senderName: message.senderName,
    senderId: message.senderId,
    body: message.body,
    internal: message.isInternalNote,
    via: message.via,
    emailDelivery: message.emailDelivery,
    attachments: attachmentsOf(message),
    createdAt: message.createdAt.toISOString(),
  };
}

export function staffDecision(decision: SupportDecision) {
  return {
    id: decision.id,
    kind: decision.kind,
    outcome: decision.outcome,
    note: decision.note,
    amountMinor: decision.amountMinor,
    currency: decision.currency,
    reviewerId: decision.reviewerId,
    reviewerName: decision.reviewerName,
    decidedAt: decision.decidedAt.toISOString(),
  };
}

export function staffAuditEntry(entry: SupportAuditLog) {
  return {
    id: entry.id,
    action: entry.action,
    userId: entry.userId,
    metadata: entry.metadata,
    createdAt: entry.createdAt.toISOString(),
  };
}

/** The customer's view of one message: who said it, what, when. No ids, no notes, no mail state. */
export function customerMessage(message: SupportMessage, supportName: string) {
  return {
    id: message.id,
    senderType: message.senderType === 'system' ? ('staff' as const) : message.senderType,
    senderName:
      message.senderType === 'staff' ? (message.senderName ?? supportName) : message.senderName,
    body: message.body,
    createdAt: message.createdAt.toISOString(),
  };
}

export function customerTicket(ticket: SupportTicket) {
  return {
    id: ticket.id,
    status: ticket.status,
    subject: ticket.subject,
    updatedAt: ticket.updatedAt.toISOString(),
  };
}
