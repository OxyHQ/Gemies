import { createHash } from 'node:crypto';
import type { Request } from 'express';
import { GEMIES_CHANNEL_SESSION_HEADER } from '@gemies/server/internal';
import type { ApprovalReplyChannel } from '../../domain/action-approval.js';
import { botChatOf } from '../../domain/gemie-bot-person.js';
import { getDb } from '../../db/index.js';
import { findConnectedAccount } from '../../db/integrations/connectedAccountRepository.js';
import { findBotUserById } from '../../db/integrations/botRepository.js';
import { findActiveGemieBotByTelegramId } from '../../db/integrations/gemieBotRepository.js';
import type { ActionApproval } from '../../db/approvals/actionApprovalRepository.js';
import { sendAccountMessage } from '../connected-accounts.js';
import { relayToGemieBotChat } from '../gemie-telegram-bot-setup.js';
import { channelOutbound } from '../channels/outbound.js';

/** The address belongs to the authenticated integrations workload, never a web caller. */
export function approvalReplyChannel(
  req: Request,
  conversationId: string,
): ApprovalReplyChannel | undefined {
  const channel = req.channelContext;
  if (!channel) return undefined;
  const { identityId, platform } = channel;
  if (channel.kind === 'gemie_bot' && platform === 'telegram' && botChatOf(conversationId)) {
    return { kind: 'gemie_bot', platform, identityId };
  }
  const chatId: unknown = req.body?.channelReplyTo;
  if (typeof chatId !== 'string' || !chatId || chatId.length > 200) return undefined;
  if (channel.kind === 'account' && (platform === 'telegram' || platform === 'whatsapp')) {
    const sessionId = req.headers[GEMIES_CHANNEL_SESSION_HEADER];
    const expected = createHash('sha256')
      .update(JSON.stringify([platform, sessionId, chatId]))
      .digest('hex');
    if (expected === conversationId) return { kind: 'account', platform, identityId, chatId };
  }
}

/** Deliver only a status, never the owner's draft or the upstream tool response. */
export async function sendApprovalChannelReply(approval: ActionApproval, text: string) {
  const channel = approval.replyChannel;
  if (!channel) return;
  const db = getDb();
  if (channel.kind === 'account') {
    const account = await findConnectedAccount(db, channel.identityId);
    if (
      account?.oxyUserId !== approval.oxyUserId ||
      account.platform !== channel.platform ||
      account.status !== 'connected'
    )
      return;
    await sendAccountMessage(account, approval.oxyUserId, channel.chatId, text);
  } else if (channel.kind === 'gemie_bot') {
    const chat = botChatOf(approval.conversationId);
    if (!chat) return;
    const bot = await findActiveGemieBotByTelegramId(db, chat.botId);
    if (
      bot?.id !== channel.identityId ||
      bot.userId !== approval.oxyUserId ||
      bot.linkedTelegramUserId !== chat.chatId
    )
      return;
    await relayToGemieBotChat({
      agentId: approval.agentId,
      conversationId: approval.conversationId,
      text,
    });
  } else {
    const link = await findBotUserById(db, channel.identityId);
    if (
      !link?.isLinked ||
      link.oxyUserId !== approval.oxyUserId ||
      link.platform !== channel.platform
    )
      return;
    const adapter = channelOutbound(channel.platform);
    if (!adapter) throw new Error('Shared bot channel is unavailable');
    const response = await adapter.sendText({
      to: channel.chatId,
      threadId: channel.threadId,
      text,
      signal: AbortSignal.timeout(18_000),
    });
    if (!response.ok) throw new Error(response.error ?? 'Shared bot approval reply failed');
  }
}
