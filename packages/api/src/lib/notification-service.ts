/**
 * Notification Service
 *
 * Delivers notifications to users via multiple channels:
 * - in_app: Socket.io real-time event
 * - push: the device's push service — Expo for the Expo app's tokens, Firebase Cloud Messaging for
 *   the Bloom app's Android tokens (`push_tokens.service`) — and Web Push for browsers
 * - telegram: the shared Gemies bot, in the person's own chat with it, when they linked their
 *   Telegram to one of their gemies (ADR 0037)
 *
 * Each notification is persisted and can be delivered to multiple channels simultaneously.
 */

import Expo, { type ExpoPushMessage, type ExpoPushReceiptId } from 'expo-server-sdk';
import { getDb } from '../db/index.js';
import {
  countUnread,
  createNotification,
  deactivatePushTokenById,
  deactivatePushTokenByToken,
  deactivateWebPushSubscriptionById,
  dismissNotification as dismissNotificationRow,
  hasActivePushToken,
  hasActiveWebPushSubscription,
  listActivePushTokens,
  listActiveWebPushSubscriptions,
  markAllNotificationsRead,
  markNotificationRead,
  setDeliveryStatus,
  touchPushTokens,
  type NotificationRow,
  type PushTokenRow,
} from '../db/notifications/notificationRepository.js';
import type {
  NotificationChannel,
  NotificationPriority,
  NotificationTypeValue,
} from '../db/schema/notifications.js';
import { getStatusCode } from './errors/index.js';
import { findPersonAccountOf } from '../db/integrations/connectedAccountRepository.js';
import { notifyAccountPerson } from './connected-accounts.js';
import { webPush, VAPID_PUBLIC_KEY, isUnrecoverableSubscriptionError } from './web-push.js';
import { fcmData, sendFcm } from './fcm-push.js';
import { notificationPath } from './notification-path.js';
import { publishAccountEvent } from './realtime/publish.js';
import { log } from './logger.js';

// ── Expo push singleton ──────────────────────────────────────────────
const expo = new Expo();

// ── Types ──────────────────────────────────────────────────────────

export interface SendNotificationOptions {
  userId: string;
  type: NotificationTypeValue;
  title: string;
  body: string;
  priority?: NotificationPriority;
  channels?: NotificationChannel[];
  data?: Record<string, any>;
  triggerId?: string;
  conversationId?: string;
  expiresAt?: Date;
}

// ── Resolve delivery channels ──────────────────────────────────────

/**
 * Determine which channels to deliver a notification to.
 * If explicit channels are provided, use those. Otherwise, default to Alia
 * in-app and Oxy push. External messaging connections are opt-in per rule.
 */
async function resolveChannels(
  userId: string,
  explicit?: NotificationChannel[],
): Promise<NotificationChannel[]> {
  if (explicit && explicit.length > 0) {
    return explicit;
  }

  // Default: always in_app
  const channels: NotificationChannel[] = ['in_app'];

  // Check push availability only. Telegram is never inferred.
  const [hasPushTokens, hasWebPushSubs] = await Promise.all([
    // Push: check if user has any active device push tokens (Expo or FCM)
    hasActivePushToken(getDb(), userId).catch(() => false),

    // Web push: check if user has any active browser push subscriptions (only if VAPID configured)
    VAPID_PUBLIC_KEY ? hasActiveWebPushSubscription(getDb(), userId).catch(() => false) : false,
  ]);

  if (hasPushTokens || hasWebPushSubs) {
    channels.push('push');
  }

  return channels;
}

// ── What every push carries ────────────────────────────────────────

/**
 * The data every push carries, on every service (Expo, FCM, Web Push): the notification's id, type
 * and conversation, its own data, and `path`, the app's screen a tap opens (`notificationPath`: a
 * gemie's chat, the conversation, or the inbox). An app reads what it knows and ignores the rest.
 */
function pushData(notification: NotificationRow): Record<string, unknown> {
  return {
    notificationId: notification.id,
    type: notification.type,
    conversationId: notification.conversationId,
    ...notification.data,
    path: notificationPath(notification),
  };
}

