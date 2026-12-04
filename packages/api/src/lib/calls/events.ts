/**
 * What a call looks like to a client, and how its changes reach the person: one durable `call`
 * frame on the realtime socket per change (docs/calls-api.md), and a notification for the two
 * moments somebody who is not looking should hear of.
 */

import { getDb } from '../../db/index.js';
import type { CallRow } from '../../db/calls/callRepository.js';
import {
  hasActivePushToken,
  hasActiveWebPushSubscription,
} from '../../db/notifications/notificationRepository.js';
import { publicAgentId } from '../../domain/alia-gemie.js';
import { CALL_EVENT_OF_STATUS, type CallWire } from '../../domain/call.js';
import { log } from '../logger.js';
import { sendNotification } from '../notification-service.js';
import { publishAccountEvent } from '../realtime/publish.js';

export function callToWire(row: CallRow): CallWire {
  return {
    id: row.id,
    channel: row.channel,
    direction: row.direction,
    status: row.status,
    endReason: row.endReason,
    agentId: publicAgentId(row.agentId),
    agentName: row.agentName,
    conversationId: row.conversationId,
    purpose: row.purpose,
    to: row.toNumber,
    from: row.fromNumber,
    createdAt: row.createdAt.toISOString(),
    ringExpiresAt: row.ringExpiresAt?.toISOString() ?? null,
    answeredAt: row.answeredAt?.toISOString() ?? null,
    endedAt: row.endedAt?.toISOString() ?? null,
    durationSeconds:
      row.answeredAt && row.endedAt
        ? Math.max(0, Math.round((row.endedAt.getTime() - row.answeredAt.getTime()) / 1000))
        : null,
  };
}

/** The longest notification body: what a lock screen shows. */
const NOTIFICATION_BODY_CHARS = 200;

function notificationBody(row: CallRow): string {
  const body = `📞 ${row.purpose ?? ''}`.trim();
  return body.length > NOTIFICATION_BODY_CHARS
    ? `${body.slice(0, NOTIFICATION_BODY_CHARS - 1)}…`
    : body;
}

async function canBePushed(oxyUserId: string): Promise<boolean> {
  const db = getDb();
  const [app, web] = await Promise.all([
    hasActivePushToken(db, oxyUserId).catch(() => false),
    hasActiveWebPushSubscription(db, oxyUserId).catch(() => false),
  ]);
  return app || web;
}

/**
 * A ringing call is pushed to the person's devices; a missed one is also left in their
 * notifications. Neither fails the call.
 */
async function notify(row: CallRow): Promise<void> {
  if (row.channel !== 'app' || (row.status !== 'ringing' && row.status !== 'missed')) return;
  // A ring is only a push: with nowhere to push it, the realtime frame is the ring.
  if (row.status === 'ringing' && !(await canBePushed(row.oxyUserId))) return;
  await sendNotification({
    userId: row.oxyUserId,
    type: 'gemie_call',
    title: row.agentName ?? 'Gemies',
    body: notificationBody(row),
    priority: 'high',
    ...(row.status === 'ringing' ? { channels: ['push'] } : {}),
    ...(row.conversationId ? { conversationId: row.conversationId } : {}),
    ...(row.status === 'ringing' && row.ringExpiresAt ? { expiresAt: row.ringExpiresAt } : {}),
    data: { callId: row.id, event: CALL_EVENT_OF_STATUS[row.status] },
  });
}

/** Tell every device of the person where this call is now. Never throws. */
export async function publishCall(row: CallRow): Promise<void> {
  await publishAccountEvent(row.oxyUserId, 'call', {
    event: CALL_EVENT_OF_STATUS[row.status],
    call: callToWire(row),
  });
  await notify(row).catch((err: unknown) =>
    log.general.warn({ err, callId: row.id }, 'A call notification was not sent'),
  );
}
