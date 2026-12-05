/**
 * Which trunk carries an outbound call, from data (`sip_trunks`): the enabled outbound trunks that
 * serve the destination's country and type, lowest priority first. The next one is only for a
 * trunk-level failure (see {@link failsOverOn}); a busy line is the callee's, not the trunk's.
 */

import type { SipTrunkRow } from '../../../../db/calls/sipRepository.js';
import type { ProviderCallOutcome } from '../../../../domain/call.js';
import type { Destination } from '../../phone-numbers.js';

export function routeOutbound(
  trunks: readonly SipTrunkRow[],
  destination: Destination,
): SipTrunkRow[] {
  return trunks
    .filter(
      (trunk) =>
        trunk.enabled &&
        trunk.direction !== 'inbound' &&
        (trunk.countries.length === 0 || trunk.countries.includes(destination.country)) &&
        (trunk.destinationTypes.length === 0 || trunk.destinationTypes.includes(destination.type)),
    )
    .sort((a, b) => a.priority - b.priority);
}

/** The enabled inbound trunk that receives this number, if any. */
export function inboundTrunkFor(
  trunks: readonly SipTrunkRow[],
  calledNumber: string,
): SipTrunkRow | null {
  return (
    trunks.find(
      (trunk) =>
        trunk.enabled && trunk.direction !== 'outbound' && trunk.numbers.includes(calledNumber),
    ) ?? null
  );
}

/** SIP response codes that say the callee, not the trunk, ended the attempt. */
export function outcomeOfSipStatus(code: number | undefined): ProviderCallOutcome {
  if (code === 486 || code === 600 || code === 603) return 'busy';
  if (code === 408 || code === 480 || code === 487) return 'no_answer';
  return 'failed';
}

/** A trunk that is down, refuses our credentials or is over capacity: try the next. */
export function failsOverOn(code: number | undefined): boolean {
  return code === undefined || code === 401 || code === 403 || code === 407 || code >= 500;
}
