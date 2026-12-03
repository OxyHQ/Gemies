import { TEST_CHARACTER } from '../../db/__tests__/support/agent-character';
import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import express, { type RequestHandler } from 'express';
import { and, asc, eq } from 'drizzle-orm';

/**
 * The two inbound chat handlers — the system bot's (`lib/channels/inbound-handlers.ts`) and a
 * gemie's own Telegram bot's (`lib/gemie-telegram-bot.ts`) — against a REAL
 * Postgres server, for one property: **the reservation is charged or given
 * back, never neither.**
 *
 * ## What was wrong, and why nothing reported it
 *
 * Both handlers reserve a credit before they do anything, then walk a series of
 * exits that answer a problem by messaging the user and returning — no model
 * available, an exception anywhere — and none of them gave the credit back. A
 * person whose message arrived while every model was down was charged for the
 * apology.
 *
 * These handlers are fire-and-forget from the route: it acks the platform and
 * drops the promise. So there is no status code to assert and no caller to
 * observe. The balance is the only thing that records what happened, which is
 * both why the leak survived and why every case here reads it.
 *
 * ## The model layer is stubbed; the credits are not
 *
 * `resolveStoredModel`, `streamText` and `generateText` stand for the model provider. `reserveCredits`, `finalizeCredits` and
 * `refundReservation` run for real against the real table.
 */

vi.mock('../../middleware/auth.js', () => ({
  authenticateToken: ((req, _res, next) => {
    const id = req.get('x-fixture-user');
    if (id) Object.assign(req, { user: { id }, accessToken: 'test-session' });
    next();
  }) satisfies RequestHandler,
}));
vi.mock('@oxy.so/core/server', () => ({ verifySecret: vi.fn(() => false) }));
// Background product credits read `lib/oxy.ts` only when a product adapter is
// configured, which this file never does; the real module would construct an
// OxyServer at import time.
vi.mock('../../lib/oxy.js', () => ({
  oxy: { agency: { agentAvailability: vi.fn(async () => ({ anywhere: true })) } },
}));
vi.mock('../../lib/kaana/transport.js', () => ({ getKaanaClient: () => null }));
// A voice note is transcribed on the dictation path; here, its words.
vi.mock('../../lib/voice/transcribe.js', async (importOriginal) => ({
  ...(await importOriginal<object>()),
  transcribeDictation: vi.fn(async () => ({ text: 'hola, ¿quedamos mañana?', model: 'stt' })),
}));
// A channel message's media is kept as the person's Oxy file; here, an id.
vi.mock('../../lib/files/oxy-files.js', () => ({
  storeChannelMedia: vi.fn(async () => 'oxy-file-1'),
}));
vi.mock('ai', async (importOriginal) => ({
  asSchema: (await importOriginal<typeof import('ai')>()).asSchema,
  generateText: vi.fn(async () => ({
    text: 'an answer',
    usage: { inputTokens: 10, outputTokens: 10 },
    steps: [{ toolResults: [] }],
  })),
  streamText: vi.fn(() => ({
    fullStream: (async function* () {
      yield { type: 'text-delta', text: 'an answer' };
    })(),
    totalUsage: Promise.resolve({ inputTokens: 10, outputTokens: 10, totalTokens: 20 }),
    steps: Promise.resolve([{ toolResults: [] }]),
  })),
  stepCountIs: vi.fn(() => 5),
  tool: vi.fn((definition: unknown) => definition),
}));
vi.mock('../../lib/channels/registry.js', () => ({ getChannel: vi.fn(() => null) }));
// The ONE assembler stands in for what `buildChatTools` used to: this file is
// about credit reservation on an inbound bot message, not about which tools a
// bot turn gets, and the real pipeline imports every tool module behind it.
vi.mock('../../lib/tool-pipeline.js', () => ({
  ToolPipeline: {
    forUser: vi.fn(async (opts: { actsForPerson: boolean; sharedChannelMemory?: unknown }) => ({
      tools:
        opts.actsForPerson || opts.sharedChannelMemory ? { getCurrentDate: {}, memory: {} } : {},
      toolNameMapping: new Map(),
      appCatalogPrompt: '',
      routing: {},
    })),
  },
}));
vi.mock('../../lib/agent-identity.js', () => ({
  attachAgentIdentity: vi.fn(async (agent: object) => ({ ...agent, name: 'Helper' })),
  agentPromptName: vi.fn(() => 'Helper'),
}));
vi.mock('../../lib/prompt-loader.js', () => ({
  loadPrompt: vi.fn(async () => ''),
  buildSystemPrompt: vi.fn(async () => 'Be helpful.'),
}));
vi.mock('../../lib/agent/soul.js', () => ({ evolveAgentSoul: vi.fn(async () => undefined) }));
vi.mock('../../lib/logger.js', () => {
  const child = { info: vi.fn(), warn: vi.fn(), error: vi.fn(), debug: vi.fn() };
  return {
    log: {
      webhook: child,
      general: child,
      agents: child,
      chat: child,
      credits: child,
      v1: child,
      providers: child,
      channels: child,
    },
  };
});
vi.mock('../../lib/chat-core.js', () => ({
  resolveStoredModel: vi.fn(async () => ({
    provider: 'kaana',
    modelId: 'acme/stub-1',
    oxyInferenceTarget: { kind: 'model', model: 'acme/stub-1' },
  })),
  getAIModel: vi.fn(() => ({})),
}));

