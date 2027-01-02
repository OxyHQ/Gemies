/**
 * The closed vocabularies of customer support (`routes/support.ts`, `docs/customer-support.md`).
 *
 * A leaf module: the schema renders its CHECKs from these tuples and the request validators read
 * the same ones, so the two cannot disagree (`db/schema/CONVENTIONS.md`).
 */

/** Where a ticket came from. `email` is Step 3's inbound lane; the widget is `widget`. */
export const SUPPORT_CHANNELS = ['widget', 'email'] as const;
export type SupportChannel = (typeof SUPPORT_CHANNELS)[number];

export const SUPPORT_CATEGORIES = [
  'general',
  'billing',
  'refund',
  'account_deletion',
  'security',
  'other',
] as const;
export type SupportCategory = (typeof SUPPORT_CATEGORIES)[number];

export const SUPPORT_STATUSES = ['open', 'pending', 'resolved', 'closed'] as const;
export type SupportStatus = (typeof SUPPORT_STATUSES)[number];

export const SUPPORT_SENDER_TYPES = ['customer', 'ai', 'staff', 'system'] as const;
export type SupportSenderType = (typeof SUPPORT_SENDER_TYPES)[number];

/** Which way a message travelled: typed into the widget, received by email, or written by staff. */
export const SUPPORT_MESSAGE_VIAS = ['widget', 'email', 'staff'] as const;
export type SupportMessageVia = (typeof SUPPORT_MESSAGE_VIAS)[number];

/** A staff reply's trip by email: `none` when the message is not mail, `pending` until Oxy has it. */
export const SUPPORT_EMAIL_DELIVERIES = ['none', 'pending', 'sent', 'failed'] as const;
export type SupportEmailDelivery = (typeof SUPPORT_EMAIL_DELIVERIES)[number];

/** The decisions only a person takes. Recording one executes nothing. */
export const SUPPORT_DECISION_KINDS = ['refund', 'account_deletion'] as const;
export type SupportDecisionKind = (typeof SUPPORT_DECISION_KINDS)[number];

export const SUPPORT_DECISION_OUTCOMES = ['approved', 'denied'] as const;
export type SupportDecisionOutcome = (typeof SUPPORT_DECISION_OUTCOMES)[number];

/** What a support visitor's principal id starts with (ADR 0054): no Oxy account id does. */
export const SUPPORT_PRINCIPAL_PREFIX = 'support-visitor:';

/** Whether a conversation's owner is a visitor and not an account: nobody is told about it, or billed. */
export function isSupportPrincipalId(ownerId: string): boolean {
  return ownerId.startsWith(SUPPORT_PRINCIPAL_PREFIX);
}

/**
 * Oxy's operator key for the Gemies application (ADR 0056 of oxy: declared in its first-party
 * registry, held by the owning organization's owners and admins). It must stay the registry's key.
 */
export const SUPPORT_STAFF_PERMISSION = 'support.operate';
