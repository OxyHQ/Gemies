/**
 * Which turns may reach the person's own ChatGPT, and what they cost (ADR 0047). The request-level
 * matrix is in `request-context-model-selection.test.ts`; this is the rest of it: the rules
 * themselves, the lanes that never come through a chat request at all, who can be asked, and the
 * charge.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const repo = vi.hoisted(() => ({
  link: undefined as Record<string, unknown> | undefined,
  online: new Set<string>(),
  finalize: vi.fn(async () => ({ creditsCharged: 3 })),
}));

vi.mock('../../../db/index.js', () => ({ getDb: () => ({}) }));
vi.mock('../../../db/agents/externalAgentRepository.js', () => ({
  findChatgptLinkOf: async () => repo.link,
  chatgptConsentOf: (link: {
    consentVersion: string | null;
    consentAt: Date | null;
    consentRevokedAt: Date | null;
  }) =>
    link.consentVersion === null || link.consentAt === null
      ? null
      : {
          active: link.consentRevokedAt === null,
          version: link.consentVersion,
          at: link.consentAt,
        },
}));
vi.mock('../../external-agents/relay.js', () => ({
  isExternalAgentReachable: async (id: string) => repo.online.has(id),
}));

const { chatgptComputerOf } = await import('../../external-agents/chatgpt.js');
const { chatgptComputerUserOf, gemieMayUseComputer } = await import('../chatgpt-routing.js');
const { ModelNotFoundError } = await import('../../models/errors.js');

const COMPUTER = 'computer/chatgpt';
const turn = (over: Record<string, unknown> = {}) => ({
  user: { id: 'user-1' },
  serviceApp: undefined,
  machineCredential: undefined,
  channelContext: undefined,
  model: COMPUTER,
  deepResearch: false,
  voice: false,
  ...over,
});

beforeEach(() => {
  vi.stubEnv('GEMIES_CHATGPT_RELAY_ENABLED', 'true');
  repo.online.clear();
  repo.link = {
    agentId: 'gpt-1',
    consentVersion: 'v',
    consentAt: new Date(),
    consentRevokedAt: null,
  };
  repo.online.add('gpt-1');
});
afterEach(() => vi.unstubAllEnvs());

describe('the routing rule', () => {
  it('is the person’s own turn, selected, with the switch on', () => {
    expect(chatgptComputerUserOf(turn())).toBe('user-1');
  });

  it.each([
    ['the switch off', () => vi.stubEnv('GEMIES_CHATGPT_RELAY_ENABLED', 'false'), turn()],
    ['the switch unset', () => vi.stubEnv('GEMIES_CHATGPT_RELAY_ENABLED', ''), turn()],
    ['another model', () => undefined, turn({ model: 'high' })],
    ['no model', () => undefined, turn({ model: undefined })],
    ['no person', () => undefined, turn({ user: undefined })],
    ['an empty person', () => undefined, turn({ user: { id: '' } })],
    ['a service app', () => undefined, turn({ serviceApp: { appId: 'x' } })],
    ['a machine credential', () => undefined, turn({ machineCredential: {} })],
    ['a channel', () => undefined, turn({ channelContext: { kind: 'bot' } })],
    ['deep research', () => undefined, turn({ deepResearch: true })],
    ['voice', () => undefined, turn({ voice: true })],
  ])('is never routed for %s', (_name, setup, shape) => {
    setup();
    expect(chatgptComputerUserOf(shape)).toBeNull();
  });

  it('serves the default gemie and the person’s own, never another person’s', () => {
    const base = { userId: 'user-1' };
    expect(gemieMayUseComputer({ ...base, requestedAgentId: undefined, agentOwnerId: null })).toBe(
      true,
    );
    expect(gemieMayUseComputer({ ...base, requestedAgentId: 'a', agentOwnerId: 'user-1' })).toBe(
      true,
    );
    expect(gemieMayUseComputer({ ...base, requestedAgentId: 'a', agentOwnerId: 'other' })).toBe(
      false,
    );
    expect(gemieMayUseComputer({ ...base, requestedAgentId: 'a', agentOwnerId: null })).toBe(false);
  });
});

describe('who can be asked', () => {
  it('is the person’s connected, consenting computer', async () => {
    expect(await chatgptComputerOf('user-1')).toEqual({ agentId: 'gpt-1' });
  });

  it('is nobody with the switch off, even with a live link', async () => {
    vi.stubEnv('GEMIES_CHATGPT_RELAY_ENABLED', 'false');
    expect(await chatgptComputerOf('user-1')).toBeNull();
  });

  it('is nobody with no link, an offline daemon, or consent withdrawn', async () => {
    repo.online.clear();
    expect(await chatgptComputerOf('user-1')).toBeNull();
    repo.online.add('gpt-1');
    repo.link = { ...repo.link, consentRevokedAt: new Date() };
    expect(await chatgptComputerOf('user-1')).toBeNull();
    repo.link = { agentId: 'gpt-1', consentVersion: null, consentAt: null, consentRevokedAt: null };
    expect(await chatgptComputerOf('user-1')).toBeNull();
    repo.link = undefined;
    expect(await chatgptComputerOf('user-1')).toBeNull();
  });
});

describe('the lanes that never come through a chat request', () => {
  // Schedules, inbox wakes, nested agent turns, rooms and background calls resolve a STORED model
  // (`resolveStoredModel`) or a level: the computer's id is not a model they can resolve.
  it('cannot be resolved as a catalogue model, nor stored as a preference', async () => {
    vi.doMock('../../models/catalogue.js', () => ({
      listCatalogueModels: async () => [],
      isChatUsable: () => true,
    }));
    const { resolveModel, resolveStoredModel } = await import('../../chat-core.js');
    await expect(resolveModel(COMPUTER)).rejects.toBeInstanceOf(ModelNotFoundError);
    const stored = await resolveStoredModel(COMPUTER);
    expect(stored.modelId).toBe('auto');
    expect(stored.keyConfig.computerChatgpt).toBeUndefined();
  });

  it('is never in an agent, task or background model: only `getAIModel` of a routed turn builds it', async () => {
    const { getAIModel, resolveDefaultModel } = await import('../../chat-core.js');
    const plain = getAIModel(resolveDefaultModel(), 'agent_run');
    expect(plain.provider).toBe('kaana');
  });

  it('wraps only a turn routed to the computer, around the model it would have used', async () => {
    const { getAIModel, resolveDefaultModel } = await import('../../chat-core.js');
    const auto = resolveDefaultModel();
    const routed = getAIModel(
      {
        ...auto,
        keyConfig: {
          ...auto.keyConfig,
          computerChatgpt: {
            userId: 'user-1',
            agentId: 'gpt-1',
            state: { answeredByComputer: false, fellBack: false },
          },
        },
      },
      'chat',
    );
    expect(routed.provider).toBe('chatgpt-computer');
    expect(routed.modelId).toBe('auto');
  });
});

describe('the charge', () => {
  it('is nothing when the computer answered, so the reservation is refunded at the release point', async () => {
    vi.resetModules();
    vi.doMock('../../credits-manager.js', () => ({ finalizeCredits: repo.finalize }));
    vi.doMock('../../hooks/index.js', () => ({ runAfterChatHooks: vi.fn() }));
    vi.doMock('../../autonomy/runtime.js', () => ({ runAutonomyAfterChat: vi.fn() }));
    vi.doMock('../../notification-service.js', () => ({ sendNotification: vi.fn() }));
    vi.doMock('../../../middleware/api-key-rate-limit.js', () => ({ recordUsage: vi.fn() }));
    vi.doMock('../../credit-anomaly.js', () => ({ detectCreditAnomaly: () => null }));
    vi.doMock('../../../db/chat/conversationRepository.js', () => ({}));
    vi.doMock('../../../db/chat/messageRepository.js', () => ({}));
    vi.doMock('../../logger.js', () => {
      const channel = () => ({ error: vi.fn(), info: vi.fn(), warn: vi.fn(), debug: vi.fn() });
      return { log: new Proxy({}, { get: channel }) };
    });
    const { finalizeChatCredits } = await import('../../chat-lifecycle.js');
    const ctx = {
      userId: 'user-1',
      agentId: 'a',
      messages: [],
      modelId: 'auto',
      requestedModel: 'auto',
      reasoningEffort: null,
      creditReservation: { reservationId: 'r' },
      tokenUsage: { promptTokens: 1, completionTokens: 1, totalTokens: 2 },
      requestStartTime: 0,
      autonomyRuntime: null,
    } as never;
    const answered = (fellBack: boolean) => ({
      creditsSettled: false,
      resolved: {
        keyConfig: { computerChatgpt: { state: { answeredByComputer: true, fellBack } } },
      },
    });

    const free = answered(false);
    await finalizeChatCredits(ctx, {} as never, free);
    expect(repo.finalize).not.toHaveBeenCalled();
    expect(free.creditsSettled).toBe(false);

    // A turn that fell back to Gemies is charged like any hosted turn.
    const charged = answered(true);
    charged.resolved.keyConfig.computerChatgpt.state.answeredByComputer = false;
    await finalizeChatCredits(ctx, {} as never, charged);
    expect(repo.finalize).toHaveBeenCalledTimes(1);
  });
});