import { generateText, streamText, tool } from 'ai';
import { z } from 'zod';
import { closePostgres, connectPostgres, type ApiDatabase } from '../../db/index.js';
import { agents } from '../../db/schema/agents.js';
import { userCredits } from '../../db/schema/billing.js';
import { messages } from '../../db/schema/chat.js';
import { getOrCreateUserCredits } from '../../db/billing/userCreditsRepository.js';
import {
  readAgentApprovalSetting,
  updateAgentApprovalSetting,
} from '../../db/agents/agentApprovalSettings.js';
import { listActionApprovals } from '../../db/approvals/actionApprovalRepository.js';
import { findConversation } from '../../db/chat/conversationRepository.js';
import { resolveStoredModel } from '../../lib/chat-core.js';
import {
  findBotUserById,
  linkBotUser,
  upsertBotUser,
  type BotUserRow,
} from '../../db/integrations/botRepository.js';
import { bots, channelInbound } from '../../db/schema/bots.js';
import {
  acceptChannelInbound,
  claimChannelInbound,
  claimStalledChannelInbound,
} from '../../db/integrations/channelInboundRepository.js';
import channelBindingsRouter from '../agents/channel-bindings.js';
import * as agentTurn from '../../lib/tools/agent-turn.js';
import { resolveSharedBotGemie } from '../../lib/channels/bindings.js';
import type { GemieBotRow } from '../../db/integrations/gemieBotRepository.js';
import type { ChannelInboundMessage } from '../../lib/channels/types.js';
import { storeChannelMedia } from '../../lib/files/oxy-files.js';
import { answerGemieTelegramMessage } from '../../lib/gemie-telegram-bot.js';
import type { GemieTelegramBotMessage } from '@gemies/server/internal';
import { processChannelMessage } from '../../lib/channels/inbound-handlers.js';
import { ToolPipeline } from '../../lib/tool-pipeline.js';
import { applyApprovalPolicy } from '../../lib/approvals/policy.js';
import { declareToolEffect } from '../../lib/agent/tool-effects.js';
import { ALIA_GEMIE_ID } from '../../domain/alia-gemie.js';
import { writeAgentMemory } from '../../db/agents/agentMemoryRepository.js';
import { hashAgentMemory } from '../../lib/agent/memory-contract.js';
import {
  channelMemoryKey,
  findChannelBinding,
  createChannelBindingCode,
  redeemChannelBindingCode,
} from '../../db/integrations/channelBindingRepository.js';

let db: ApiDatabase;

beforeAll(() => {
  const connected = connectPostgres(process.env.DATABASE_URL);
  if (!connected) throw new Error('DATABASE_URL is not set; vitest.pg.globalSetup.ts must run.');
  db = connected;
});

afterAll(async () => {
  await closePostgres();
});

afterEach(() => {
  vi.restoreAllMocks();
});

/** Namespaced by pid — several `*.pgdb.test.ts` files share ONE database. */
const SUITE = `webhook-${process.pid}`;
let seq = 0;

async function account(free: number, paid: number): Promise<string> {
  const id = `${SUITE}-${seq++}`;
  await getOrCreateUserCredits(db, id);
  await db
    .update(userCredits)
    .set({ creditsFree: free, creditsPaid: paid })
    .where(eq(userCredits.id, id));
  return id;
}

async function balanceOf(id: string): Promise<{ free: number; paid: number }> {
  const [row] = await db.select().from(userCredits).where(eq(userCredits.id, id));
  if (!row) throw new Error(`no balance row for ${id}`);
  return { free: row.creditsFree, paid: row.creditsPaid };
}

const message: ChannelInboundMessage = {
  platformUserId: 'tg-1',
  chatId: 'chat-1',
  text: 'hello there',
  isDirect: true,
};

function linkedBotUser(oxyUserId: string): BotUserRow {
  return {
    id: `${SUITE}-botuser-${seq++}`,
    botId: `${SUITE}-bot`,
    platform: 'discord',
    platformUserId: 'tg-1',
    chatId: 'chat-1',
    oxyUserId,
    isLinked: true,
    linkedAt: new Date(),
    username: null,
    displayName: null,
    authTokenExpiry: null,
    authTokenMode: null,
    // Set, so nothing has to write one to a row this fixture never inserted.
    conversationId: `${SUITE}-conv-${seq++}`,
    preferredModel: 'acme/stub-1',
    answeringAgentId: null,
    metadata: {},
    createdAt: new Date(),
    updatedAt: new Date(),
  };
}

const botMessage: GemieTelegramBotMessage = {
  chatId: 'chat-1',
  chatKind: 'direct',
  chatTitle: null,
  messageId: '1',
  from: { id: 'tg-1', username: null, name: 'A stranger' },
  message: { text: 'hello there' },
  mentionsBot: false,
};

/**
 * A gemie's own Telegram bot, on a fresh gemie.
 *
 * `ownerPaysAgentTurns` defaults to true, so the first cases assert that the
 * person who connected it pays. `agentAccountId` defaults to an account with NO
 * balance row, which is what every gemie has unless someone funded it.
 */