// ── Channel delivery implementations ───────────────────────────────

/** In the app: the realtime `notification` event, logged so a device that was away still gets it. */
async function deliverInApp(notification: NotificationRow): Promise<boolean> {
  await publishAccountEvent(notification.oxyUserId, 'notification', {
    notification: {
      id: notification.id,
      type: notification.type,
      title: notification.title,
      body: notification.body,
      priority: notification.priority,
      data: notification.data,
      createdAt: notification.createdAt,
    },
  });
  return true;
}

async function deliverTelegram(userId: string, notification: NotificationRow): Promise<boolean> {
  const account = await findPersonAccountOf(getDb(), userId, 'telegram');
  if (!account) return false;
  try {
    await notifyAccountPerson(account, userId, formatNotificationText(notification));
    return true;
  } catch {
    // `notifyAccountPerson` logged why.
    return false;
  }
}

// ── Expo Push Notifications ─────────────────────────────────────────

/**
 * Deliver a push notification to all of a user's registered device tokens, each through the
 * service it is a token of (`push_tokens.service`): Expo or Firebase Cloud Messaging.
 */
async function deliverPush(userId: string, notification: NotificationRow): Promise<boolean> {
  const tokens = await listActivePushTokens(getDb(), userId);

  if (tokens.length === 0) return false;

  const [expoOk, fcmOk] = await Promise.all([
    deliverExpoPush(
      userId,
      notification,
      tokens.filter((t) => t.service === 'expo'),
    ),
    deliverFcmPush(
      notification,
      tokens.filter((t) => t.service === 'fcm'),
    ),
  ]);
  return expoOk || fcmOk;
}

/**
 * Deliver to the Bloom app's Android devices through FCM. The data is what the Expo message
 * carries, as strings (`pushData`): the app's tap reads `path`, `agentHandle`, `agentId` and `conversationId`
 * from it. A token FCM says is gone is deactivated.
 */
async function deliverFcmPush(
  notification: NotificationRow,
  tokens: PushTokenRow[],
): Promise<boolean> {
  if (tokens.length === 0) return false;
  const { delivered, deadTokens } = await sendFcm(
    tokens.map((t) => t.token),
    {
      title: notification.title,
      body: notification.body,
      data: fcmData(pushData(notification)),
      priority:
        notification.priority === 'urgent' || notification.priority === 'high' ? 'high' : 'normal',
    },
  );
  for (const token of deadTokens) await deactivatePushTokenByToken(getDb(), token);
  if (deadTokens.length > 0) {
    log.general.info({ count: deadTokens.length }, 'FCM tokens no longer registered, deactivated');
  }
  if (delivered) {
    const dead = new Set(deadTokens);
    await touchPushTokens(
      getDb(),
      tokens.filter((t) => !dead.has(t.token)).map((t) => t.id),
    );
  }
  return delivered;
}

/**
 * Deliver to the Expo app's devices through Expo's push service.
 * Handles chunked sending (Expo limit) and async receipt checking.
 */
