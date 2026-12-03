/**
 * The typed failures of a ChatGPT turn (Gemies ADR 0047). A failure is always one of these codes with
 * a message fit to show the person: never filler text standing in for an answer, and never a token.
 */

/** Mirrors `error.code` of the daemon's `error` frame in ADR 0047. */
export const CHATGPT_ERROR_CODES = [
  'consent_inactive',
  'origin_refused',
  'user_mismatch',
  'signin_required',
  'usage_limit',
  'busy',
  'upstream',
] as const;
export type ChatgptErrorCode = (typeof CHATGPT_ERROR_CODES)[number];

export class ChatgptTurnError extends Error {
  readonly code: ChatgptErrorCode;
  constructor(code: ChatgptErrorCode, message: string) {
    super(message);
    this.name = 'ChatgptTurnError';
    this.code = code;
  }
}

/** The command that signs this computer in again. */
export const RECONNECT_HINT = 'Run `gemies connect <code> --cli chatgpt` again to sign in.';

const REDACTED = '[redacted]';

/**
 * Replaces every secret in `text`. Tokens are only ever sent to OpenAI, never logged, never part of
 * an error: whatever message is about to leave this module goes through here first.
 */
export function redact(text: string, secrets: readonly (string | undefined)[]): string {
  let out = text;
  for (const secret of secrets) {
    if (secret && secret.length >= 8) out = out.split(secret).join(REDACTED);
  }
  // Anything shaped like a JWT or an `Authorization` value is a credential even if it is not ours.
  return out
    .replace(/eyJ[\w-]{8,}\.[\w-]{8,}\.[\w-]*/g, REDACTED)
    .replace(/(Bearer\s+)[\w.~+/=-]{12,}/gi, `$1${REDACTED}`);
}

/** What a failed call to OpenAI told us, before it is turned into a typed error for the person. */
export interface ApiFailure {
  /** HTTP status; absent for a failure inside the stream. */
  readonly status?: number;
  /** The structured `error.code`, when there was one. */
  readonly code?: string;
  readonly message?: string;
  /** Whether any text was already forwarded: after the first token nothing is retried. */
  readonly emitted: boolean;
}

const USAGE_LIMIT_CODES: ReadonlySet<string> = new Set([
  'subscription_sharing_usage_limit_exceeded',
  'subscription_sharing_workplace_individual_usage_limit_exceeded',
]);
const UNAVAILABLE_CODES: ReadonlySet<string> = new Set([
  'subscription_sharing_usage_unavailable',
  'subscription_sharing_user_unavailable',
  'subscription_sharing_v2_user_unavailable',
]);
const NOT_ELIGIBLE_CODES: ReadonlySet<string> = new Set([
  'subscription_sharing_user_not_eligible',
  'subscription_sharing_v2_user_not_eligible',
  'subscription_sharing_v2_client_not_enabled',
]);
const INVALID_USER_CODES: ReadonlySet<string> = new Set([
  'subscription_sharing_invalid_user',
  'subscription_sharing_v2_invalid_user',
]);

export const USAGE_LIMIT_MESSAGE =
  "Your ChatGPT plan's usage limit was reached. Check chatgpt.com/settings/usage for what is available to you.";

/** The first thing OpenAI rejected was this sign-in: refresh once, then try once more. */
export function isAuthFailure(failure: ApiFailure): boolean {
  return (
    failure.status === 401 || (failure.code !== undefined && INVALID_USER_CODES.has(failure.code))
  );
}

export function isModelNotFound(failure: ApiFailure): boolean {
  return failure.code === 'model_not_found';
}

/** Maps what OpenAI said to a code of ADR 0047 and a message fit for the person. */
export function classifyFailure(
  failure: ApiFailure,
  secrets: readonly (string | undefined)[] = [],
): ChatgptTurnError {
  const { code, status } = failure;
  const prose = failure.message ?? '';
  if (
    (code !== undefined && USAGE_LIMIT_CODES.has(code)) ||
    prose.includes('has reached their Subscription Sharing usage limit')
  ) {
    return new ChatgptTurnError('usage_limit', USAGE_LIMIT_MESSAGE);
  }
  if (isAuthFailure(failure)) {
    return new ChatgptTurnError(
      'signin_required',
      `ChatGPT did not accept this sign-in. ${RECONNECT_HINT}`,
    );
  }
  if (code !== undefined && NOT_ELIGIBLE_CODES.has(code)) {
    return new ChatgptTurnError(
      'upstream',
      "ChatGPT does not let apps use this account's plan (its plan, workspace or policy).",
    );
  }
  if (code !== undefined && UNAVAILABLE_CODES.has(code)) {
    return new ChatgptTurnError(
      'upstream',
      'ChatGPT is temporarily unavailable. Try again shortly.',
    );
  }
  if (code === 'stream_interrupted') {
    return new ChatgptTurnError(
      'upstream',
      'The connection to ChatGPT was interrupted before the answer finished.',
    );
  }
  if (code === 'response_incomplete') {
    return new ChatgptTurnError('upstream', 'ChatGPT stopped before finishing the answer.');
  }
  if (status === 429) {
    return new ChatgptTurnError(
      'upstream',
      'ChatGPT is limiting requests right now. Try again shortly.',
    );
  }
  if (status !== undefined && status >= 500) {
    return new ChatgptTurnError(
      'upstream',
      'ChatGPT is temporarily unavailable. Try again shortly.',
    );
  }
  if (status === 403 || code?.startsWith('chatpass_v2_') || code?.includes('route_not_supported')) {
    return new ChatgptTurnError(
      'upstream',
      'ChatGPT did not allow this request for this connection (a policy, permission or region restriction).',
    );
  }
  const label = code
    ? ` (${redact(code, secrets).slice(0, 64)})`
    : status
      ? ` (HTTP ${status})`
      : '';
  return new ChatgptTurnError('upstream', `ChatGPT could not answer this turn${label}.`);
}
