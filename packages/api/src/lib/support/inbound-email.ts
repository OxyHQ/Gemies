/**
 * What `POST /support/inbound-email` accepts, and which mail it sets aside.
 *
 * Oxy (the mail server) delivers `support@oxy.so` to its human mailbox first, and forwards a copy
 * here. Nothing in this module decides what a person sees of the mail: it only says whether the
 * mail is a person's (a ticket) or a machine's (left in the mailbox, recorded in the audit log),
 * so an auto-reply, a bounce or a list message cannot open a ticket, and an answer to a bounce
 * cannot start a conversation between two autoresponders.
 */
import { z } from 'zod';
import type { SupportTenant } from './tenants.js';

const messageId = z.string().trim().min(3).max(998);
const address = z.string().trim().toLowerCase().email().max(254);

export const inboundEmailSchema = z.object({
  eventId: z.string().min(1).max(300),
  to: address,
  receivedAt: z.string().datetime({ offset: true }).optional(),
  message: z.object({
    messageId,
    inReplyTo: messageId.nullable().optional(),
    references: z.array(messageId).max(50).default([]),
    from: z.object({ address, name: z.string().trim().max(200).nullish() }),
    replyTo: z
      .object({ address, name: z.string().trim().max(200).nullish() })
      .nullable()
      .optional(),
    subject: z.string().max(1_000).default(''),
    text: z.string().max(100_000).default(''),
    date: z.string().optional(),
    headers: z.record(z.string().max(60), z.string().max(2_000)).default({}),
    attachments: z
      .array(
        z.object({
          filename: z.string().max(255),
          contentType: z.string().max(200),
          size: z.number().int().nonnegative(),
        }),
      )
      .max(50)
      .default([]),
  }),
});

export type InboundEmailBody = z.infer<typeof inboundEmailSchema>;

/** `support+billing@oxy.so` is `support@oxy.so`. */
export function baseAddress(value: string): string {
  const [local = '', domain = ''] = value.trim().toLowerCase().split('@');
  return `${local.split('+')[0]}@${domain}`;
}

export function tenantForRecipient(
  to: string,
  tenants: readonly SupportTenant[],
): SupportTenant | null {
  const wanted = baseAddress(to);
  return tenants.find((tenant) => tenant.supportEmail.toLowerCase() === wanted) ?? null;
}

const MACHINE_SENDERS =
  /^(?:mailer-daemon|postmaster|no-?reply|do-?not-?reply|bounce[s]?|notifications?)(?:[+._-].*)?$/i;

export type IgnoredReason = 'auto_generated' | 'own_address';

/**
 * Why this mail is not a person's, or null when it is. Conservative by design: a doubtful mail is
 * a ticket (a person looks at it), and the RFC 3834 / list / bulk markers are exactly what a
 * machine adds to mail it does not expect anyone to answer.
 */
export function ignoredReason(
  message: InboundEmailBody['message'],
  tenant: SupportTenant,
): IgnoredReason | null {
  const from = message.from.address.toLowerCase();
  if (baseAddress(from) === tenant.supportEmail.toLowerCase()) return 'own_address';
  const headers = message.headers;
  const autoSubmitted = headers['auto-submitted']?.trim().toLowerCase();
  if (autoSubmitted && autoSubmitted !== 'no') return 'auto_generated';
  if (/^(?:bulk|list|junk|auto_reply)$/i.test(headers.precedence?.trim() ?? '')) {
    return 'auto_generated';
  }
  if (headers['list-id'] || headers['list-unsubscribe']) return 'auto_generated';
  if (headers['x-auto-response-suppress']) return 'auto_generated';
  const returnPath = headers['return-path']?.trim();
  if (returnPath === '<>') return 'auto_generated';
  if (
    /multipart\/report|delivery-status|disposition-notification/i.test(
      headers['content-type'] ?? '',
    )
  ) {
    return 'auto_generated';
  }
  if (MACHINE_SENDERS.test(from.split('@')[0] ?? '')) return 'auto_generated';
  return null;
}

/** The subject a ticket gets: what the sender wrote, without the `Re:` chain, one line, bounded. */
export function ticketSubjectFrom(subject: string): string {
  const one = subject
    .replace(/\s+/g, ' ')
    .replace(/^(?:\s*(?:re|fwd?|aw|sv|rv)\s*:\s*)+/i, '')
    .trim();
  return (one === '' ? '(no subject)' : one).slice(0, 200);
}
