/**
 * The closed vocabularies of customer support (`routes/support.ts`, `@oxyhq/support`).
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
