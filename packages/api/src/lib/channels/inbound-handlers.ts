import { randomBytes, randomUUID } from 'node:crypto';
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
import { loadAliaGemie } from '../alia-gemie.js';
import { resolveTurnGemie } from '../chat/turn-inputs.js';
import { getOrCreateUserCredits } from '../user-credits-helpers.js';
import type { ChannelId } from './types.js';
import { log } from '../logger.js';
import { publishConversation } from '../realtime/conversations.js';
import { runAgentTurn, type AgentTurnMessage } from '../tools/agent-turn.js';
import { channelMessageAllowed, resolveChannelBinding } from './bindings.js';

/** Give verified private senders personal context and bound guild channels shared context. */
export async function processChannelMessage(input: {
  channelType: ChannelId;
  botUser: BotUserRow;
  work: Pick<ChannelInboundWork, 'message' | 'createdAt'>;
  signal: AbortSignal;
  sendReply: (text: string) => Promise<boolean>;
}): Promise<void> {
  const { channelType, botUser, work, signal, sendReply } = input;
  const { message, createdAt } = work;
  const db = getDb();
  const binding = await resolveChannelBinding(db, channelType, message);
  if (message.messageId && !channelMessageAllowed(channelType, message, binding !== null)) return;
  const oxyUserId = botUser.oxyUserId;
  if (!botUser.isLinked || !oxyUserId) {
    if (!message.isDirect) {
      if (!binding || message.mentionsBot) {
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
  const applicable =
    binding && (!message.isDirect || binding.ownerOxyUserId === oxyUserId) ? binding : null;
  const configured = applicable
    ? await resolveTurnGemie({
        oxyUserId: applicable.ownerOxyUserId,
        isDirectUserSession: false,
        surfaceApplicationId: null,
        channelGemieId: applicable.agentId,
      })
    : null;
  const linked =
    configured?.kind === 'agent' &&
    configured.agent.ownerOxyAccountId === applicable?.ownerOxyUserId
      ? configured.agent
      : null;
  // A deleted, transferred or unavailable gemie's binding confers no authority.
  if (!linked && message.messageId && !channelMessageAllowed(channelType, message, false)) return;
  const agent = linked ?? (await loadAliaGemie());
  const personPresent = message.isDirect === true;
  const sharedMemory =
    !personPresent && applicable && linked
      ? { key: channelMemoryKey(applicable.id, message.chatId), bindingId: applicable.id }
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
    conversationId = linked ? `${threadId}:gemie:${linked.id}` : threadId;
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
  const outcome = await runAgentTurn({
    agent,
    task: message.text,
    person,
    payerOxyUserId: oxyUserId,
    history,
    signal,
    channel: {
      personPresent,
      preferredModel: linked ? null : botUser.preferredModel,
      sharedMemory,
    },
  });
  if (outcome.failure === 'model_unavailable') {
    await sendReply('Sorry, no AI models are available right now.');
    return;
  }
  if (outcome.failure === 'insufficient_credits') {
    const appUrl = process.env.APP_URL || process.env.WEB_URL || 'https://alia.onl';
    await sendReply(`You've run out of credits. Add more at ${appUrl} to continue using Alia.`);
    return;
  }
  if (outcome.error) throw new Error(outcome.error);
  if (!outcome.response || !(await sendReply(outcome.response)) || !conversationId) return;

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
