/** Pairing for routing only, and `gemies egress on|off`: the local yes, asked in plain words. */
import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { PairedAgent } from '../../state.js';
import { EGRESS_CONSENT_VERSION, egressAllowed } from '../consent.js';

const saved = vi.hoisted(() => ({ agents: [] as PairedAgent[] }));
vi.mock('../../state.js', () => ({
  stateDir: () => '/nonexistent',
  pairedAgents: (apiBaseUrl: string) => saved.agents.filter((a) => a.apiBaseUrl === apiBaseUrl),
  rememberAgent: (agent: PairedAgent) => {
    saved.agents = [...saved.agents.filter((a) => a.agentId !== agent.agentId), agent];
  },
  egressUsageStore: () => ({ load: () => undefined, save: () => undefined }),
}));

const { egressCommand, egressDaemonOptions, pairNetwork } = await import('../setup.js');
const { createEgressLimits } = await import('../limits.js');

const API = 'https://api.example.test';
const CODE = 'ABCD-EFGH-JKMN-PQRS';
const io = (answer: string | null) => ({ print: vi.fn(), ask: async () => answer });
const codex: PairedAgent = {
  agentId: 'a1',
  name: 'Codex · desk',
  cli: 'codex',
  apiBaseUrl: API,
  credential: 'gxa_codex',
};
const redeemed = () =>
  vi.fn(
    async () =>
      new Response(
        JSON.stringify({
          agentId: 'n1',
          name: 'Network (your computer)',
          cli: 'network',
          credential: 'gxa_net',
          ownerUserId: 'user-1',
        }),
        { status: 201 },
      ),
  ) as unknown as typeof fetch;

beforeEach(() => {
  saved.agents = [];
  vi.spyOn(console, 'log').mockImplementation(() => undefined);
  vi.spyOn(console, 'error').mockImplementation(() => undefined);
});

const stateOf = (agentId: string) =>
  egressDaemonOptions(agentId, API, createEgressLimits()).local();

describe('pairing a computer only for routing', () => {
  it('asks first; anything but yes, and no terminal, redeems nothing', async () => {
    for (const answer of ['', 'n', 'maybe', null]) {
      const fetch = redeemed();
      const result = await pairNetwork({
        apiBaseUrl: API,
        code: CODE,
        hostName: 'pi',
        io: io(answer),
        fetch,
      });
      expect(result.ok).toBe(false);
      expect(fetch).not.toHaveBeenCalled();
      expect(saved.agents).toEqual([]);
    }
  });

  it('records the consent with its version and time', async () => {
    const result = await pairNetwork({
      apiBaseUrl: API,
      code: CODE,
      hostName: 'pi',
      io: io('yes'),
      fetch: redeemed(),
    });
    expect(result.ok).toBe(true);
    expect(saved.agents[0]).toMatchObject({
      cli: 'network',
      credential: 'gxa_net',
      egress: { version: EGRESS_CONSENT_VERSION, acceptedAt: expect.any(String) },
    });
    expect(stateOf('n1')).toEqual({ allowed: true });
  });
});

describe('gemies egress', () => {
  it('is off for a paired computer until asked for, and `off` takes it back', async () => {
    saved.agents = [codex];
    expect(stateOf('a1')).toEqual({ allowed: false });

    expect(await egressCommand(API, 'on', io(null))).toBe(1);
    expect(stateOf('a1')).toEqual({ allowed: false });

    expect(await egressCommand(API, 'on', io('y'))).toBe(0);
    expect(stateOf('a1')).toEqual({ allowed: true });
    expect(egressAllowed(saved.agents[0]?.egress)).toBe(true);

    expect(await egressCommand(API, 'off')).toBe(0);
    expect(stateOf('a1')).toMatchObject({ allowed: false, revokedAt: expect.any(String) });
  });

  it('asks again when the wording changed', () => {
    saved.agents = [{ ...codex, egress: { version: 'older', acceptedAt: '2026-01-01T00:00:00Z' } }];
    expect(stateOf('a1')).toEqual({ allowed: false });
  });

  it('rejects an unknown action and never asks about a ChatGPT connection', async () => {
    saved.agents = [{ ...codex, agentId: 'g1', cli: 'chatgpt' }];
    expect(await egressCommand(API, 'sideways')).toBe(1);
    expect(await egressCommand(API, 'on', io('y'))).toBe(1);
    expect(saved.agents[0]?.egress).toBeUndefined();
  });
});
