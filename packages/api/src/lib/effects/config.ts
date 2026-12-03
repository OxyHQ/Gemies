/**
 * The one switch for the transactional effect outbox (ADR 0049).
 *
 * Read per call, never cached at import: tests flip it, and an operator who flips it on a running
 * task expects the next turn to follow it.
 *
 * `EFFECT_OUTBOX_ENABLED` decides where a turn's side effects are WRITTEN. Off (the default,
 * everywhere), a finished turn settles its credits and sends its notification directly, as it
 * always has. On, it writes them as outbox rows and the worker runs them. The worker itself always
 * runs, so rows written before a flip back to off still drain instead of being stranded.
 */

export function effectOutboxEnabled(): boolean {
  const raw = process.env.EFFECT_OUTBOX_ENABLED?.trim().toLowerCase();
  return raw === '1' || raw === 'true';
}