async function gemieBot(
  ownerUserId: string,
  opts: { ownerPaysAgentTurns?: boolean; agentAccountId?: string } = {},
): Promise<GemieBotRow> {
  const agentId = `${SUITE}-agent-${seq++}`;
  await db.insert(agents).values({
    id: agentId,
    character: TEST_CHARACTER,
    oxyAccountId: opts.agentAccountId ?? `${SUITE}-agent-account-${seq++}`,
    tagline: 'a webhook fixture agent',
    description: 'seeded for the webhook credit suite',
    authorOxyUserId: ownerUserId,
    ownerOxyAccountId: ownerUserId,
    capabilityGrants: ['memory'],
    category: 'general',
    status: 'active',
    systemPrompt: 'Be helpful.',
  });
  return {
    id: `${SUITE}-bot-${seq++}`,
    botId: `${seq++}`,
    agentId,
    userId: ownerUserId,
    name: 'Helper',
    username: 'helper_bot',
    status: 'active',
    groupReplies: 'mentions',
    ownerPaysAgentTurns: opts.ownerPaysAgentTurns ?? true,
    linkedTelegramUserId: null,
    linkedTelegramName: null,
    totalMessages: 0,
    lastMessageAt: null,
    profileSyncError: null,
    createdAt: new Date(),
  };
}

async function answerSystemBot(botUser: BotUserRow, inbound = message) {
  const sendReply = vi.fn(async () => true);
  await processChannelMessage({
    channelType: 'discord',
    botUser,
    work: { message: inbound, createdAt: new Date() },
    signal: new AbortController().signal,
    sendReply,
  });
  return sendReply;
}

async function bind(
  ownerOxyUserId: string,
  agentId: string,
  scope: 'dm' | 'channel' | 'server',
  targetId: string,
) {
  const codeHash = `test-code-${seq++}`;
  await createChannelBindingCode(db, {
    agentId,
    ownerOxyUserId,
    codeHash,
    expiresAt: new Date(Date.now() + 60_000),
  });
  const target = { platform: 'discord' as const, scope, targetId };
  expect(await redeemChannelBindingCode(db, { ...target, ownerOxyUserId, codeHash })).toBe(
    'linked',
  );
  const binding = await findChannelBinding(db, target);
  if (!binding) throw new Error('missing binding');
  return binding;
}

async function remember(oxyUserId: string, agentId: string, content: string) {
  await writeAgentMemory(db, {
    oxyUserId,
    agentId,
    actorOxyAccountId: oxyUserId,
    path: 'MEMORY.md',
    content,
    expectedHash: hashAgentMemory(''),
    origin: 'person',
  });
}

