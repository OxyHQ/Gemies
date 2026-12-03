import { getDb } from '../../db/index.js';
import { findSystemBot, upsertBotUser } from '../../db/integrations/botRepository.js';
import { enqueuePacedChannelInbound } from '../../db/integrations/channelInboundRepository.js';
import { bindingCommand, channelMessageAllowed, findDiscordChannelBinding } from './bindings.js';
import { log } from '../logger.js';
import { channelAdmissionLimited } from '../observability/metrics.js';
import type { ChannelId, ChannelInboundMessage } from './types.js';

/** Both provider webhooks and the authenticated Discord Gateway use the same durable queue. */
export async function enqueueSystemBotMessage(
  channelType: ChannelId,
  message: ChannelInboundMessage,
) {
  if (!message.messageId) return null;
  const db = getDb();
  const bot = await findSystemBot(db, channelType, { activeOnly: true });
  if (!bot) return null;
  // The Gateway supplies the mention decision and strips the mention. For a provider webhook,
  // identify an explicit mention from both the provider's metadata and the text.
  if (
    channelType === 'discord' &&
    message.mentionsBot === undefined &&
    /^\d+$/.test(bot.botId) &&
    message.mentionedUserIds?.includes(bot.botId)
  ) {
    const mention = new RegExp(`<@!?${bot.botId}>`, 'g');
    const stripped = message.text.replace(mention, '');
    message = { ...message, text: stripped.trim(), mentionsBot: stripped !== message.text };
  }
  if (!channelMessageAllowed(channelType, message, false)) {
    const binding = await findDiscordChannelBinding(db, message.chatId);
    if (!binding) return null;
  }
  const botUser = await upsertBotUser(db, {
    botId: bot.id,
    platform: channelType,
    platformUserId: message.platformUserId,
    chatId: message.chatId,
    username: message.username,
    displayName: message.displayName,
  });
  const queued = await enqueuePacedChannelInbound(db, {
    dedupeKey: JSON.stringify([bot.id, channelType, message.chatId, message.messageId]),
    kind: 'system',
    channelType,
    botId: bot.id,
    botUserId: botUser.id,
    message: bindingCommand(message),
  });
  if (queued?.deferredMs) {
    log.webhook.warn(
      { channelType, inboundId: queued.id, deferredMs: queued.deferredMs },
      'Channel inbound deferred by sender rate limit',
    );
    channelAdmissionLimited('deferred', channelType);
  }
  return queued?.id ?? null;
}
