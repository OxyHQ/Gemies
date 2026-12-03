import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { PairedAgent } from '../../state.js';
import { CONSENT_VERSION, consentActive } from '../consent.js';
import { fakeFetch, json, tempStore, tokensAt } from './kit.js';

// The agent state is a real config file under the person's home: replaced by memory here.
const saved = vi.hoisted(() => ({ agents: [] as PairedAgent[] }));
vi.mock('../../state.js', () => ({
  stateDir: () => '/nonexistent',
  pairedAgents: (apiBaseUrl: string) => saved.agents.filter((a) => a.apiBaseUrl === apiBaseUrl),
  rememberAgent: (agent: PairedAgent) => {
    saved.agents = [...saved.agents.filter((a) => a.agentId !== agent.agentId), agent];
  },
}));

const { pairChatgpt, chatgptDaemonOptions, redeemChatgpt } = await import('../setup.js');

const API = 'https://api.example.test';
const REDEEMED = {
  agentId: 'agent-1',
  name: 'ChatGPT · laptop',
  cli: 'chatgpt',
  credential: 'gxa_secret',
  ownerUserId: 'user-1',
  consent: { active: true, version: CONSENT_VERSION },
};

const io = (answer: string | null) => ({ print: () => undefined, ask: async () => answer });
let made: ReturnType<typeof tempStore>;
beforeEach(() => {
  saved.agents = [];
  made = tempStore();
});
afterEach(() => made.cleanup());

const login = (ok = true) =>
  vi.fn(async ({ store }: { store: typeof made.store }) => {
    if (ok) store.saveTokens(tokensAt());
    return ok
      ? ({ ok: true, clientId: 'oaiapp_x' } as const)
      : ({ ok: false, message: 'declined' } as const);
  });

describe('pairChatgpt', () => {
  it('signs in, asks consent, then redeems with the consent version and stores owner and consent', async () => {
    const net = fakeFetch(() => json(REDEEMED, 201));
    const signIn = login();
    const result = await pairChatgpt({
      apiBaseUrl: API,
      code: 'ABCD-EFGH-JKMN-PQRS',
      hostName: 'laptop',
      model: 'gpt-mine',
      io: io('y'),
      deps: { store: made.store, login: signIn as never, fetch: net.fetch },
    });
    expect(result.ok).toBe(true);
    expect(signIn).toHaveBeenCalledOnce();
    expect(JSON.parse(net.calls[0]?.body ?? '{}')).toEqual({
      code: 'ABCD-EFGH-JKMN-PQRS',
      cli: 'chatgpt',
      hostName: 'laptop',
      consent: { version: CONSENT_VERSION },
    });
    expect(net.calls[0]?.url).toBe(`${API}/agents/external/redeem`);
    expect(saved.agents[0]).toMatchObject({
      agentId: 'agent-1',
      cli: 'chatgpt',
      credential: 'gxa_secret',
      ownerUserId: 'user-1',
      chatgpt: { model: 'gpt-mine' },
    });
    expect(consentActive(saved.agents[0]?.chatgpt?.consent)).toBe(true);
    expect(saved.agents[0]).not.toHaveProperty('cwd');
    expect(saved.agents[0]).not.toHaveProperty('write');
  });

  it('declining redeems nothing, stores nothing, and signs the fresh login out again', async () => {
    const net = fakeFetch(() => json(REDEEMED, 201));
    for (const answer of ['n', '', null]) {
      const result = await pairChatgpt({
        apiBaseUrl: API,
        code: 'CODE',
        hostName: 'h',
        io: io(answer),
        deps: { store: made.store, login: login() as never, fetch: net.fetch },
      });
      expect(result.ok).toBe(false);
      expect(made.store.signedIn()).toBe(false);
    }
    expect(net.calls).toHaveLength(0);
    expect(saved.agents).toHaveLength(0);
  });

  it('a failed sign-in stops before consent and redeeming', async () => {
    const net = fakeFetch(() => json(REDEEMED, 201));
    const ask = vi.fn(async () => 'y');
    const result = await pairChatgpt({
      apiBaseUrl: API,
      code: 'CODE',
      hostName: 'h',
      io: { print: () => undefined, ask },
      deps: { store: made.store, login: login(false) as never, fetch: net.fetch },
    });
    expect(result).toEqual({ ok: false, message: 'declined' });
    expect(ask).not.toHaveBeenCalled();
    expect(net.calls).toHaveLength(0);
  });

  it('skips the sign-in when already signed in, but still asks consent for a new code', async () => {
    made.store.saveTokens(tokensAt());
    const signIn = login();
    const ask = vi.fn(async () => 'yes');
    const net = fakeFetch(() => json(REDEEMED, 201));
    await pairChatgpt({
      apiBaseUrl: API,
      code: 'CODE',
      hostName: 'h',
      io: { print: () => undefined, ask },
      deps: { store: made.store, login: signIn as never, fetch: net.fetch },
    });
    expect(signIn).not.toHaveBeenCalled();
    expect(ask).toHaveBeenCalledOnce();
  });

  it('without a code and without a paired agent, says how to get one', async () => {
    const result = await pairChatgpt({
      apiBaseUrl: API,
      hostName: 'h',
      io: io('y'),
      deps: { store: made.store },
    });
    expect(result).toMatchObject({
      ok: false,
      message: expect.stringContaining('Create a code in Gemies'),
    });
  });
});

describe('redeemChatgpt', () => {
  it('maps a refused code, a rate limit and an unexpected answer to a message', async () => {
    const run = (status: number, body: unknown = {}) =>
      redeemChatgpt({
        apiBaseUrl: API,
        code: 'c',
        hostName: 'h',
        fetch: fakeFetch(() => json(body, status)).fetch,
      });
    expect(await run(400)).toMatch(/invalid, expired or already used/);
    expect(await run(404)).toMatch(/switched off/);
    expect(await run(429)).toMatch(/Too many attempts/);
    expect(await run(500)).toMatch(/HTTP 500/);
    expect(await run(201, { agentId: 'a' })).toMatch(/Update `@gemies\/cli`/);
  });
});

describe('chatgptDaemonOptions', () => {
  it('re-reads consent and owner from the stored agent every time, so a revoke lands at once', () => {
    const agent: PairedAgent = {
      agentId: 'agent-1',
      name: 'n',
      cli: 'chatgpt',
      apiBaseUrl: API,
      credential: 'c',
      ownerUserId: 'user-1',
      chatgpt: { consent: { version: CONSENT_VERSION, acceptedAt: 'now' } },
    };
    saved.agents = [agent];
    const options = chatgptDaemonOptions(agent, API, () => undefined);
    expect(options.local()).toEqual({ consentActive: true, ownerUserId: 'user-1' });
    saved.agents = [
      {
        ...agent,
        chatgpt: { consent: { version: CONSENT_VERSION, acceptedAt: 'now', revokedAt: 'later' } },
      },
    ];
    expect(options.local()).toEqual({ consentActive: false, ownerUserId: 'user-1' });
    saved.agents = [];
    expect(options.local().consentActive).toBe(false);
  });
});
