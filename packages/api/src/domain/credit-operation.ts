/** Alia-owned vocabularies, shared by runtime and database checks. */
export const CREDIT_OPERATION_STATUSES = ['admitted', 'settled', 'refunded'] as const;
export const CREDIT_PRICING_RULES = ['catalogue_price', 'base_rate', 'minimum'] as const;
export const CREDIT_PRICE_BOOK_SOURCES = [
  'oxy_catalogue_cache',
  'catalogue_unavailable_base_rate',
] as const;

/**
 * How long a chat request's hold may stay unsettled before credit reconciliation takes it over:
 * the process that owned it is gone. Longer than any request lives (an external agent's turn is
 * bounded by `EXTERNAL_TURN_TIMEOUT_MS`, a hosted one by 80 s).
 */
export const CHAT_HOLD_RECOVERY_MS = 15 * 60 * 1000;
