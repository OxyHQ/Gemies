import { createHash } from 'node:crypto';
import type { ApiDatabase } from '../../db/index.js';
import type { BotUserRow } from '../../db/integrations/botRepository.js';
import { loadAliaGemie } from '../alia-gemie.js';
import { resolveTurnGemie } from '../chat/turn-inputs.js';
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

export function findDiscordChannelBinding(db: ApiDatabase, chatId: string) {
  return findChannelBinding(db, { platform: 'discord', scope: 'channel', targetId: chatId });
}

/** The authenticated bot-user preference from PR #196 is the default for this sender. */
export async function resolveSharedBotGemie(
  db: ApiDatabase,
  platform: ChannelId,
  message: ChannelInboundMessage,
  botUser: BotUserRow,
) {
  const owner = botUser.isLinked ? botUser.oxyUserId : null;
  const resolveOwned = async (agentId: string, ownerOxyUserId: string) => {
    const configured = await resolveTurnGemie({
      oxyUserId: ownerOxyUserId,
      isDirectUserSession: false,
      surfaceApplicationId: null,
      channelGemieId: agentId,
    });
    if (configured.kind === 'resolution_unavailable')
      throw new Error('Shared bot gemie could not be loaded');
    return configured.kind === 'agent' &&
      configured.agent.status === 'active' &&
      configured.agent.ownerOxyAccountId === ownerOxyUserId
      ? configured.agent
      : null;
  };
  if (owner) {
    const channel =
      !message.isDirect && platform === 'discord'
        ? await findDiscordChannelBinding(db, message.chatId)
        : null;
    const direct = message.isDirect
      ? await findChannelBinding(db, { platform, scope: 'dm', targetId: message.platformUserId })
      : null;
    const server =
      !message.isDirect && platform === 'discord' && message.mentionsBot && message.serverId
        ? await findChannelBinding(db, { platform, scope: 'server', targetId: message.serverId })
        : null;
    for (const binding of [direct, channel, server]) {
      if (!binding || (message.isDirect && binding.ownerOxyUserId !== owner)) continue;
      const agent = await resolveOwned(binding.agentId, binding.ownerOxyUserId);
      if (agent) return { agent, binding, ownerOxyUserId: binding.ownerOxyUserId };
    }
    if (botUser.answeringAgentId) {
      const agent = await resolveOwned(botUser.answeringAgentId, owner);
      if (agent) return { agent, binding: null, ownerOxyUserId: owner };
    }
  }
  return { agent: await loadAliaGemie(), binding: null, ownerOxyUserId: owner };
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
