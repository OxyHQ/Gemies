/**
 * The effect that mails a staff reply (`support.email.send`).
 *
 * Idempotent: a message already `sent` is left alone, and the Message-ID is the one stored on the
 * row, so a second attempt (a lapsed lease, a retry after Oxy's answer was lost) asks Oxy for the
 * same Idempotency-Key and Oxy sends it once.
 */
import type { ApiDatabase } from '../../db/index.js';
import {
  findSupportMessage,
  findSupportTicket,
  listTicketEmailMessageIds,
  markSupportEmailDelivery,
} from '../../db/support/supportRepository.js';
import { PermanentEffectError, type SupportEmailSendEffect } from '../../domain/effect-outbox.js';
import { log } from '../logger.js';
import { replySubject, SupportMailError, supportMail } from './mail.js';
import { findSupportTenant } from './tenants.js';

export async function sendSupportReplyEmail(
  db: ApiDatabase,
  effect: SupportEmailSendEffect,
): Promise<void> {
  const tenant = findSupportTenant(effect.tenantId);
  const [message, ticket] = await Promise.all([
    findSupportMessage(db, effect.tenantId, effect.messageId),
    findSupportTicket(db, effect.tenantId, effect.ticketId),
  ]);
  if (!tenant || !message || !ticket || message.ticketId !== ticket.id) {
    throw new PermanentEffectError('The reply, its ticket or its tenant no longer exists');
  }
  // A note is never mailed, whatever a caller queued.
  if (message.isInternalNote || message.senderType !== 'staff') {
    throw new PermanentEffectError('Only a staff reply is mailed');
  }
  if (message.emailDelivery === 'sent') return;
  if (!ticket.requesterEmail || !message.emailMessageId) {
    await markSupportEmailDelivery(db, effect.tenantId, message.id, 'none');
    return;
  }
  const thread = (await listTicketEmailMessageIds(db, effect.tenantId, ticket.id)).filter(
    (id) => id !== message.emailMessageId,
  );
  try {
    await supportMail().send({
      from: tenant.supportEmail,
      fromName: `${tenant.name} Support`,
      to: { address: ticket.requesterEmail, name: ticket.requesterName },
      subject: replySubject(ticket.subject),
      text: message.body,
      messageId: message.emailMessageId,
      inReplyTo: thread[thread.length - 1] ?? null,
      references: thread.slice(-20),
    });
  } catch (error) {
    if (error instanceof SupportMailError && error.permanent) {
      await markSupportEmailDelivery(db, effect.tenantId, message.id, 'failed');
      log.general.error(
        { tenant: tenant.id, ticketId: ticket.id, messageId: message.id },
        'Support email refused for good',
      );
      throw new PermanentEffectError(error.message);
    }
    throw error;
  }
  await markSupportEmailDelivery(db, effect.tenantId, message.id, 'sent');
}
