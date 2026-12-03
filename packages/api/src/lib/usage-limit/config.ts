/**
 * The one switch for resuming a turn by itself once its usage limit resets (ADR 0051).
 *
 * It is a code default, not an environment variable: turning it on is a reviewed change to
 * {@link USAGE_LIMIT_AUTO_RESUME_ENABLED} that ships through the normal deploy. Off, because a
 * resumed turn spends the person's credits while they are away.
 *
 * Off, a limit's reset time is still stored and told to the client; nothing else changes.
 */

export const USAGE_LIMIT_AUTO_RESUME_ENABLED = false;

/** A function, not the constant itself, so a test can stand in for the switch. */
export function usageLimitAutoResumeEnabled(): boolean {
  return USAGE_LIMIT_AUTO_RESUME_ENABLED;
}
