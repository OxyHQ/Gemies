/**
 * The integrations workload enqueues messages from the shared Discord bot and manages the turns
 * and identities of gemies' own Telegram bots (ADR 0037).
 */

import type { Request, Response } from 'express';
import { Router } from 'express';
import { ipKeyGenerator, rateLimit } from 'express-rate-limit';
import { createHash } from 'node:crypto';
import { z } from 'zod';
import { channelMessageIsEmpty, type GemieTelegramBotAnswer } from '@gemies/server/internal';
import { channelMessageSchema } from '../lib/channel-messages.js';
import { getDb } from '../db/index.js';
import {
  findActiveGemieBotByTelegramId,
  listActiveGemieBotsWithTokens,
} from '../db/integrations/gemieBotRepository.js';
import { answerGemieTelegramMessage, TURN_FAILED_REPLY } from '../lib/gemie-telegram-bot.js';
import { log } from '../lib/logger.js';
import { authenticateIntegrations } from '../middleware/channel-auth.js';
import { findBotUser, findSystemBot } from '../db/integrations/botRepository.js';
import { redeemChannelBindingCode } from '../db/integrations/channelBindingRepository.js';
import { enqueueSystemBotMessage } from '../lib/channels/accept-inbound.js';
import { CHANNEL_LINK_CODE, channelLinkCodeHash } from '../lib/channels/bindings.js';
import { recordDiscordReplyReceipt } from '../db/integrations/channelReplyRepository.js';
import { channelAdmissionLimited } from '../lib/observability/metrics.js';
import { processAcceptedChannelInbound } from '../lib/channels/inbound-sweep.js';

const router = Router();
const snowflake = z.string().regex(/^\d{17,20}$/);
const discordMessage = z
  .object({
    messageId: snowflake,
    chatId: snowflake,
    platformUserId: snowflake,
    displayName: z.string().max(128).optional(),
    serverId: snowflake.optional(),
    isDirect: z.boolean(),
    mentionsBot: z.boolean(),
    text: z.string().trim().min(1).max(4000),
  })
  .strict();

const discordReceipt = z
  .object({
    nonce: z.string().regex(/^[\w-]{22}$/),
    chatId: snowflake,
    messageId: snowflake,
  })
  .strict();
const discordAdmission = z.union([discordMessage, discordReceipt]);

function rateLimitIdentity(req: Request) {
  const credential = req.headers.authorization;
  const sender = snowflake.safeParse(req.body?.platformUserId ?? req.body?.chatId);
  if (!credential?.startsWith('Bearer ') || !sender.success) return ipKeyGenerator(req.ip ?? '');
  return createHash('sha256').update(credential).update(':').update(sender.data).digest('hex');
}

function rejectRateLimited(res: Response, route: string) {
  log.webhook.warn({ channelType: 'discord', route }, 'Discord request rejected by rate limit');
  channelAdmissionLimited('rejected', 'discord');
  res.sendStatus(429);
}

// Unverified traffic has a coarse request budget. A valid envelope can reach workload
// authorization even at that limit. The durable queue paces the verified sender.
const discordMessageRateLimit = rateLimit({
  windowMs: 60_000,
  limit: 600,
  standardHeaders: 'draft-7',
  legacyHeaders: false,
  keyGenerator: rateLimitIdentity,
  handler: (req, res, next) => {
    if (
      req.headers.authorization?.startsWith('Bearer ') &&
      discordAdmission.safeParse(req.body).success
    ) {
      next();
    } else {
      rejectRateLimited(res, 'messages');
    }
  },
});
const discordBindingRateLimit = rateLimit({
  windowMs: 60_000,
  limit: 60,
  standardHeaders: 'draft-7',
  legacyHeaders: false,
  keyGenerator: rateLimitIdentity,
  handler: (_req, res) => rejectRateLimited(res, 'bindings'),
});

router.post(
  '/discord/messages',
  discordMessageRateLimit,
  authenticateIntegrations,
  async (req, res, next) => {
    const parsed = discordAdmission.safeParse(req.body);
    if (!parsed.success) return res.status(400).json({ error: 'Invalid message' });
    try {
      const message = parsed.data;
      if ('nonce' in message) {
        await recordDiscordReplyReceipt(getDb(), message);
        return res.sendStatus(202);
      }
      const id = await enqueueSystemBotMessage('discord', {
        ...message,
        replyToId: message.messageId,
      });
      res.sendStatus(202);
      if (id) {
        void processAcceptedChannelInbound(id).catch((err: unknown) =>
          log.webhook.error({ err, inboundId: id }, 'Discord inbound processing failed'),
        );
      }
    } catch (error: unknown) {
      next(error);
    }
  },
);

