/** A one-time credit-pack order (`lib/credit-packs/`). */
export const CREDIT_PACK_ORDER_STATUSES = ['pending', 'fulfilled', 'closed'] as const;
export type CreditPackOrderStatus = (typeof CREDIT_PACK_ORDER_STATUSES)[number];

/**
 * Why a closed order granted nothing: the first three are Oxy's answers;
 * `abandoned` is an order Oxy never heard of (the request that made it failed).
 */
export const CREDIT_PACK_CLOSED_REASONS = [
  'unpaid',
  'country_unavailable',
  'country_manual_refund',
  'abandoned',
] as const;
export type CreditPackClosedReason = (typeof CREDIT_PACK_CLOSED_REASONS)[number];
