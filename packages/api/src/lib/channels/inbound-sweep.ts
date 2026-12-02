import { getDb } from '../../db/index.js';
import { findBotById, findBotUserById } from '../../db/integrations/botRepository.js';
import {
  CHANNEL_INBOUND_LEASE_MS,
  claimChannelInbound,
  claimStalledChannelInbound,
  purgeChannelInbound,
  releaseChannelInbound,
  renewChannelInbound,
  settleChannelInbound,
  type ChannelInboundWork,
} from '../../db/integrations/channelInboundRepository.js';
import { log } from '../logger.js';
import { processChannelMessage } from './inbound-handlers.js';
import { chunkChannelReply } from './outbound.js';
import {
  failChannelInbound,
  reserveChannelReply,
} from '../../db/integrations/channelReplyRepository.js';
import { wakeChannelReplyDispatcher } from './reply-dispatcher.js';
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
  let senderOxyUserId: string | null = null;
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
  const reserveReply = async (
    text: string,
    ownerOxyUserId: string | null = null,
  ): Promise<boolean> => {
    checkRunning();
    const chunks = chunkChannelReply(channelType, text);
    if (!chunks.length) return false;
    stopHeartbeat();
    if (!(await reserveChannelReply(db, work, { platform: channelType, chunks, ownerOxyUserId }))) {
      controller.abort(new Error('Inbound lease lost before reply reservation'));
      signal.throwIfAborted();
    }
    replyReserved = true;
    wakeChannelReplyDispatcher();
    return true;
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
    senderOxyUserId = botUser?.isLinked ? botUser.oxyUserId : null;
    if (work.exhausted) throw new Error('Channel turn attempts exhausted');
    if (bot?.status !== 'active' || bot.userId !== null || botUser?.botId !== bot.id) {
      throw new Error('Inbound message has no active system bot or bot user');
    }
    await processChannelMessage({ channelType, botUser, work, signal, sendReply: reserveReply });
  };
  try {
    await Promise.race([process(), stopped]);
    if (!replyReserved) await settleChannelInbound(db, work, 'done');
  } catch (error: unknown) {
    log.webhook.error({ err: error, channelType, inboundId: work.id }, 'Inbound processing error');
    if (replyReserved) return;
    if (work.exhausted || work.attempts >= INBOUND_MAX_ATTEMPTS) {
      await failChannelInbound(
        db,
        work,
        channelType,
        senderOxyUserId,
        'The shared bot could not finish this turn after recovery.',
      );
      wakeChannelReplyDispatcher();
    } else {
      await releaseChannelInbound(db, work);
    }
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
  await Promise.all(
    stalled.map((work) =>
      run(work).catch((err: unknown) =>
        log.webhook.warn(
          { err, inboundId: work.id },
          'Channel recovery lost its lease or could not commit',
        ),
      ),
    ),
  );
  await purgeChannelInbound(db, { settledMs: SETTLED_KEPT_MS });
  return stalled.length;
}