describe('processChannelMessage — the system bot', () => {
  it.each([true, false])(
    'uses the bound gemie for a Discord send with approvals %s',
    async (enabled) => {
      const owner = await account(100, 0);
      const botUser = linkedBotUser(owner);
      const platformUserId = `approval-sender-${seq++}`;
      const { agentId } = await gemieBot(owner);
      await bind(owner, agentId, 'dm', platformUserId);
      await updateAgentApprovalSetting(db, agentId, owner, enabled);
      const origin = {
        ...message,
        platformUserId,
        chatId: '123456789012345678',
        messageId: 'provider-message',
        threadId: 'provider-thread',
        text: 'Send the update',
      };
      const conversationId = `${botUser.conversationId}:gemie:${agentId}`;
      const dispatch = vi.fn(async () => ({ status: 'sent' }));
      vi.mocked(ToolPipeline.forUser).mockImplementationOnce(async ({ agent, approvalGate }) => {
        expect(agent?.id).toBe(agentId);
        const tools = {
          send: declareToolEffect(
            tool({ inputSchema: z.object({}), execute: dispatch }),
            'outgoing',
          ),
        };
        applyApprovalPolicy(
          tools,
          approvalGate,
          async () => (await readAgentApprovalSetting(db, agentId))?.enabled === true,
        );
        return {
          tools,
          toolNameMapping: new Map(),
          appCatalogPrompt: '',
          routing: {},
          activeToolNames: () => ['send'],
        };
      });
      vi.mocked(streamText).mockImplementationOnce(
        ({ tools }) =>
          ({
            fullStream: (async function* () {
              const output = await tools?.send.execute?.({}, { toolCallId: 'send', messages: [] });
              expect(output).toMatchObject({ status: enabled ? 'awaiting_approval' : 'sent' });
              if (enabled) {
                expect(await findConversation(db, owner, conversationId)).toMatchObject({
                  agentId,
                });
              } else {
                yield { type: 'text-delta', text: 'Sent.' };
              }
            })(),
            totalUsage: Promise.resolve({ inputTokens: 10, outputTokens: 10, totalTokens: 20 }),
            steps: Promise.resolve([{ toolResults: [] }]),
          }) as unknown as ReturnType<typeof streamText>,
      );

      const send = await answerSystemBot({ ...botUser, platformUserId }, origin);
      const drafts = await listActionApprovals(db, owner, conversationId);
      if (enabled) {
        expect(dispatch).not.toHaveBeenCalled();
        expect(send).toHaveBeenCalledExactlyOnceWith(
          'This action is awaiting approval in the Gemies app.',
          owner,
        );
        expect(drafts).toEqual([
          expect.objectContaining({
            agentId,
            originId: `${conversationId}:${origin.messageId}`,
            status: 'pending',
            parkedAt: expect.any(Date),
            replyChannel: {
              kind: 'bot',
              platform: 'discord',
              identityId: botUser.id,
              chatId: origin.chatId,
              threadId: origin.threadId,
            },
          }),
        ]);
      } else {
        expect(dispatch).toHaveBeenCalledTimes(1);
        expect(send).toHaveBeenCalledExactlyOnceWith('Sent.', owner);
        expect(drafts).toEqual([]);
      }
    },
  );

  it('uses the bound gemie, its tools, remit and real MEMORY.md in the owner’s Discord DM', async () => {
    const userId = await account(100, 0);
    const botUser = linkedBotUser(userId);
    const sender = `bound-sender-${seq++}`;
    const { agentId } = await gemieBot(userId);
    await bind(userId, agentId, 'dm', sender);
    await remember(userId, agentId, 'Owner prefers precise answers.');
    const send = await answerSystemBot(
      { ...botUser, platformUserId: sender },
      { ...message, platformUserId: sender },
    );
    expect(ToolPipeline.forUser).toHaveBeenLastCalledWith(
      expect.objectContaining({
        actsForPerson: true,
        requesterAccountId: userId,
        agent: expect.objectContaining({ id: agentId }),
      }),
    );
    const request = vi.mocked(streamText).mock.lastCall?.[0];
    expect(request?.tools).toHaveProperty('memory');
    expect(request?.system).toContain('You are Helper,');
    expect(request?.system).toContain('## YOUR REMIT');
    expect(request?.system).toContain('Owner prefers precise answers.');
    expect(send).toHaveBeenCalledExactlyOnceWith('an answer', userId);
  });

  it('uses isolated per-channel memory and no person authority for a bound Discord channel', async () => {
    const owner = await account(100, 0);
    const member = await account(100, 0);
    const { agentId } = await gemieBot(owner);
    const chatId = `bound-chat-${seq++}`;
    const binding = await bind(owner, agentId, 'channel', chatId);
    const key = channelMemoryKey(binding.id, chatId);
    await remember(owner, agentId, 'PRIVATE OWNER FACT');
    await remember(key, agentId, 'This channel discusses gardening.');
    const send = await answerSystemBot(linkedBotUser(member), {
      ...message,
      chatId,
      messageId: 'message',
      isDirect: false,
    });
    expect(ToolPipeline.forUser).toHaveBeenLastCalledWith(
      expect.objectContaining({
        actsForPerson: false,
        requesterAccountId: null,
        sharedChannelMemory: { bindingId: binding.id, key },
      }),
    );
    const request = vi.mocked(streamText).mock.lastCall?.[0];
    expect(request?.tools).toHaveProperty('memory');
    expect(request?.system).toContain('This channel discusses gardening.');
    expect(request?.system).not.toContain('PRIVATE OWNER FACT');
    expect(send).toHaveBeenCalledExactlyOnceWith('an answer', owner);
  });

  it('ignores an unbound server message until the bot is mentioned and answers as Alia', async () => {
    vi.mocked(streamText).mockClear();
    const userId = await account(100, 0);
    const botUser = linkedBotUser(userId);
    const inbound = { ...message, isDirect: false, serverId: 'unbound', messageId: 'msg' };
    expect(await answerSystemBot(botUser, inbound)).not.toHaveBeenCalled();
    expect(streamText).not.toHaveBeenCalled();
    const send = await answerSystemBot(botUser, { ...inbound, mentionsBot: true });
    expect(vi.mocked(streamText).mock.lastCall?.[0]).toMatchObject({
      system: expect.stringContaining('You are Alia,'),
      tools: {},
    });
    expect(send).toHaveBeenCalledExactlyOnceWith('an answer', userId);
  });

  it('prefers channel, server and DM bindings to the bot-user default, then uses Alia', async () => {
    const owner = await account(100, 0);
    const sender = linkedBotUser(owner);
    const channelAgent = (await gemieBot(owner)).agentId;
    const serverAgent = (await gemieBot(owner)).agentId;
    const defaultAgent = (await gemieBot(owner)).agentId;
    const chatId = `precedence-channel-${seq++}`;
    const serverId = `precedence-server-${seq++}`;
    const platformUserId = `precedence-dm-${seq++}`;
    await bind(owner, channelAgent, 'channel', chatId);
    await bind(owner, serverAgent, 'server', serverId);
    await bind(owner, channelAgent, 'dm', platformUserId);
    const guild = {
      ...message,
      messageId: 'message',
      isDirect: false,
      mentionsBot: true,
      serverId,
    };
    const withDefault = { ...sender, platformUserId, answeringAgentId: defaultAgent };
    const cases = [
      { sender: withDefault, inbound: { ...guild, chatId }, agentId: channelAgent },
      { sender: withDefault, inbound: guild, agentId: serverAgent },
      { sender: withDefault, inbound: { ...guild, serverId: 'no-binding' }, agentId: defaultAgent },
      { sender: withDefault, inbound: { ...message, platformUserId }, agentId: channelAgent },
      { sender, inbound: { ...guild, serverId: 'no-binding' }, agentId: ALIA_GEMIE_ID },
    ];
    for (const { sender: botUser, inbound, agentId } of cases) {
      expect(await resolveSharedBotGemie(db, 'discord', inbound, botUser)).toMatchObject({
        agent: { id: agentId },
      });
    }
    vi.mocked(streamText).mockClear();
    expect(
      await answerSystemBot(withDefault, { ...guild, mentionsBot: false }),
    ).not.toHaveBeenCalled();
    expect(streamText).not.toHaveBeenCalled();
  });

  it('writes and clears the authenticated default, rejects foreign and inactive gemies, and ignores stale ownership', async () => {
    process.env.TOKEN_ENCRYPTION_KEY ??= 'a'.repeat(64);
    const owner = await account(100, 0);
    const other = await account(100, 0);
    const own = (await gemieBot(owner)).agentId;
    const foreign = (await gemieBot(other)).agentId;
    const offline = (await gemieBot(owner)).agentId;
    await db.update(agents).set({ status: 'offline' }).where(eq(agents.id, offline));
    const [bot] = await db
      .insert(bots)
      .values({
        platform: 'discord',
        botId: `${SUITE}-default`,
        name: 'Default fixture',
        botToken: 'fixture',
        status: 'active',
      })
      .returning();
    const sender = await upsertBotUser(db, {
      botId: bot.id,
      platform: 'discord',
      platformUserId: `${SUITE}-default-sender`,
      chatId: 'target',
    });
    await linkBotUser(db, sender.id, { oxyUserId: owner });
    const readSender = async () => (await findBotUserById(db, sender.id))!;
    const app = express().use(express.json(), channelBindingsRouter);
    const server = await new Promise<ReturnType<typeof app.listen>>((resolve) => {
      const started = app.listen(0, '127.0.0.1', () => resolve(started));
    });
    try {
      const address = server.address();
      if (!address || typeof address === 'string') throw new Error('test server unavailable');
      const url = `http://127.0.0.1:${address.port}/me/shared-bot-default`;
      const put = (agentId: string | null, authenticated = true) =>
        fetch(url, {
          method: 'PUT',
          headers: {
            'Content-Type': 'application/json',
            ...(authenticated ? { 'x-fixture-user': owner } : {}),
          },
          body: JSON.stringify({ agentId }),
        });
      expect((await put(own, false)).status).toBe(401);
      for (const id of [foreign, offline, 'missing-gemie'])
        expect((await put(id)).status).toBe(404);
      expect(await (await put(own)).json()).toEqual({ agentIds: [own] });
      expect(
        await resolveSharedBotGemie(
          db,
          'discord',
          { ...message, platformUserId: sender.platformUserId },
          await readSender(),
        ),
      ).toMatchObject({ agent: { id: own }, binding: null });
      const prompt = {
        ...message,
        platformUserId: sender.platformUserId,
        messageId: 'checkpoint-message',
      };
      const inbound = await acceptChannelInbound(db, {
        kind: 'system',
        dedupeKey: `${SUITE}-checkpoint`,
        channelType: 'discord',
        botId: bot.id,
        botUserId: sender.id,
        message: prompt,
      });
      const work = inbound && (await claimChannelInbound(db, inbound));
      if (!work) throw new Error('inbound not claimed');
      const linked = await readSender();
      const run = vi.spyOn(agentTurn, 'runAgentTurn');
      await expect(
        processChannelMessage({
          channelType: 'discord',
          botUser: linked,
          work,
          signal: new AbortController().signal,
          sendReply: async () => {
            throw new Error('worker died before outbox reservation');
          },
        }),
      ).rejects.toThrow('worker died before outbox reservation');
      await db
        .update(channelInbound)
        .set({ updatedAt: new Date(Date.now() - 301_000) })
        .where(eq(channelInbound.id, work.id));
      const recovered = (
        await claimStalledChannelInbound(db, {
          maxAgeMs: 3_600_000,
          botId: bot.id,
          maxAttempts: 2,
          limit: 50,
        })
      ).find(({ id }) => id === work.id);
      if (!recovered) throw new Error('inbound not recovered');
      vi.mocked(streamText).mockClear();
      const send = vi.fn(async () => true);
      await processChannelMessage({
        channelType: 'discord',
        botUser: await readSender(),
        work: recovered,
        signal: new AbortController().signal,
        sendReply: send,
      });
      const origin = {
        conversationId: expect.any(String),
        requestIdentity: prompt.messageId,
        replyChannel: {
          kind: 'bot',
          platform: 'discord',
          identityId: sender.id,
          chatId: prompt.chatId,
        },
      };
      expect(run).toHaveBeenLastCalledWith(
        expect.objectContaining({
          agent: expect.objectContaining({ id: own }),
          approval: expect.objectContaining({ ...origin, openConversation: expect.any(Function) }),
          channel: expect.objectContaining({
            origin: {
              conversationId: expect.any(String),
              messageId: prompt.messageId,
              replyChannel: origin.replyChannel,
            },
          }),
        }),
      );
      expect(streamText).not.toHaveBeenCalled();
      expect(send).toHaveBeenCalledExactlyOnceWith('an answer', owner);
      expect(await balanceOf(owner)).toEqual({ free: 99, paid: 0 });
      expect(await (await put(null)).json()).toEqual({ agentIds: [null] });
      expect((await readSender()).answeringAgentId).toBeNull();
      for (const [id, scope] of [
        [own, 'channel'],
        [offline, 'dm'],
      ] as const) {
        const codeHash = `${SUITE}-link-${scope}`;
        await createChannelBindingCode(db, {
          codeHash,
          agentId: id,
          ownerOxyUserId: owner,
          expiresAt: new Date(Date.now() + 60_000),
        });
        const result = await redeemChannelBindingCode(db, {
          platform: 'discord',
          scope,
          targetId: `${SUITE}-${scope}`,
          codeHash,
          ownerOxyUserId: owner,
          defaultBotUserId: sender.id,
        });
        expect(result).toBe(scope === 'channel' ? 'linked' : 'invalid');
        expect((await readSender()).answeringAgentId).toBe(own);
      }
      expect((await put(own)).status).toBe(200);
      await db.update(agents).set({ ownerOxyAccountId: other }).where(eq(agents.id, own));
      expect(await resolveSharedBotGemie(db, 'discord', message, await readSender())).toMatchObject(
        { agent: { id: ALIA_GEMIE_ID } },
      );
    } finally {
      await new Promise<void>((resolve) => server.close(() => resolve()));
      await db.delete(bots).where(eq(bots.id, bot.id));
    }
  });

  it('gives unlinked senders a link in private without starting inference or loading tools', async () => {
    vi.mocked(streamText).mockClear();
    vi.mocked(ToolPipeline.forUser).mockClear();
    const user = { ...linkedBotUser('unverified'), isLinked: false, oxyUserId: null };
    const send = await answerSystemBot(user);
    expect(send).toHaveBeenCalledExactlyOnceWith(
      expect.stringContaining('please link your account'),
      null,
    );
    expect(streamText).not.toHaveBeenCalled();
    expect(ToolPipeline.forUser).not.toHaveBeenCalled();
  });

  it('charges the turn when it answers', async () => {
    const userId = await account(100, 0);

    await answerSystemBot(linkedBotUser(userId));
    expect(ToolPipeline.forUser).toHaveBeenLastCalledWith(
      expect.objectContaining({
        agent: expect.objectContaining({ id: ALIA_GEMIE_ID }),
        actsForPerson: true,
      }),
    );

    // The positive control. 20 tokens settles at the 1-credit minimum, which is
    // exactly what was reserved — so a handler that refunded unconditionally
    // would fail here and pass everything below.
    expect(await balanceOf(userId)).toEqual({ free: 99, paid: 0 });
  });

  it('gives the credit back when NO MODEL can be resolved', async () => {
    const userId = await account(100, 0);
    vi.mocked(resolveStoredModel).mockRejectedValueOnce(new Error('no model'));

    await answerSystemBot(linkedBotUser(userId));

    expect(await balanceOf(userId)).toEqual({ free: 100, paid: 0 });
  });

  it('gives the credit back when the model call THROWS', async () => {
    const userId = await account(100, 0);
    vi.mocked(streamText).mockImplementationOnce(() => {
      throw new Error('every provider is down');
    });

    await expect(answerSystemBot(linkedBotUser(userId))).rejects.toThrow('every provider is down');

    expect(await balanceOf(userId)).toEqual({ free: 100, paid: 0 });
  });

  it('gives a paid-funded credit back to the PAID balance', async () => {
    const userId = await account(0, 100);
    vi.mocked(resolveStoredModel).mockRejectedValueOnce(new Error('no model'));

    await answerSystemBot(linkedBotUser(userId));

    expect(await balanceOf(userId)).toEqual({ free: 0, paid: 100 });
  });
});

