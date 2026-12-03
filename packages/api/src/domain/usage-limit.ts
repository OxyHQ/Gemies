/**
 * Turns waiting out a usage limit (ADR 0051).
 *
 * A limit with a known reset time is a wait, not a failure: the time is stored and told to the
 * client, and, behind a code default that is off, the waiting turn is answered once it arrives.
 */

/** `plan_window`: Gemies' own rolling window. `provider`: the inference edge's refusal. */
export const USAGE_LIMIT_SOURCES = ['plan_window', 'provider'] as const;
export type UsageLimitSource = (typeof USAGE_LIMIT_SOURCES)[number];

export const USAGE_LIMIT_WAIT_STATES = [
  'waiting',
  'resuming',
  'resumed',
  'failed',
  'superseded',
] as const;
export type UsageLimitWaitState = (typeof USAGE_LIMIT_WAIT_STATES)[number];

/** `error.details.limitType` of a provider's limit, which the client's dialog reads. */
export const PROVIDER_USAGE_LIMIT_TYPE = 'provider_usage';

/** A provider wait shorter than this is a rate blip: the ordinary Retry answers it. */
export const PROVIDER_LIMIT_MIN_WAIT_MS = 60_000;
/** A reset further out than this is not a time anybody waits for. */
export const PROVIDER_LIMIT_MAX_WAIT_MS = 7 * 24 * 60 * 60 * 1000;

/** How long a claimed wait is its worker's. Longer than the turn it runs. */
export const USAGE_LIMIT_RESUME_LEASE_MS = 5 * 60 * 1000;
/** A conversation busy with another turn is looked at again after this. */
export const USAGE_LIMIT_BUSY_DEFER_MS = 60_000;
/** A row outlives its reset by this long; a reset older than that is never resumed. */
export const USAGE_LIMIT_WAIT_RETENTION_MS = 24 * 60 * 60 * 1000;
/** Messages of the conversation a resumed turn reads. */
export const USAGE_LIMIT_RESUME_HISTORY = 20;
