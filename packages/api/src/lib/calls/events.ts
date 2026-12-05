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
import { CALL_EVENT_OF_STATUS, isPhoneChannel, type CallWire } from '../../domain/call.js';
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
    provider: row.provider,
    agentId: publicAgentId(row.agentId),
    agentName: row.agentName,
    conversationId: row.conversationId,
    purpose: row.purpose,
    to: row.toNumber,
    from: row.fromNumber,
    createdAt: row.createdAt.toISOString(),
    proposalExpiresAt: row.proposalExpiresAt?.toISOString() ?? null,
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
  // Numbers and the gemie's own words: nothing here needs the person's language.
  const body = [
    '📞',
    isPhoneChannel(row.channel)
      ? `${row.direction === 'inbound' ? row.fromNumber : row.toNumber} ·`
      : '',
    row.purpose ?? '',
  ]
    .filter(Boolean)
    .join(' ');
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
 * The moments somebody who is not looking should hear of: an app call ringing (pushed) or missed,
 * and a phone call waiting for their approval. A failure never fails the call.
 */
async function notify(row: CallRow): Promise<void> {
  const ring = row.channel === 'app' && row.status === 'ringing';
  const missed = row.channel === 'app' && row.status === 'missed';
  if (!ring && !missed && row.status !== 'proposed') return;
  // A ring is only a push: with nowhere to push it, the realtime frame is the ring.
  if (ring && !(await canBePushed(row.oxyUserId))) return;
  const expiresAt = ring ? row.ringExpiresAt : row.proposalExpiresAt;
  await sendNotification({
    userId: row.oxyUserId,
    type: 'gemie_call',
    title: row.agentName ?? 'Gemies',
    body: notificationBody(row),
    priority: 'high',
    ...(ring ? { channels: ['push'] } : {}),
    ...(row.conversationId ? { conversationId: row.conversationId } : {}),
    ...(!missed && expiresAt ? { expiresAt } : {}),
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
