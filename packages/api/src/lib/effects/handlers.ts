/**
 * What each effect kind does when the worker runs it.
 *
 * Every handler is idempotent against its own effect: delivery is at least once, so the same row can
 * run twice (a lease lapsed during a slow call, a worker died after the effect and before the ack).
 */

import { and, eq, sql } from 'drizzle-orm';
import { getDb } from '../../db/index.js';
import { notifications } from '../../db/schema/notifications.js';
import { finalizeCredits, restoreCreditReservation } from '../credits-manager.js';
import { retireTerminalCreditReconciliation } from '../credit-reconciliation.js';
import { sendNotification } from '../notification-service.js';
import {
  PermanentEffectError,
  type CreditSettleEffect,
  type EffectKind,
  type EffectPayloads,
  type NotificationSendEffect,
  type SupportEmailSendEffect,
} from '../../domain/effect-outbox.js';
import { sendSupportReplyEmail } from '../support/reply-email.js';

export type EffectHandler<K extends EffectKind> = (
  payload: EffectPayloads[K],
  effect: { id: string; dedupeKey: string },
) => Promise<void>;

/**
 * Settle a finished turn's credit hold with the usage it recorded.
 *
 * `finalizeCredits` locks the `credit_operations` row and replays a settlement already applied (a
 * second call with the same usage returns the first result and charges nothing); a conflicting
 * replay throws. That row's own state is the idempotency key, so this handler adds none.
 */
export const settleCredits: EffectHandler<'credit.settle'> = async (
  payload: CreditSettleEffect,
) => {
  const reservation = await restoreCreditReservation(payload.userId, payload.operationId).catch(
    (error: unknown) => {
      // The operation does not exist for this user: it never will on a later attempt.
      if (error instanceof Error && error.message === 'Credit operation not found') {
        throw new PermanentEffectError(error.message);
      }
      throw error;
    },
  );
  try {
    await finalizeCredits(reservation, payload.usage, payload.modelId);
  } catch (error: unknown) {
    // The hold was already settled from Kaana's own receipts (credit reconciliation), which are
    // authoritative over the usage this effect recorded. There is nothing left to charge.
    if (!(error instanceof Error) || error.message !== 'Conflicting credit settlement replay') {
      throw error;
    }
  }
  await retireTerminalCreditReconciliation(payload.operationId);
};

/**
 * Notify the person that their answer is ready.
 *
 * `sendNotification` persists a row and then delivers it, so a re-run after a crash between the two
 * would notify twice. The effect id rides in the row's `data`; a row already carrying it means an
 * earlier attempt got as far as creating the notification, and this one stands down.
 */
export const sendNotificationEffect: EffectHandler<'notification.send'> = async (
  payload: NotificationSendEffect,
  effect,
) => {
  const [existing] = await getDb()
    .select({ id: notifications.id })
    .from(notifications)
    .where(
      and(
        eq(notifications.oxyUserId, payload.userId),
        sql`${notifications.data}->>'effectId' = ${effect.id}`,
      ),
    )
    .limit(1);
  if (existing) return;
  await sendNotification({
    userId: payload.userId,
    type: payload.type,
    title: payload.title,
    body: payload.body,
    conversationId: payload.conversationId,
    data: { effectId: effect.id },
  });
};

/** Mail a staff reply to the customer (`lib/support/reply-email.ts`); a refusal no retry can fix is permanent. */
export const sendSupportEmailEffect: EffectHandler<'support.email.send'> = async (
  payload: SupportEmailSendEffect,
) => {
  await sendSupportReplyEmail(getDb(), payload);
};

type Handlers = { [K in EffectKind]: EffectHandler<K> };

export const EFFECT_HANDLERS: Handlers = {
  'credit.settle': settleCredits,
  'notification.send': sendNotificationEffect,
  'support.email.send': sendSupportEmailEffect,
};