const discordBinding = z
  .object({
    code: z.string().regex(CHANNEL_LINK_CODE),
    platformUserId: snowflake,
    scope: z.enum(['channel', 'server', 'dm']),
    targetId: snowflake,
  })
  .strict();

// The integrations workload verifies the interaction and its channel/server permission.
// The API independently checks the sender's live Oxy link and the code's owner.
router.post(
  '/discord/bindings',
  discordBindingRateLimit,
  authenticateIntegrations,
  async (req, res, next) => {
    const parsed = discordBinding.safeParse(req.body);
    if (!parsed.success) return res.json({ result: 'invalid' });
    const { code, platformUserId, scope, targetId } = parsed.data;
    if (scope === 'dm' && targetId !== platformUserId) return res.json({ result: 'invalid' });
    try {
      const db = getDb();
      const bot = await findSystemBot(db, 'discord', { activeOnly: true });
      const sender = bot && (await findBotUser(db, bot.id, platformUserId));
      if (!sender?.isLinked || !sender.oxyUserId) return res.json({ result: 'unlinked' });
      const result = await redeemChannelBindingCode(db, {
        platform: 'discord',
        scope,
        targetId,
        codeHash: channelLinkCodeHash(code),
        ownerOxyUserId: sender.oxyUserId,
        defaultBotUserId: sender.id,
      });
      res.json({ result });
    } catch (error: unknown) {
      next(error);
    }
  },
);

/** How often a long turn's response sends a byte, well inside the load balancer's idle timeout. */
const KEEP_ALIVE_MS = 15_000;

// GET /channel-bots/telegram — every active gemie bot, with the token to speak as it.
router.get('/telegram', authenticateIntegrations, async (_req: Request, res: Response) => {
  try {
    res.json({ bots: await listActiveGemieBotsWithTokens(getDb()) });
  } catch (err: unknown) {
    log.channels.error({ err }, 'Listing gemie bots failed');
    res.status(500).json({ error: 'Internal server error' });
  }
});

const messageSchema = z
  .object({
    chatId: z.string().min(1).max(40),
    chatKind: z.enum(['direct', 'group']),
    chatTitle: z.string().max(256).nullable(),
    messageId: z.string().min(1).max(40),
    from: z.object({
      id: z.string().min(1).max(40),
      username: z.string().max(64).nullable(),
      name: z.string().max(256),
      languageCode: z.string().max(35).nullish(),
    }),
    message: channelMessageSchema,
    mentionsBot: z.boolean(),
    edited: z.boolean().optional(),
  })
  .strict();

// POST /channel-bots/telegram/:botId/messages — the gemie's answer, `null` for none, or `personTurn`
// when the bot's person wrote: theirs to run through `/alia/chat` (`lib/gemie-telegram-bot.ts`).
router.post(
  '/telegram/:botId/messages',
  authenticateIntegrations,
  async (req: Request<{ botId: string }>, res: Response) => {
    const parsed = messageSchema.safeParse(req.body);
    if (!parsed.success) return res.status(400).json({ error: 'Invalid message' });
    const bot = await findActiveGemieBotByTelegramId(getDb(), req.params.botId).catch(() => null);
    if (!bot || channelMessageIsEmpty(parsed.data.message)) {
      return res.json({ reply: null } satisfies GemieTelegramBotAnswer);
    }
    // A turn can outlast the load balancer's 60 s idle timeout, which answered the integrations
    // process 504 while the turn went on, and its retry ran the turn again. Whitespace before a
    // JSON body is still that JSON: one space every 15 s keeps the connection open to the end.
    res.status(200).type('application/json');
    const keepAlive = setInterval(() => {
      if (!res.writableEnded) res.write(' ');
    }, KEEP_ALIVE_MS);
    let answer: GemieTelegramBotAnswer;
    try {
      answer = await answerGemieTelegramMessage(bot, parsed.data);
    } catch (err: unknown) {
      // Said in the chat rather than retried: the turn keeps this answer, so a retry says it too.
      log.channels.error({ err, botId: bot.botId }, 'A gemie bot turn failed');
      answer = { reply: TURN_FAILED_REPLY };
    } finally {
      clearInterval(keepAlive);
    }
    res.end(JSON.stringify(answer));
  },
);

export default router;
