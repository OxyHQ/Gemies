/**
 * The bounds of slow-consumer protection on chat streams (ADR 0050).
 *
 * Code defaults, not environment variables: changing one is a reviewed change that ships through
 * the normal deploy, and it is the same in every environment.
 */

import { TURN_REPLAY_MAX_BYTES, TURN_REPLAY_MAX_EVENTS } from '../../../domain/chat-turn-replay.js';

/** The one switch: off, a stream is written as it is produced, however slowly it is read. */
export const STREAM_PROTECTION_ENABLED = true;

/** A function, not the constant itself, so a test can stand in for the switch. */
export function streamProtectionEnabled(): boolean {
  return STREAM_PROTECTION_ENABLED;
}

/** Deltas arriving closer together than this are written as one frame. 20 updates a second still reads as typing. */
export const STREAM_COALESCE_WINDOW_MS = 50;

/**
 * What one connection may have waiting behind a socket that stopped accepting. Both are a multiple
 * of the replay buffer's bounds, so a resume's whole catch-up, written in one go, fits.
 */
export const SUBSCRIBER_MAX_PENDING_FRAMES = TURN_REPLAY_MAX_EVENTS * 2;
export const SUBSCRIBER_MAX_PENDING_BYTES = TURN_REPLAY_MAX_BYTES * 4;

/** How long a socket may accept nothing before its connection is cut. */
export const SUBSCRIBER_STALL_TIMEOUT_MS = 30_000;
