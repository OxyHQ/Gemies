/** Writing the audit trail of phone calls (`call_audit_events`). */

import {
  insertCallAuditEvent,
  type NewCallAuditEvent,
} from '../../db/calls/callAuditRepository.js';
import type { CallRow } from '../../db/calls/callRepository.js';
import { getDb } from '../../db/index.js';
import type { CallAuditActor, CallAuditEvent } from '../../domain/call.js';

export function audit(event: NewCallAuditEvent): Promise<void> {
  return insertCallAuditEvent(getDb(), event);
}

/** An event of one call, with who it is for, the numbers and the purpose. */
export function auditCall(
  call: CallRow,
  actor: CallAuditActor,
  event: CallAuditEvent,
  extra: Partial<
    Pick<NewCallAuditEvent, 'durationSeconds' | 'priceUsd' | 'credits' | 'detail'>
  > = {},
): Promise<void> {
  return audit({
    oxyUserId: call.oxyUserId,
    callId: call.id,
    agentId: call.agentId,
    toNumber: call.toNumber,
    fromNumber: call.fromNumber,
    purpose: call.purpose,
    actor,
    event,
    ...extra,
  });
}
