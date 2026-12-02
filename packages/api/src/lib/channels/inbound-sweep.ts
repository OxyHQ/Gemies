import { getDb } from '../../db/index.js';
import { findBotById, findBotUserById } from '../../db/integrations/botRepository.js';
import {
  CHANNEL_INBOUND_LEASE_MS,
  claimChannelInbound,
  claimStalledChannelInbound,
  purgeChannelInbound,
  renewChannelInbound,
  settleChannelInbound,
  type ChannelInboundWork,
} from '../../db/integrations/channelInboundRepository.js';
import { log } from '../logger.js';
import { processChannelMessage } from './inbound-handlers.js';
import { sendChannelMessage } from './outbound.js';
import type { ChannelId } from './types.js';

const HEARTBEAT_MS = 20_000;
const RUN_MS = CHANNEL_INBOUND_LEASE_MS - 60_000;
const INBOUND_MAX_AGE_MS = 60 * 60_000;
const INBOUND_MAX_ATTEMPTS = 2;
const SWEEP_BATCH = 5;
const SETTLED_KEPT_MS = 8 * 24 * 60 * 60_000;

async function run(work: ChannelInboundWork): Promise<void> {
  const db = getDb();
  const channelType = work.channelType as ChannelId;
  const controller = new AbortController();
  const { signal } = controller;
  const deadline = Date.now() + RUN_MS;
  const timeout = setTimeout(() => controller.abort(new Error('Inbound turn timed out')), RUN_MS);
  let replyReserved = false;
  let heartbeating = true;
  const stopHeartbeat = () => {
    heartbeating = false;
    clearTimeout(heartbeat);
  };
  async function renew() {
    try {
      const renewed = await renewChannelInbound(db, work);
      if (!heartbeating) return;
      if (!renewed) {
        controller.abort(new Error('Inbound lease lost'));
        return;
      }
      heartbeat = setTimeout(() => void renew(), HEARTBEAT_MS);
    } catch (error: unknown) {
      if (heartbeating) controller.abort(error);
    }
  }
  let heartbeat = setTimeout(() => void renew(), HEARTBEAT_MS);
  const checkRunning = () => {
    if (Date.now() >= deadline) controller.abort(new Error('Inbound turn timed out'));
    signal.throwIfAborted();
  };
  const sendReply = async (text: string): Promise<boolean> => {
    checkRunning();
    // Settlement is the irreversible send reservation. A concurrent heartbeat must not
    // interpret that terminal transition as a lease loss while the send is in progress.
    stopHeartbeat();
    if (!(await settleChannelInbound(db, work, 'done'))) {
      controller.abort(new Error('Inbound lease lost before reply'));
      signal.throwIfAborted();
    }
    replyReserved = true;
    checkRunning();
    const results = await sendChannelMessage(channelType, work.message.chatId, text, {
      replyToId: work.message.replyToId,
      threadId: work.message.threadId,
      signal,
    });
    const delivered = results.length > 0 && results.every((result) => result.ok);
    if (!delivered) log.webhook.warn({ channelType, inboundId: work.id }, 'Channel reply failed');
    return delivered;
  };

  const stopped = new Promise<never>((_, reject) => {
    signal.addEventListener('abort', () => reject(signal.reason), { once: true });
  });
  const process = async () => {
    const [bot, botUser] = await Promise.all([
      findBotById(db, work.botId),
      findBotUserById(db, work.botUserId),
    ]);
    checkRunning();
    if (!bot || bot.status !== 'active' || bot.userId !== null || botUser?.botId !== bot.id) {
      throw new Error('Inbound message has no active system bot or bot user');
    }
    try {
      await processChannelMessage({ channelType, botUser, work, signal, sendReply });
    } catch (error: unknown) {
      if (replyReserved || signal.aborted) throw error;
      log.webhook.error({ err: error, channelType, inboundId: work.id }, 'Channel turn failed');
      await sendReply('Sorry, an error occurred. Please try again.');
    }
  };
  try {
    await Promise.race([process(), stopped]);
    if (!replyReserved) await settleChannelInbound(db, work, 'done');
  } catch (error: unknown) {
    log.webhook.error({ err: error, channelType, inboundId: work.id }, 'Inbound processing error');
    if (!replyReserved) await settleChannelInbound(db, work, 'failed');
  } finally {
    clearTimeout(timeout);
    stopHeartbeat();
  }
}

/** The fast path for a message this instance just accepted. */
export async function processAcceptedChannelInbound(id: string): Promise<void> {
  const work = await claimChannelInbound(getDb(), id);
  if (work) await run(work);
}

/** Recover messages left unfinished after acknowledgement. Start every claimed lease immediately. */
export async function reapStalledChannelInbound(): Promise<number> {
  const db = getDb();
  const stalled = await claimStalledChannelInbound(db, {
    maxAgeMs: INBOUND_MAX_AGE_MS,
    maxAttempts: INBOUND_MAX_ATTEMPTS,
    limit: SWEEP_BATCH,
  });
  await Promise.all(stalled.map(run));
  await purgeChannelInbound(db, { settledMs: SETTLED_KEPT_MS, abandonedMs: INBOUND_MAX_AGE_MS });
  return stalled.length;
}
