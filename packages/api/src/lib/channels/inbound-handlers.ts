import { createHash, randomBytes, randomUUID } from 'node:crypto';
import { getDb } from '../../db/index.js';
import {
  setBotUserAuthToken,
  setBotUserConversation,
  type BotUserRow,
} from '../../db/integrations/botRepository.js';
import type { ChannelInboundWork } from '../../db/integrations/channelInboundRepository.js';
import {
  channelMemoryKey,
  redeemChannelBindingCode,
} from '../../db/integrations/channelBindingRepository.js';
import { upsertConversation } from '../../db/chat/conversationRepository.js';
import { insertMessages, listRecentTurns } from '../../db/chat/messageRepository.js';
import { getOrCreateUserCredits } from '../user-credits-helpers.js';
import type { ChannelId } from './types.js';
import { log } from '../logger.js';
import { publishConversation } from '../realtime/conversations.js';
import {
  runAgentTurn,
  type AgentTurnMessage,
  type ChannelTurnOrigin,
} from '../tools/agent-turn.js';
import { openChannelTurnCheckpoint } from './channel-turn-checkpoint.js';
import { creditsFallbackConfig } from '../credits-fallback.js';
import { channelMessageAllowed, resolveSharedBotGemie } from './bindings.js';

/** Give verified private senders personal context and bound guild channels shared context. */
export async function processChannelMessage(input: {
  channelType: ChannelId;
  botUser: BotUserRow;
  work: Pick<ChannelInboundWork, 'message' | 'createdAt'> &
    Partial<Pick<ChannelInboundWork, 'id' | 'leaseToken' | 'attempts'>>;
  signal: AbortSignal;
  sendReply: (text: string, ownerOxyUserId?: string | null) => Promise<boolean>;
}): Promise<void> {
  const { channelType, botUser, work, signal } = input;
  const { message, createdAt } = work;
  const db = getDb();
  const oxyUserId = botUser.oxyUserId;
  let replyOwner = oxyUserId;
  const sendReply = (text: string) => input.sendReply(text, replyOwner);
  if (!botUser.isLinked || !oxyUserId) {
    if (!message.isDirect) {
      if (channelType !== 'discord' || message.mentionsBot) {
        await sendReply('Hi! Message me in private to link your Alia account.');
      }
      return;
    }
    const authToken = randomBytes(32).toString('hex');
    await setBotUserAuthToken(db, botUser.id, authToken, new Date(Date.now() + 15 * 60_000));
    const apiBaseUrl = process.env.API_BASE_URL || 'http://localhost:4150';
    const authUrl = `${apiBaseUrl}/bots/internal/${channelType}/verify?token=${authToken}`;
    await sendReply(
      `Hi! To use Alia, please link your account first:\n${authUrl}\n\nThis link expires in 15 minutes.`,
    );
    return;
  }

  if (message.bindingCodeHash !== undefined) {
    if (channelType === 'discord') {
      await sendReply('Use the Discord /link slash command to link your gemie.');
    } else if (!message.isDirect) {
      await sendReply('Send the link command in a private message.');
    } else {
      const result = await redeemChannelBindingCode(db, {
        platform: channelType,
        scope: 'dm',
        targetId: message.platformUserId,
        ownerOxyUserId: oxyUserId,
        codeHash: message.bindingCodeHash,
      });
      const replies = {
        linked: 'Gemie linked.',
        occupied: 'A gemie is already linked here. Remove its binding in Gemies first.',
        invalid: 'This code is invalid, expired or already used. Generate another in Gemies.',
      };
      await sendReply(replies[result]);
    }
    return;
  }

  const person = { oxyUserId, isDirectSession: false, surfaceApplicationId: null };
  const { agent, binding, ownerOxyUserId } = await resolveSharedBotGemie(
    db,
    channelType,
    message,
    botUser,
  );
  if (
    message.messageId &&
    !channelMessageAllowed(channelType, message, binding?.scope === 'channel')
  )
    return;
  replyOwner = ownerOxyUserId;
  const personPresent = message.isDirect === true;
  const configured =
    binding !== null || (ownerOxyUserId !== null && agent.ownerOxyAccountId === ownerOxyUserId);
  const sharedMemory =
    !personPresent && binding
      ? { key: channelMemoryKey(binding.id, message.chatId), bindingId: binding.id }
      : undefined;
  signal.throwIfAborted();

  let conversationId: string | undefined;
  let history: AgentTurnMessage[] = [];
  if (personPresent) {
    let threadId = botUser.conversationId;
    if (!threadId) {
      threadId = randomUUID();
      await setBotUserConversation(db, botUser.id, threadId);
    }
    // Existing system bot threads belong to the default gemie. Give a configured gemie its own.
    conversationId = configured ? `${threadId}:gemie:${agent.id}` : threadId;
    const recent = await listRecentTurns(db, oxyUserId, conversationId, 20).catch(
      (err: unknown) => {
        log.webhook.error({ err, channelType }, 'Failed to load channel conversation history');
        return [];
      },
    );
    history = recent.flatMap(({ role, content }) =>
      role === 'user' || role === 'assistant' ? [{ role, content }] : [],
    );
  }

  signal.throwIfAborted();
  await getOrCreateUserCredits(oxyUserId);
  const durable =
    work.id && work.leaseToken
      ? await openChannelTurnCheckpoint(
          db,
          { id: work.id, leaseToken: work.leaseToken, attempts: work.attempts },
          {
            agentId: agent.id,
            payerOxyUserId: oxyUserId,
            ownerOxyUserId: ownerOxyUserId ?? oxyUserId,
          },
        )
      : undefined;
  const messageId = message.messageId ?? work.id;
  const origin: ChannelTurnOrigin | undefined = messageId
    ? {
        conversationId:
          conversationId ??
          `channel:${createHash('sha256')
            .update(JSON.stringify([channelType, botUser.botId, message.chatId, message.threadId]))
            .digest('hex')}`,
        messageId,
        replyChannel: {
          kind: 'bot',
          platform: channelType,
          identityId: botUser.id,
          chatId: message.chatId,
          ...(message.threadId ? { threadId: message.threadId } : {}),
        },
      }
    : undefined;
  let outcome = await runAgentTurn({
    agent,
    ...(origin &&
      personPresent &&
      agent.ownerOxyAccountId === oxyUserId && {
        approval: {
          conversationId: origin.conversationId,
          requestIdentity: origin.messageId,
          replyChannel: origin.replyChannel,
          openConversation: async () => {
            await upsertConversation(db, {
              oxyUserId,
              conversationId: origin.conversationId,
              titleOnInsert: message.text.slice(0, 50),
              source: channelType,
              agentId: agent.id,
            });
            return origin.conversationId;
          },
        },
      }),
    checkpoint: durable?.checkpoint,
    toolExecution: durable?.tools,
    task: message.text,
    person,
    payerOxyUserId: oxyUserId,
    history,
    signal,
    channel: {
      origin,
      personPresent,
      preferredModel: configured ? null : botUser.preferredModel,
      sharedMemory,
    },
  });
  if (outcome.failure === 'model_unavailable' && !durable) {
    await sendReply('Sorry, no AI models are available right now.');
    return;
  }
  const appUrl = process.env.APP_URL || process.env.WEB_URL || 'https://alia.onl';
  /**
   * Out of credits: the person's own private message is answered on the platform-funded fallback
   * while today's budget holds (`lib/credits-fallback.ts`), with a note saying so. Not durable —
   * the turn above holds the checkpoint, and a spent budget ends here as it always did.
   */
  let fallbackNotice = '';
  if (
    outcome.failure === 'insufficient_credits' &&
    personPresent &&
    creditsFallbackConfig().enabled
  ) {
    const lighter = await runAgentTurn({
      agent,
      task: message.text,
      person,
      payerOxyUserId: oxyUserId,
      history: history.slice(-creditsFallbackConfig().historyMessages),
      signal,
      channel: { personPresent, preferredModel: null },
      creditsFallback: true,
    });
    if (lighter.failure !== 'insufficient_credits') {
      outcome = lighter;
      fallbackNotice = `\n\n— You're on a lighter model with tools paused until your credits refresh. Add credits: ${appUrl}`;
    }
  }
  if (outcome.failure === 'insufficient_credits') {
    await sendReply(`You've run out of credits. Add more at ${appUrl} to continue using Alia.`);
    return;
  }
  if (outcome.error) throw new Error(outcome.error);
  if (!outcome.response || !(await sendReply(outcome.response + fallbackNotice)) || !conversationId)
    return;

  const response = outcome.response;
  const thread = conversationId;
  await db.transaction(async (tx) => {
    await upsertConversation(tx, {
      oxyUserId,
      conversationId: thread,
      lastMessage: response.slice(0, 100),
      titleOnInsert: message.text.slice(0, 50),
      source: channelType,
      agentId: agent.id,
    });
    await insertMessages(tx, [
      { conversationId: thread, oxyUserId, role: 'user', content: message.text, createdAt },
      { conversationId: thread, oxyUserId, role: 'assistant', content: response },
    ]);
  });
  void publishConversation(oxyUserId, thread, { reload: true });
}