async function deliverExpoPush(
  userId: string,
  notification: NotificationRow,
  tokens: PushTokenRow[],
): Promise<boolean> {
  if (tokens.length === 0) return false;

  // Build messages — one per device token
  const messages: ExpoPushMessage[] = [];
  for (const t of tokens) {
    if (!Expo.isExpoPushToken(t.token)) {
      log.general.warn({ token: t.token, userId }, 'Invalid Expo push token, deactivating');
      await deactivatePushTokenById(getDb(), t.id);
      continue;
    }

    messages.push({
      to: t.token,
      title: notification.title,
      body: notification.body,
      data: pushData(notification),
      sound: 'default',
      priority:
        notification.priority === 'urgent' || notification.priority === 'high' ? 'high' : 'normal',
      channelId: 'default',
    });
  }

  if (messages.length === 0) return false;

  // Send in chunks (Expo recommends batches of ~100)
  const chunks = expo.chunkPushNotifications(messages);
  const receiptIds: ExpoPushReceiptId[] = [];
  let anySucceeded = false;

  for (const chunk of chunks) {
    try {
      const tickets = await expo.sendPushNotificationsAsync(chunk);

      for (let i = 0; i < tickets.length; i++) {
        const ticket = tickets[i];
        if (ticket.status === 'ok') {
          anySucceeded = true;
          if (ticket.id) {
            receiptIds.push(ticket.id);
          }
        } else {
          // ticket.status === 'error'
          const errorDetail = ticket as {
            status: 'error';
            message: string;
            details?: { error: string };
          };
          const failedTo = chunk[i].to;
          const failedToken = Array.isArray(failedTo) ? failedTo[0] : failedTo;
          log.general.warn(
            {
              userId,
              token: failedToken,
              error: errorDetail.message,
              errorCode: errorDetail.details?.error,
            },
            'Expo push ticket error',
          );

          // Deactivate tokens that are permanently invalid
          if (errorDetail.details?.error === 'DeviceNotRegistered') {
            // By TOKEN — an Expo receipt names no account.
            await deactivatePushTokenByToken(getDb(), failedToken);
          }
        }
      }
    } catch (error) {
      log.general.error({ err: error, userId }, 'Expo push chunk send failed');
    }
  }

  // Fire-and-forget receipt checking (delayed)
  if (receiptIds.length > 0) {
    setTimeout(() => checkPushReceipts(receiptIds).catch(() => {}), 15_000);
  }

  // Update lastUsedAt for active tokens
  if (anySucceeded) {
    const activeTokenIds = tokens.filter((t) => Expo.isExpoPushToken(t.token)).map((t) => t.id);
    await touchPushTokens(getDb(), activeTokenIds);
  }

  return anySucceeded;
}

/**
 * Check push notification receipts after a delay.
 * Expo recommends checking ~15 seconds after sending.
 * Deactivates tokens that received DeviceNotRegistered errors.
 */
async function checkPushReceipts(receiptIds: ExpoPushReceiptId[]): Promise<void> {
  const chunks = expo.chunkPushNotificationReceiptIds(receiptIds);

  for (const chunk of chunks) {
    try {
      const receipts = await expo.getPushNotificationReceiptsAsync(chunk);

      for (const [receiptId, receipt] of Object.entries(receipts)) {
        if (receipt.status === 'error') {
          const { message, details } = receipt;
          log.general.warn(
            { receiptId, message, error: details?.error },
            'Expo push receipt error',
          );

          // Deactivate invalid device tokens
          if (details?.error === 'DeviceNotRegistered') {
            // We can't directly map receiptId -> token, but Expo will stop delivering
            // to unregistered devices. The token gets deactivated on the next send attempt.
            log.general.info(
              { receiptId },
              'Device not registered — token will be deactivated on next send',
            );
          }
        }
      }
    } catch (error) {
      log.general.error({ err: error }, 'Failed to check Expo push receipts');
    }
  }
}

// ── Web Push Notifications ───────────────────────────────────────────

/**
 * Deliver a push notification to all of a user's registered web push subscriptions.
 * Handles 410 Gone (expired subscription) by deactivating.
 */