describe('a gemie’s own Telegram bot', () => {
  it("charges the OWNER's turn when it answers", async () => {
    const ownerId = await account(100, 0);

    await answerGemieTelegramMessage(await gemieBot(ownerId), botMessage).catch(() => null);

    expect(await balanceOf(ownerId)).toEqual({ free: 99, paid: 0 });
  });

  it("gives the OWNER's credit back when NO MODEL can be resolved", async () => {
    const ownerId = await account(100, 0);
    vi.mocked(resolveStoredModel).mockRejectedValueOnce(new Error('no model'));

    await answerGemieTelegramMessage(await gemieBot(ownerId), botMessage).catch(() => null);

    expect(await balanceOf(ownerId)).toEqual({ free: 100, paid: 0 });
  });

  it("gives the OWNER's credit back when the model call THROWS", async () => {
    const ownerId = await account(100, 0);
    vi.mocked(generateText).mockRejectedValueOnce(new Error('every provider is down'));

    await answerGemieTelegramMessage(await gemieBot(ownerId), botMessage).catch(() => null);

    expect(await balanceOf(ownerId)).toEqual({ free: 100, paid: 0 });
  });
});

/**
 * Who pays for an agent-bot turn: `reserveAgentTurn`, wired.
 *
 * Every case reads BOTH balances — the agent's and the owner's — and names the
 * one that must not have moved, for the reason `turn-funding.pgdb.test.ts`
 * gives: a double debit looks exactly like the right answer from either side
 * alone.
 */
