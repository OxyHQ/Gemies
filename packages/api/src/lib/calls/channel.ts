/**
 * One provider per channel behind one call service (docs/calls-api.md). A provider knows how a call
 * on its channel starts and how a live one is stopped; everything a call IS (its row, its states,
 * what clients hear) is the service's.
 */

import type { CallRow } from '../../db/calls/callRepository.js';
import { CallRefusal, type CallChannel, type CallErrorCode } from '../../domain/call.js';
import type { HydratedAgent } from '../agent-identity.js';

export interface PlaceCallInput {
  readonly oxyUserId: string;
  /** The gemie calling, already authorised for this turn. */
  readonly agent: HydratedAgent;
  readonly purpose: string;
  /** The person's chat with the gemie the request was made in, when there is one. */
  readonly conversationId?: string;
  /** Phone channels: the number to call, E.164. */
  readonly to?: string;
  /** Phone channels: what the person being called speaks, BCP 47. */
  readonly language?: string;
}

/** Who asked for a live call to stop. */
export type HangUpBy = 'gemie' | 'person';

export interface CallChannelProvider {
  readonly channel: CallChannel;
  /** Place a call, or refuse with a {@link CallRefusal}. */
  place(input: PlaceCallInput): Promise<CallRow>;
  /** Stop a call that is not over, and answer it as it is now. */
  hangUp(call: CallRow, by: HangUpBy): Promise<CallRow>;
}

/** A channel that cannot place a call here: every attempt is refused with the reason. */
export function unavailableChannel(
  channel: CallChannel,
  code: Extract<CallErrorCode, 'not_enabled'>,
  message: string,
): CallChannelProvider {
  const refuse = (): Promise<never> => Promise.reject(new CallRefusal(code, message));
  return { channel, place: refuse, hangUp: refuse };
}
