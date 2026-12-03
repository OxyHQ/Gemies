import { beforeEach, describe, expect, it, vi } from 'vitest';

/**
 * A private message from a person who is out of credits: answered on the platform-funded fallback
 * with a note saying so, and the out-of-credits text only once the day's budget is spent.
 */
const runAgentTurn = vi.hoisted(() => vi.fn());
vi.mock('../../tools/agent-turn.js', () => ({ runAgentTurn }));
vi.mock('../../../db/index.js', () => ({
  getDb: () => ({ transaction: async (work: (tx: unknown) => unknown) => work({}) }),
}));
vi.mock('../../../db/integrations/botRepository.js', () => ({
  setBotUserAuthToken: vi.fn(),
  setBotUserConversation: vi.fn(),
}));
vi.mock('../../../db/integrations/channelBindingRepository.js', () => ({
  channelMemoryKey: vi.fn(),
  redeemChannelBindingCode: vi.fn(),
}));
vi.mock('../../../db/chat/conversationRepository.js', () => ({ upsertConversation: vi.fn() }));
vi.mock('../../../db/chat/messageRepository.js', () => ({
  insertMessages: vi.fn(),
  listRecentTurns: async () => [
    { role: 'user', content: 'earlier question' },
    { role: 'assistant', content: 'earlier answer' },
  ],
}));
vi.mock('../../user-credits-helpers.js', () => ({ getOrCreateUserCredits: vi.fn() }));
vi.mock('../../realtime/conversations.js', () => ({ publishConversation: vi.fn() }));
vi.mock('../channel-turn-checkpoint.js', () => ({ openChannelTurnCheckpoint: vi.fn() }));
vi.mock('../bindings.js', () => ({
  channelMessageAllowed: () => true,
  resolveSharedBotGemie: async () => ({
    agent: { id: 'agent-1', ownerOxyAccountId: 'owner-1' },
    binding: null,
    ownerOxyUserId: 'owner-1',
  }),
}));
vi.mock('../../logger.js', () => ({
  log: new Proxy({}, { get: () => ({ error: vi.fn(), info: vi.fn(), warn: vi.fn() }) }),
}));

const { processChannelMessage } = await import('../inbound-handlers.js');

const sent: string[] = [];
function deliver(isDirect = true) {
  return processChannelMessage({
    channelType: 'telegram',
    botUser: { id: 'bot-1', isLinked: true, oxyUserId: 'owner-1', conversationId: 'thread-1' },
    work: {
      message: { text: 'hello', isDirect, chatId: 'c1', platformUserId: 'p1', messageId: 'm1' },
      createdAt: new Date(),
    },
    signal: new AbortController().signal,
    sendReply: async (text: string) => {
      sent.push(text);
      return true;
    },
  } as never);
}
const outOfCredits = {
  response: '',
  tokensUsed: 0,
  creditsCharged: 0,
  failure: 'insufficient_credits',
};

beforeEach(() => {
  vi.clearAllMocks();
  sent.length = 0;
  vi.unstubAllEnvs();
});

describe('a channel message from a person who is out of credits', () => {
  it('is answered on the fallback, with tools paused, and says so', async () => {
    runAgentTurn
      .mockResolvedValueOnce(outOfCredits)
      .mockResolvedValueOnce({ response: 'Here you go.', tokensUsed: 10, creditsCharged: 0 });

    await deliver();

    expect(runAgentTurn).toHaveBeenCalledTimes(2);
    expect(runAgentTurn.mock.calls[1]?.[0]).toMatchObject({
      creditsFallback: true,
      payerOxyUserId: 'owner-1',
    });
    expect(runAgentTurn.mock.calls[1]?.[0]).not.toHaveProperty('checkpoint');
    expect(sent).toHaveLength(1);
    expect(sent[0]).toMatch(/^Here you go\./);
    expect(sent[0]).toMatch(/lighter model with tools paused/);
  });

  it('gets the out-of-credits text once the day’s budget is spent', async () => {
    runAgentTurn.mockResolvedValue(outOfCredits);

    await deliver();

    expect(runAgentTurn).toHaveBeenCalledTimes(2);
    expect(sent).toEqual([expect.stringMatching(/run out of credits/)]);
  });

  it('gets the out-of-credits text when the fallback is switched off', async () => {
    vi.stubEnv('CREDITS_FALLBACK_ENABLED', 'false');
    runAgentTurn.mockResolvedValue(outOfCredits);

    await deliver();

    expect(runAgentTurn).toHaveBeenCalledTimes(1);
    expect(sent).toEqual([expect.stringMatching(/run out of credits/)]);
  });

  it('is never lighter-served in a shared chat: only a private message is the person’s own', async () => {
    runAgentTurn.mockResolvedValue(outOfCredits);

    await deliver(false);

    expect(runAgentTurn).toHaveBeenCalledTimes(1);
  });
});