describe("a gemie’s own Telegram bot — who pays for the gemie's turn", () => {
  async function rowExists(id: string): Promise<boolean> {
    const [row] = await db.select().from(userCredits).where(eq(userCredits.id, id));
    return row !== undefined;
  }

  it('charges the AGENT when its own (owner-funded) balance covers it, and leaves the owner alone', async () => {
    const ownerId = await account(100, 0);
    const agentAccountId = await account(0, 20);

    await answerGemieTelegramMessage(await gemieBot(ownerId, { agentAccountId }), botMessage).catch(
      () => null,
    );

    expect(await balanceOf(agentAccountId)).toEqual({ free: 0, paid: 19 });
    expect(await balanceOf(ownerId)).toEqual({ free: 100, paid: 0 });
  });

  it("gives the AGENT's credit back, not the owner's, when the model call throws", async () => {
    const ownerId = await account(100, 0);
    const agentAccountId = await account(0, 20);
    vi.mocked(generateText).mockRejectedValueOnce(new Error('every provider is down'));

    await answerGemieTelegramMessage(await gemieBot(ownerId, { agentAccountId }), botMessage).catch(
      () => null,
    );

    expect(await balanceOf(agentAccountId)).toEqual({ free: 0, paid: 20 });
    expect(await balanceOf(ownerId)).toEqual({ free: 100, paid: 0 });
  });

  it('falls to the OWNER when the agent has no balance and the owner consented — and never provisions the agent', async () => {
    const ownerId = await account(100, 0);
    const agentAccountId = `${SUITE}-unfunded-agent-${seq++}`;

    await answerGemieTelegramMessage(
      await gemieBot(ownerId, { agentAccountId, ownerPaysAgentTurns: true }),
      botMessage,
    ).catch(() => null);

    expect(await balanceOf(ownerId)).toEqual({ free: 99, paid: 0 });
    // The free-credit farm stays shut: running a turn gave the agent no row.
    expect(await rowExists(agentAccountId)).toBe(false);
  });

  it('refuses, charging NOBODY and calling no model, when the owner has not consented', async () => {
    const ownerId = await account(100, 0);
    const agentAccountId = await account(0, 0);
    vi.mocked(generateText).mockClear();

    const { reply: text } = await answerGemieTelegramMessage(
      await gemieBot(ownerId, { agentAccountId, ownerPaysAgentTurns: false }),
      botMessage,
    );

    expect(await balanceOf(ownerId)).toEqual({ free: 100, paid: 0 });
    expect(await balanceOf(agentAccountId)).toEqual({ free: 0, paid: 0 });
    expect(generateText).not.toHaveBeenCalled();
    // The stranger is told it is a PERMISSION, not a balance.
    expect(text).toContain('has not allowed it to use their credits');
    expect(text).not.toContain('out of credits');
  });

  it('refuses with the out-of-credits message when neither balance covers it', async () => {
    const ownerId = await account(0, 0);
    vi.mocked(generateText).mockClear();

    const { reply: text } = await answerGemieTelegramMessage(
      await gemieBot(ownerId, { ownerPaysAgentTurns: true }),
      botMessage,
    );

    expect(await balanceOf(ownerId)).toEqual({ free: 0, paid: 0 });
    expect(generateText).not.toHaveBeenCalled();
    expect(text).toContain('out of credits');
  });
});

