/**
 * The one switch for reverting an external agent's turns (ADR 0052 §5).
 *
 * A revert writes and deletes files on a person's own computer, so it ships off. A code default,
 * not an environment variable: turning it on is a reviewed change to
 * {@link CHECKPOINT_REVERT_ENABLED}, the same in every environment. Checkpoints are recorded and
 * their diffs shown either way.
 */

export const CHECKPOINT_REVERT_ENABLED = false;

/** A function, not the constant itself, so a test can stand in for the switch. */
export function checkpointRevertEnabled(): boolean {
  return CHECKPOINT_REVERT_ENABLED;
}
