/**
 * The platform-funded fallback that keeps chat answering when a person's credits
 * run out (docs/adr/0048-credits-fallback.md).
 *
 * A LEAF module, per `db/schema/CONVENTIONS.md`: it imports nothing, so the CHECK
 * rendered from `CREDIT_FALLBACK_SCOPES` and the code that reads the budget agree.
 */

/** What one budget row counts: a single account, or everything behind one device hash. */
export const CREDIT_FALLBACK_SCOPES = ['account', 'device'] as const;
export type CreditFallbackScope = (typeof CREDIT_FALLBACK_SCOPES)[number];