describe('what a gemie bot’s conversation keeps of a message', () => {
  it('shows a stranger’s sticker to the gemie, keeps it in words only, and follows an edit without answering', async () => {
    const ownerId = await account(100, 0);
    const bot = await gemieBot(ownerId);
    const sticker: GemieTelegramBotMessage = {
      ...botMessage,
      messageId: '77',
      message: {
        text: '',
        media: [
          {
            kind: 'sticker',
            emoji: '😂',
            setName: 'HappyCats',
            file: { mime: 'image/webp', data: Buffer.from('webp').toString('base64') },
          },
        ],
      },
    };
    vi.mocked(generateText).mockClear();

    const answer = await answerGemieTelegramMessage(bot, sticker);

    expect(answer.reply).toBe('an answer');
    const stored = await db
      .select({ role: messages.role, content: messages.content })
      .from(messages)
      .where(eq(messages.oxyUserId, ownerId))
      // In the order they were kept: the message when it arrived, then the answer.
      .orderBy(asc(messages.seq));
    // A third party's media is never stored as the bot person's file: the person's authority is
    // for their own turns (`docs/integrations.mdx`), so the conversation keeps its words.
    expect(storeChannelMedia).not.toHaveBeenCalled();
    expect(stored).toEqual([
      {
        role: 'user',
        content: [{ type: 'text', text: '[Sticker 😂 from the set "HappyCats"]' }],
      },
      { role: 'assistant', content: 'an answer' },
    ]);
    // The gemie saw the sticker itself.
    const [call] = vi.mocked(generateText).mock.calls;
    const sent = (call?.[0] as { messages: Array<{ content: unknown }> }).messages.at(-1);
    expect(sent?.content).toEqual([
      { type: 'text', text: '[Sticker 😂 from the set "HappyCats"]' },
      { type: 'image', image: expect.any(Uint8Array), mediaType: 'image/webp' },
    ]);

    vi.mocked(generateText).mockClear();
    const edit = await answerGemieTelegramMessage(bot, {
      ...sticker,
      message: { text: 'jaja', media: [{ kind: 'sticker', emoji: '😂', setName: 'HappyCats' }] },
      edited: true,
    });
    expect(edit).toEqual({ reply: null });
    expect(generateText).not.toHaveBeenCalled();
    const [edited] = await db
      .select({ content: messages.content })
      .from(messages)
      .where(and(eq(messages.oxyUserId, ownerId), eq(messages.role, 'user')));
    expect(edited?.content).toEqual([
      { type: 'text', text: '[Sticker 😂 from the set "HappyCats"]\njaja' },
    ]);
  });
});

