/**
 * What a finished turn writes to the outbox, when `EFFECT_OUTBOX_ENABLED` is on (ADR 0049).
 *
 * The turn's answer is already stored and the person already has it. What is left (charging the
 * credit hold, telling a disconnected client) must happen exactly once and must survive the
 * instance that finished the turn restarting, so it is written as rows and run by the worker.
 */

import { sql } from 'drizzle-orm';
import { getDb } from '../../db/index.js';
import {
  creditOperationAttempts,
  creditReconciliations,
} from '../../db/schema/credit-operations.js';
import { enqueueEffect } from '../../db/coordination/effectOutboxRepository.js';
import { calculateCredits, type CreditReservation, type CreditUsage } from '../credits-manager.js';
import { wakeEffectWorker } from './worker.js';

export function creditSettleKey(operationId: string): string {
  return `credit.settle:${operationId}`;
}

export function disconnectNotificationKey(turnKey: string): string {
  return `notification.send:chat_response_ready:${turnKey}`;
}

/**
 * Queue the settlement of a tracked credit hold, in its own transaction.
 *
 * @returns the credits the turn costs, priced from the hold's own captured price book: the figure
 * the worker will settle, known now so the response and the usage window can carry it. The balance
 * after settlement is not known yet; the person's surfaces get it from the credits-changed event.
 */
export async function queueCreditSettlement(
  reservation: CreditReservation,
  usage: CreditUsage,
  modelId: string,
): Promise<number> {
  const operationId = reservation.operationId;
  if (operationId === undefined) throw new Error('Only a tracked credit hold can be queued');
  const credits = await calculateCredits(usage, modelId, reservation.priceBook);
  await getDb().transaction(async (tx) => {
    await enqueueEffect(tx, {
      kind: 'credit.settle',
      dedupeKey: creditSettleKey(operationId),
      payload: { userId: reservation.userId, operationId, usage, modelId },
    });
    // The effect row owns this settlement now. A hold with no recorded dispatch would be refunded
    // by its crash recovery if the worker ran late, so that schedule ends here.
    await tx.execute(sql`
      update ${creditReconciliations} set next_attempt_at = null
      where ${creditReconciliations.operationId} = ${operationId}
        and not exists (
          select 1 from ${creditOperationAttempts}
          where ${creditOperationAttempts.operationId} = ${operationId}
        )
    `);
  });
  wakeEffectWorker();
  return credits;
}

/** Queue "your answer is ready" for a client that disconnected before the stream finished. */
export async function queueDisconnectNotification(input: {
  turnKey: string;
  userId: string;
  conversationId: string;
  assistantResponse: string;
}): Promise<void> {
  if (input.assistantResponse.length === 0) return;
  await getDb().transaction(async (tx) => {
    await enqueueEffect(tx, {
      kind: 'notification.send',
      dedupeKey: disconnectNotificationKey(input.turnKey),
      payload: {
        userId: input.userId,
        type: 'chat_response_ready',
        title: 'Alia has responded',
        body:
          input.assistantResponse.slice(0, 200) +
          (input.assistantResponse.length > 200 ? '...' : ''),
        conversationId: input.conversationId,
      },
    });
  });
  wakeEffectWorker();
}
