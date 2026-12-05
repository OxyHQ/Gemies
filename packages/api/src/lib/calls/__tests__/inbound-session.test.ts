import { describe, expect, it, vi } from 'vitest';

vi.mock('../../logger.js', () => {
  const quiet = { info: vi.fn(), warn: vi.fn(), error: vi.fn(), debug: vi.fn() };
  return { log: new Proxy({}, { get: () => quiet }) };
});

const MEMORY = { preferences: { tone: 'warm' } };
const findUserMemory = vi.fn(async () => MEMORY);
vi.mock('../../../db/memory/userMemoryRepository.js', () => ({ findUserMemory }));
vi.mock('../../agent-account.js', () => ({
  loadUnattendedTurnAgent: vi.fn(async () => ({
    kind: 'agent',
    agent: { _id: 'gemie-1', name: 'Pepe', reach: 'grants' },
  })),
}));
vi.mock('../../oxy.js', () => ({
  oxy: { users: { get: vi.fn(async () => ({ name: { full: 'Ana García', first: 'Ana' } })) } },
}));
vi.mock('../../../db/index.js', async (original) => ({
  ...(await original<typeof import('../../../db/index.js')>()),
  getDb: () => ({}),
}));
vi.mock('../../kaana/transport.js', () => ({ getKaanaClient: () => null }));
vi.mock('../../plan-access.js', () => ({
  getUserEntitlements: vi.fn(async () => ({ features: {} })),
}));
const loadConversationHistory = vi.fn(async () => [{ role: 'user', content: 'private plans' }]);
vi.mock('../../voice/turn.js', async (original) => ({
  ...(await original<typeof import('../../voice/turn.js')>()),
  loadConversationHistory,
}));
vi.mock('../../system-prompt-builder.js', () => ({
  SystemPromptBuilder: {
    buildMeasured: vi.fn(async (options: { userMemory: unknown }) => ({
      text: `CONTEXT[memory=${options.userMemory ? 'loaded' : 'none'}]`,
    })),
  },
}));

const { inboundCallInstructions, phoneEnvironment } = await import('../phone-session.js');
const { openingFor } = await import('../disclosure.js');

const INBOUND = {
  id: 'call_in',
  channel: 'own_number',
  direction: 'inbound',
  status: 'ringing',
  oxyUserId: 'owner-1',
  agentId: 'gemie-1',
  conversationId: 'c1',
  language: 'en-US',
  fromNumber: '+14155550123',
};
const opening = openingFor({
  direction: 'inbound',
  language: 'en',
  gemieName: 'Pepe',
  person: 'Ana García',
});

describe('what the gemie is told when somebody calls its number', () => {
  it('says it is an AI first, to everybody, owner or stranger', () => {
    for (const owner of [undefined, { name: 'Ana', context: 'CTX' }]) {
      const text = inboundCallInstructions({
        language: 'en-US',
        opening,
        ...(owner ? { owner } : {}),
      });
      expect(text.indexOf('Before you say anything else')).toBeGreaterThan(-1);
      expect(text.indexOf('Before you say anything else')).toBeLessThan(
        text.indexOf('## This telephone call'),
      );
      expect(text).toContain('you have reached Pepe, an AI assistant');
    }
  });

  it('gives a stranger nothing about the owner', () => {
    const text = inboundCallInstructions({ language: 'en-US', opening });
    expect(text).toContain('You do not know who is calling');
    expect(text).toContain('Nothing private about the person you work for');
    expect(text).not.toContain('Ana');
  });

  it('gives the owner their context, and no authority, because a caller ID can be spoofed', () => {
    const text = inboundCallInstructions({
      language: 'en-US',
      opening,
      owner: { name: 'Ana García', context: 'CONTEXT[memory=loaded]' },
    });
    expect(text).toContain('Caller IDs can be faked');
    expect(text).toContain('CONTEXT[memory=loaded]');
    expect(text).toMatch(
      /Make a payment, a purchase or a commitment, change any setting or account, or read out a secret/,
    );
  });
});

describe('the session of an inbound call', () => {
  const turnInput = (oxyUser: unknown) =>
    ({
      linkedAgent: { _id: 'gemie-1', name: 'Pepe', reach: 'grants' },
      oxyUser,
      userMemory: oxyUser ? MEMORY : null,
      language: 'en-US',
      hangUp: vi.fn(),
    }) as never;

  it('loads nothing of the owner for a stranger', async () => {
    findUserMemory.mockClear();
    loadConversationHistory.mockClear();
    const env = phoneEnvironment(INBOUND as never);
    const prefetched = await env.prefetch({} as never);
    expect(prefetched.userMemory).toBeNull();
    expect(await env.loadHistory('owner-1', 'c1')).toEqual([]);
    expect(findUserMemory).not.toHaveBeenCalled();
    expect(loadConversationHistory).not.toHaveBeenCalled();
    const turn = await env.buildTurn(turnInput(null));
    expect(await turn.instructions([])).not.toContain('CONTEXT[');
  });

  it('loads the owner’s memory and history when the caller ID is their verified number', async () => {
    const env = phoneEnvironment(INBOUND as never, { ownerRecognised: true });
    const prefetched = await env.prefetch({} as never);
    expect(prefetched.userMemory).toEqual(MEMORY);
    expect(await env.loadHistory('owner-1', 'c1')).toHaveLength(1);
    const turn = await env.buildTurn(turnInput({ name: { full: 'Ana García' } }));
    expect(await turn.instructions([])).toContain('CONTEXT[memory=loaded]');
  });

  it.each([false, true])(
    'has no tool but hanging up, owner recognised: %s',
    async (ownerRecognised) => {
      const env = phoneEnvironment(INBOUND as never, { ownerRecognised });
      const turn = await env.buildTurn(turnInput(null));
      expect(Object.keys(turn.tools)).toEqual(['calls']);
      expect(turn.activeToolNames()).toEqual(['calls']);
    },
  );
});