describe('a message’s turn on a gemie bot runs once, whatever is retried', () => {
  it('a retry while it runs waits for it, and one after it gets the same answer', async () => {
    const ownerId = await account(100, 0);
    const bot = await gemieBot(ownerId);
    const message: GemieTelegramBotMessage = { ...botMessage, messageId: '501' };
    let release: () => void = () => {};
    const gate = new Promise<void>((resolve) => {
      release = resolve;
    });
    vi.mocked(generateText).mockClear();
    vi.mocked(generateText).mockImplementationOnce(async () => {
      await gate;
      return {
        text: 'the only answer',
        usage: { inputTokens: 10, outputTokens: 10 },
        steps: [{ toolResults: [] }],
      } as never;
    });

    // The first attempt runs; the integrations process gave up on it and retries meanwhile.
    const first = answerGemieTelegramMessage(bot, message);
    await new Promise((resolve) => setTimeout(resolve, 200));
    const retry = answerGemieTelegramMessage(bot, message);
    await new Promise((resolve) => setTimeout(resolve, 200));
    release();

    expect(await first).toMatchObject({ reply: 'the only answer' });
    expect(await retry).toMatchObject({ reply: 'the only answer' });
    // A later retry (its answer never reached Telegram) gets it again, without another turn.
    expect(await answerGemieTelegramMessage(bot, message)).toMatchObject({
      reply: 'the only answer',
    });
    expect(generateText).toHaveBeenCalledTimes(1);
    // One turn charged, and one exchange kept.
    expect(await balanceOf(ownerId)).toEqual({ free: 99, paid: 0 });
    const kept = await db
      .select({ role: messages.role })
      .from(messages)
      .where(eq(messages.oxyUserId, ownerId));
    expect(kept.map((row) => row.role).sort()).toEqual(['assistant', 'user']);
  });

  it('a turn that failed keeps its apology, so a retry says it rather than run it again', async () => {
    const ownerId = await account(100, 0);
    const bot = await gemieBot(ownerId);
    const message: GemieTelegramBotMessage = { ...botMessage, messageId: '502' };
    vi.mocked(generateText).mockClear();
    vi.mocked(generateText).mockRejectedValueOnce(new Error('No available route'));
    await expect(answerGemieTelegramMessage(bot, message)).rejects.toThrow('No available route');
    expect(await answerGemieTelegramMessage(bot, message)).toEqual({
      reply: 'Sorry, something went wrong. Please try again.',
    });
    expect(generateText).toHaveBeenCalledTimes(1);
  });
});

describe('a gemie bot’s person sends media: kept at once, and read on the turn without failing it', () => {
  it('a sticker, a photo and a voice note reach the conversation the moment they arrive', async () => {
    const ownerId = await account(100, 0);
    const bot: GemieBotRow = {
      ...(await gemieBot(ownerId)),
      linkedTelegramUserId: 'tg-1',
    };
    let n = 0;
    vi.mocked(storeChannelMedia).mockImplementation(async () => `kept-${(n += 1)}`);
    const b64 = (bytes: number[]) => Buffer.from(bytes).toString('base64');
    const answer = await answerGemieTelegramMessage(bot, {
      ...botMessage,
      messageId: '901',
      message: {
        text: '',
        media: [
          { kind: 'sticker', emoji: '😂', file: { mime: 'image/webp', data: b64([1, 2, 3]) } },
          { kind: 'photo', file: { mime: 'image/jpeg', data: b64([0xff, 0xd8, 0xff]) } },
          { kind: 'voice', durationSeconds: 4, file: { mime: 'audio/ogg', data: b64([79, 103]) } },
        ],
      },
    });

    // The person's own turn, run by the chat route: what it carries is what the app will show.
    expect(answer.personTurn?.content).toEqual([
      expect.objectContaining({
        type: 'file',
        file: expect.objectContaining({ file_id: 'kept-1', kind: 'sticker' }),
      }),
      expect.objectContaining({
        type: 'file',
        file: expect.objectContaining({ file_id: 'kept-2', kind: 'photo' }),
      }),
      expect.objectContaining({
        type: 'file',
        file: expect.objectContaining({
          file_id: 'kept-3',
          kind: 'voice',
          transcript: 'hola, ¿quedamos mañana?',
        }),
      }),
    ]);
    // Kept before any answer, so the app shows it at once.
    const kept = await db
      .select({ role: messages.role, content: messages.content, id: messages.clientMessageId })
      .from(messages)
      .where(eq(messages.oxyUserId, ownerId));
    expect(kept).toEqual([
      { role: 'user', content: answer.personTurn?.content, id: 'telegram:chat-1:901' },
    ]);

    // The chat route reads each file as a channel's: none can fail the turn (Oxy cannot answer
    // here, so each is said in words).
    const { filePartsOf, resolveFileParts } = await import('../../lib/files/person-files.js');
    const resolved = await resolveFileParts(
      filePartsOf([{ role: 'user', content: answer.personTurn?.content as never }]),
      {
        personAccountId: ownerId,
        ownSession: false,
        modelAcceptsFiles: false,
        channel: true,
      },
    );
    expect(resolved.get('kept-1')).toEqual([
      { type: 'text', text: '[Sticker 😂; it could not be opened]' },
    ]);
    expect(resolved.get('kept-3')).toEqual([
      { type: 'text', text: '[Voice note, 0:04. It says: hola, ¿quedamos mañana?]' },
    ]);
    vi.mocked(storeChannelMedia).mockImplementation(async () => 'oxy-file-1');
  });
});
