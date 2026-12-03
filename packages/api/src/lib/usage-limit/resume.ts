/**
 * Answering one turn whose usage limit reset (ADR 0051).
 *
 * The turn is a background turn of the same gemie for the same person (`runAgentTurn`): it reads
 * the stored conversation, pays like any turn, holds its actions to the approval gate, and the
 * person's own assistant works read-only, because nobody is watching. Its reply is appended to the
 * conversation, and only while the awaited message is still the last thing said there.
 */

import { getDb } from '../../db/index.js';
import { findLastMessage, listRecentTurns } from '../../db/chat/messageRepository.js';
import {
  deferUsageLimitWait,
  ownsUsageLimitWait,
  type UsageLimitWait,
} from '../../db/chat/usageLimitWaitRepository.js';
import { recordApiKeyUsage } from '../../db/telemetry/apiKeyUsageRepository.js';
import { USAGE_LIMIT_BUSY_DEFER_MS, USAGE_LIMIT_RESUME_HISTORY } from '../../domain/usage-limit.js';
import { loadUnattendedTurnAgent } from '../agent-account.js';
import { conversationIsActive, holdConversationActivity } from '../chat/activity.js';
import { usageWindowFor } from '../chat/turn-admission.js';
import { appendConversationMessages } from '../conversation-saver.js';
import { isExternalAgent } from '../external-agents/turn.js';
import { log } from '../logger.js';
import { sendNotification } from '../notification-service.js';
import {
  productCreditSnapshotOrNone,
  readConfiguredProductCreditSnapshotForService,
} from '../product-credit-access.js';
import { productCreditPlanId } from '../product-credit-contract.js';
import { readSharedOneCredits } from '../shared-one-credits.js';
import { runAgentTurn } from '../tools/agent-turn.js';

export type ResumeOutcome = 'resumed' | 'failed' | 'superseded' | 'deferred';

/** The person's plan window, read as background work reads their grants (no bearer). */
async function exhaustedWindow(oxyUserId: string): Promise<Date | null> {
  const snapshot = await productCreditSnapshotOrNone(() =>
    readConfiguredProductCreditSnapshotForService(oxyUserId),
  );
  const shared = await readSharedOneCredits(oxyUserId);
  const window = await usageWindowFor(
    oxyUserId,
    shared?.productAllowance?.planId ?? productCreditPlanId(snapshot, oxyUserId),
  );
  return window?.exhausted ? window.resetsAt : null;
}

/** Whether the message this wait answers is still the last one of its conversation. */
async function stillAwaited(wait: UsageLimitWait): Promise<boolean> {
  const last = await findLastMessage(getDb(), wait.oxyUserId, wait.conversationId);
  return last?.role === 'user' && last.clientMessageId === wait.userMessageId;
}

async function tellPerson(
  wait: UsageLimitWait,
  type: 'chat_response_ready' | 'reminder',
  title: string,
  body: string,
): Promise<void> {
  await sendNotification({
    userId: wait.oxyUserId,
    type,
    title,
    body,
    conversationId: wait.conversationId,
  }).catch((err: unknown) =>
    log.v1.warn({ err, waitId: wait.id }, 'Could not notify a resumed turn'),
  );
}

/** The answer the person was told to expect is not coming: say so, once. */
export async function tellResumeFailed(wait: UsageLimitWait): Promise<void> {
  await tellPerson(
    wait,
    'reminder',
    'Your message is still waiting',
    'The usage limit reset, but the answer could not be written. Open the chat and send it again.',
  );
}

/**
 * Run one claimed wait. `deferred` has already given the claim back; every other outcome is the
 * caller's to write.
 */
export async function resumeUsageLimitedTurn(
  wait: UsageLimitWait,
  leaseOwner: string,
): Promise<ResumeOutcome> {
  const db = getDb();
  const { oxyUserId, conversationId } = wait;
  const defer = async (until: Date): Promise<ResumeOutcome> => {
    await deferUsageLimitWait(db, wait.id, leaseOwner, until);
    return 'deferred';
  };

  if (await conversationIsActive(oxyUserId, conversationId))
    return defer(new Date(Date.now() + USAGE_LIMIT_BUSY_DEFER_MS));
  if (!(await stillAwaited(wait))) return 'superseded';
  // The window frees as spending ages out, so one reset can leave it still spent.
  const exhaustedUntil = await exhaustedWindow(oxyUserId);
  if (exhaustedUntil !== null) return defer(exhaustedUntil);

  const resolution = await loadUnattendedTurnAgent(db, { agentId: wait.agentId, oxyUserId });
  if (resolution.kind !== 'agent' || (await isExternalAgent(wait.agentId))) return 'failed';

  const turns = await listRecentTurns(db, oxyUserId, conversationId, USAGE_LIMIT_RESUME_HISTORY);
  const awaited = turns.at(-1);
  if (awaited?.role !== 'user') return 'superseded';

  const lost = new AbortController();
  const release = await holdConversationActivity(
    oxyUserId,
    conversationId,
    `usage-resume:${wait.id}`,
    () => lost.abort(new Error('Conversation admission unavailable')),
  );
  try {
    const result = await runAgentTurn({
      agent: resolution.agent,
      task: awaited.content,
      history: turns
        .slice(0, -1)
        .flatMap((turn) =>
          turn.role === 'user' || turn.role === 'assistant'
            ? [{ role: turn.role, content: turn.content } as const]
            : [],
        ),
      person: { oxyUserId, isDirectSession: false, surfaceApplicationId: null },
      payerOxyUserId: oxyUserId,
      approval: {
        conversationId,
        requestIdentity: wait.userMessageId ?? wait.id,
        ...(wait.assistantMessageId ? { assistantMessageId: wait.assistantMessageId } : {}),
      },
      signal: lost.signal,
    });
    if (result.error !== undefined || result.response.trim() === '') return 'failed';

    // A turn the person sent while this one ran supersedes it: their thread, not this answer.
    if (!(await ownsUsageLimitWait(db, wait.id, leaseOwner)) || !(await stillAwaited(wait)))
      return 'superseded';
    await appendConversationMessages({
      userId: oxyUserId,
      conversationId,
      agentId: wait.agentId,
      titleOnInsert: awaited.content.slice(0, 60),
      messages: [
        {
          id: wait.assistantMessageId ?? `resumed-${wait.id}`,
          role: 'assistant',
          content: result.response,
          ...(result.canvas ? { toolInvocations: result.canvas } : {}),
        },
      ],
    });
    // The plan window is measured on this record, as for any chat turn.
    await recordApiKeyUsage(db, {
      oxyUserId,
      authType: 'session',
      endpoint: '/v1/chat/completions',
      method: 'POST',
      statusCode: 200,
      tokensUsed: result.tokensUsed,
      creditsUsed: result.creditsCharged,
    }).catch((err: unknown) =>
      log.v1.warn({ err, waitId: wait.id }, 'Could not record a resumed turn’s usage'),
    );
    await tellPerson(
      wait,
      'chat_response_ready',
      'Alia has responded',
      result.response.slice(0, 200) + (result.response.length > 200 ? '...' : ''),
    );
    return 'resumed';
  } finally {
    await release().catch((err: unknown) =>
      log.v1.warn({ err, waitId: wait.id }, 'Conversation activity cleanup failed'),
    );
  }
}