async function deliverWebPush(userId: string, notification: NotificationRow): Promise<boolean> {
  if (!VAPID_PUBLIC_KEY) return false;

  const subscriptions = await listActiveWebPushSubscriptions(getDb(), userId);

  if (subscriptions.length === 0) return false;

  // Flat: every key but `title` and `body` is the notification's data, `path` the screen a tap
  // opens (the Bloom app's service worker; the Expo app's `public/sw.js`).
  const payload = JSON.stringify({
    title: notification.title,
    body: notification.body,
    ...pushData(notification),
  });

  const results = await Promise.allSettled(
    subscriptions.map(async (sub) => {
      try {
        await webPush.sendNotification(
          // The nested `keys` sub-document is two flat columns now.
          { endpoint: sub.endpoint, keys: { p256dh: sub.keysP256dh, auth: sub.keysAuth } },
          payload,
        );
      } catch (error: unknown) {
        if (isUnrecoverableSubscriptionError(error)) {
          // Expired, or created under a VAPID key we no longer sign with: deactivate
          await deactivateWebPushSubscriptionById(getDb(), sub.id);
          log.general.info(
            { userId, endpoint: sub.endpoint, statusCode: getStatusCode(error) },
            'Web push subscription unusable, deactivated',
          );
        } else {
          log.general.warn(
            { err: error, userId, endpoint: sub.endpoint },
            'Web push delivery failed',
          );
        }
        throw error; // Re-throw so Promise.allSettled marks as rejected
      }
    }),
  );

  return results.some((r) => r.status === 'fulfilled');
}

function formatNotificationText(notification: NotificationRow): string {
  const priorityEmoji =
    notification.priority === 'urgent'
      ? '\u26a0\ufe0f '
      : notification.priority === 'high'
        ? '\u2757 '
        : '';

  return `${priorityEmoji}${notification.title}\n\n${notification.body}`;
}

// ── Main send function ─────────────────────────────────────────────

/**
 * Create and deliver a notification to a user across their preferred channels.
 */
export async function sendNotification(options: SendNotificationOptions): Promise<NotificationRow> {
  const {
    userId,
    type,
    title,
    body,
    priority = 'normal',
    data,
    triggerId,
    conversationId,
    expiresAt,
  } = options;

  const channels = await resolveChannels(userId, options.channels);

  // Persist the notification
  const notification = await createNotification(getDb(), {
    oxyUserId: userId,
    type,
    title,
    body: body.slice(0, 4000), // Cap body length
    data,
    channels,
    deliveryStatus: Object.fromEntries(channels.map((ch) => [ch, 'pending'])),
    priority,
    triggerId,
    conversationId,
    expiresAt,
  });

  // `delivery_status` is a `jsonb` column written whole, so the per-channel
  // results accumulate here and are persisted in ONE update below. The source
  // mutated the sub-document in place and relied on `markModified` — forgetting
  // that call persisted nothing, silently.
  const deliveryStatus: Record<string, string> = { ...notification.deliveryStatus };

  // Deliver to each channel in parallel
  const deliveries = channels.map(async (channel) => {
    try {
      let success = false;

      switch (channel) {
        case 'in_app':
          success = await deliverInApp(notification);
          break;
        case 'telegram':
          success = await deliverTelegram(userId, notification);
          break;
        case 'push': {
          // Deliver to the devices (Expo, FCM) and web push in parallel
          const [expoPushOk, webPushOk] = await Promise.all([
            deliverPush(userId, notification),
            deliverWebPush(userId, notification),
          ]);
          success = expoPushOk || webPushOk;
          break;
        }
      }

      deliveryStatus[channel] = success ? 'sent' : 'failed';
    } catch (error: unknown) {
      log.general.error({ err: error, channel, userId }, 'Notification delivery failed');
      deliveryStatus[channel] = 'failed';
    }
  });

  await Promise.allSettled(deliveries);

  // Persist delivery status
  await setDeliveryStatus(getDb(), notification.id, deliveryStatus);

  log.general.info(
    // The title is written from the conversation it is about.
    { type, userId, channels },
    'Notification sent',
  );

  return { ...notification, deliveryStatus };
}

// ── Query helpers ──────────────────────────────────────────────────

export async function getUnreadCount(userId: string): Promise<number> {
  return countUnread(getDb(), userId);
}

export async function markAsRead(notificationId: string, userId: string): Promise<boolean> {
  return markNotificationRead(getDb(), notificationId, userId);
}

export async function markAllAsRead(userId: string): Promise<number> {
  return markAllNotificationsRead(getDb(), userId);
}

export async function dismissNotification(
  notificationId: string,
  userId: string,
): Promise<boolean> {
  return dismissNotificationRow(getDb(), notificationId, userId);
}
