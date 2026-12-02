import express from 'express';
import { verifySecret } from '@oxy.so/core/server';
import { getDb } from '../db/index.js';
import { recordWhatsAppReplyStatus } from '../db/integrations/channelReplyRepository.js';
import { whatsappReplyStatuses } from '../lib/channels/plugins/whatsapp.js';
import { getChannel } from '../lib/channels/registry.js';
import { integrationsServiceFetch } from '../lib/integrations-client.js';
import type { ChannelId } from '../lib/channels/types.js';
import { log } from '../lib/logger.js';
import { processAcceptedChannelInbound } from '../lib/channels/inbound-sweep.js';
import { enqueueSystemBotMessage } from '../lib/channels/accept-inbound.js';

const router = express.Router();

/**
 * POST /webhooks/telegram/:botId — where Telegram delivers every update of our bots: the shared
 * Gemies bot and each gemie's own (ADR 0037).
 *
 * The integrations process speaks Telegram and is private (oxy-infra `app-alia-integrations.tf`),
 * so this public API is its ingress: the delivery is relayed there as it came, body and Telegram's
 * secret header, as the API workload. That process checks the secret (derived per bot, never
 * stored), stores the update and answers; its answer is Telegram's, so a failure to store makes
 * Telegram deliver it again.
 */
router.post('/telegram/:botId', async (req: express.Request<{ botId: string }>, res) => {
  const { botId } = req.params;
  const secret = req.headers['x-telegram-bot-api-secret-token'];
  if (!/^\d{5,20}$/.test(botId) || typeof secret !== 'string' || secret.length === 0) {
    return res.sendStatus(401);
  }
  try {
    const relayed = await integrationsServiceFetch(`/telegram/updates/${botId}`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'X-Telegram-Bot-Api-Secret-Token': secret },
      body: JSON.stringify(req.body),
      signal: AbortSignal.timeout(15_000),
    });
    res.sendStatus(relayed.status === 401 || relayed.ok ? relayed.status : 503);
  } catch (error: unknown) {
    log.webhook.error({ err: error, botId }, 'Could not relay a Telegram update');
    res.sendStatus(503);
  }
});

// WhatsApp GET verification (hub.challenge)
router.get('/whatsapp', (req, res) => {
  const mode = req.query['hub.mode'] as string;
  const token = req.query['hub.verify_token'] as string;
  const challenge = req.query['hub.challenge'] as string;

  const verifyToken = process.env.WHATSAPP_VERIFY_TOKEN;

  if (mode === 'subscribe' && verifyToken && verifySecret(token, verifyToken)) {
    log.webhook.info('WhatsApp verification successful');
    res.status(200).send(challenge);
  } else {
    log.webhook.warn('WhatsApp verification failed');
    res.sendStatus(403);
  }
});

// Unified webhook handler for all channels
router.post('/:type', async (req, res) => {
  const channelType = req.params.type as ChannelId;

  const channel = getChannel(channelType);
  if (!channel) {
    log.webhook.warn({ channelType }, 'Unknown channel type');
    return res.sendStatus(404);
  }

  if (!channel.webhook) {
    log.webhook.warn({ channelType }, 'Channel has no webhook adapter');
    return res.sendStatus(404);
  }

  // Slack URL verification challenge
  if (channelType === 'slack' && req.body?.type === 'url_verification') {
    return res.json({ challenge: req.body.challenge });
  }

  // Verify webhook signature
  if (!channel.webhook.verifySignature(req)) {
    log.webhook.warn({ channelType }, 'Signature verification failed');
    return res.sendStatus(401);
  }

  // Discord interaction ping
  if (channelType === 'discord' && req.body?.type === 1) {
    return res.json({ type: 1 });
  }

  if (channelType === 'whatsapp') {
    try {
      for (const status of whatsappReplyStatuses(req.body)) {
        await recordWhatsAppReplyStatus(getDb(), status);
      }
    } catch (err: unknown) {
      log.webhook.error({ err }, 'Could not record WhatsApp reply status');
      return res.sendStatus(503);
    }
  }

  try {
    const messages = channel.webhook.parseMessages(req.body);
    for (const message of messages) {
      // The message text and sender name stay out of request logs.
      log.webhook.info(
        {
          channelType,
          from: message.platformUserId,
          chatId: message.chatId,
          textLength: message.text.length,
        },
        'Inbound message',
      );
      const inboundId = await enqueueSystemBotMessage(channelType, message);
      if (inboundId) {
        void processAcceptedChannelInbound(inboundId).catch((err: unknown) => {
          log.webhook.error({ err, channelType }, 'Async processing error');
        });
      }
    }
    res.sendStatus(200);
  } catch (error: unknown) {
    // Let the provider redeliver the batch. The queue deduplicates entries already committed.
    log.webhook.error({ err: error, channelType }, 'Error processing webhook message');
    res.sendStatus(500);
  }
});

export default router;
