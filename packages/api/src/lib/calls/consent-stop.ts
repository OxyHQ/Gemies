import type { CallRow } from '../../db/calls/callRepository.js';
import { log } from '../logger.js';
import { auditCall } from './audit.js';
import { revokeOnStopRequest } from './consent.js';

/**
 * The other end of a call said stop: every consent that number gave the owner's gemies is revoked at
 * once, and the call winds down (the goodbye is said, then the line is hung up). It runs for an
 * outbound call and an inbound one alike. A failure to write it is logged and never ignored quietly:
 * the line is hung up whether or not it was.
 */
export async function honourStopRequest(
  call: Pick<CallRow, 'id' | 'agentId' | 'direction' | 'toNumber' | 'fromNumber' | 'oxyUserId'> &
    Partial<CallRow>,
  endCall: (() => void) | null,
): Promise<void> {
  const number = call.direction === 'inbound' ? call.fromNumber : call.toNumber;
  try {
    if (number) {
      const revoked = await revokeOnStopRequest({
        destinationNumber: number,
        agentId: call.agentId,
        callId: call.id,
      });
      await auditCall(call as CallRow, 'person', 'call.refused', {
        detail: `stop_request:${revoked}`,
      });
    }
  } catch (err) {
    log.general.error({ err, callId: call.id }, 'A stop request could not be recorded');
  }
  endCall?.();
}
