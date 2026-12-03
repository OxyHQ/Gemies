/** Which inference failures are a usage limit with a time to wait for (ADR 0051). */

import type { InferenceErrorCode } from '@oxy.so/contracts';
import {
  PROVIDER_LIMIT_MAX_WAIT_MS,
  PROVIDER_LIMIT_MIN_WAIT_MS,
} from '../../domain/usage-limit.js';
import { findInferenceError } from '../errors/failover-error.js';

const USAGE_LIMIT_CODES: ReadonlySet<InferenceErrorCode> = new Set([
  'rate_limited',
  'quota_exceeded',
]);

/**
 * When the inference edge says this failure's limit resets, or `null`: another kind of failure, no
 * time given, or a wait too short or too long to be one. Only the edge's own code and delay are
 * read; a reset time is never guessed from an error's words.
 */
export function providerUsageResetsAt(error: unknown, now: number = Date.now()): Date | null {
  const inference = findInferenceError(error);
  if (inference === undefined || !USAGE_LIMIT_CODES.has(inference.code)) return null;
  const waitMs = inference.retryAfterMs;
  if (waitMs === undefined || !(waitMs >= PROVIDER_LIMIT_MIN_WAIT_MS)) return null;
  if (waitMs > PROVIDER_LIMIT_MAX_WAIT_MS) return null;
  return new Date(now + waitMs);
}
