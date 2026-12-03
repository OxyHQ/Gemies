/**
 * The one switch for the transactional effect outbox (ADR 0049).
 *
 * It is a code default, not an environment variable: turning it on is a reviewed change to
 * {@link EFFECT_OUTBOX_ENABLED} that ships through the normal deploy, and it is the same in every
 * environment.
 *
 * It decides where a finished turn's side effects are WRITTEN. Off (the default), a finished turn
 * settles its credits and sends its notification directly, as it always has. On, it writes them as
 * outbox rows and the worker runs them. The worker itself always runs, so rows written while this
 * was on still drain after it is turned back off.
 */

export const EFFECT_OUTBOX_ENABLED = false;

/** A function, not the constant itself, so a test can stand in for the switch. */
export function effectOutboxEnabled(): boolean {
  return EFFECT_OUTBOX_ENABLED;
}
