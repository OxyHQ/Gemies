import { createHash } from 'node:crypto';
import type { ApiDatabase } from '../../db/index.js';
import { findChannelBinding } from '../../db/integrations/channelBindingRepository.js';
import type { ChannelId, ChannelInboundMessage } from './types.js';

export const CHANNEL_LINK_CODE = /^[A-Za-z0-9_-]{24}$/;

export function channelLinkCodeHash(code: string) {
  return createHash('sha256').update(code).digest('hex');
}

export function bindingCommand(message: ChannelInboundMessage): ChannelInboundMessage {
  const match = /^[!/]link(?:\s+([\s\S]*))?$/i.exec(message.text.trim());
  if (!match) return message;
  const code = match[1];
  return {
    ...message,
    text: '',
    bindingCodeHash: code && CHANNEL_LINK_CODE.test(code) ? channelLinkCodeHash(code) : '',
  };
}

export async function resolveChannelBinding(
  db: ApiDatabase,
  platform: ChannelId,
  message: ChannelInboundMessage,
) {
  if (message.isDirect) {
    return findChannelBinding(db, { platform, scope: 'dm', targetId: message.platformUserId });
  }
  if (platform !== 'discord') return null;
  const channel = await findChannelBinding(db, {
    platform,
    scope: 'channel',
    targetId: message.chatId,
  });
  if (channel || !message.serverId || !message.mentionsBot) return channel;
  return findChannelBinding(db, { platform, scope: 'server', targetId: message.serverId });
}

export function channelMessageAllowed(
  platform: ChannelId,
  message: ChannelInboundMessage,
  channelBound: boolean,
) {
  return (
    platform !== 'discord' ||
    message.isDirect === true ||
    message.mentionsBot === true ||
    channelBound
  );
}
