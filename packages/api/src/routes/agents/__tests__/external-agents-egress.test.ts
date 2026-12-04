/**
 * "Route traffic through this computer" over HTTP (ADR 0053): off by default for everybody, switched
 * on only with the consent wording this Gemies asks for, one computer at a time, and only ever the
 * caller's own computer.
 */
import type { Server } from 'node:http';
import express from 'express';
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { EGRESS_CONSENT_VERSION } from '../../../domain/external-agent.js';
import { egressStore } from '../../../lib/external-agents/__tests__/egress-repository.fake.js';
import { resetLocalWindows } from '../../../lib/sliding-window-limiter.js';

const link = (agentId: string, owner: string, over: Record<string, unknown> = {}) => ({
  agentId,
  ownerOxyUserId: owner,
  cli: 'codex',
  hostName: `${agentId}-host`,
  machineId: null as string | null,
  credentialHash: 'h',
  createdAt: new Date('2026-12-04T00:00:00Z'),
  lastConnectedAt: null,
  ...over,
});

const state = vi.hoisted(() => ({
  userId: 'owner-1',
  serviceApp: false,
  links: [] as Record<string, unknown>[],
  ready: new Map<string, { online: boolean; allowed: boolean }>(),
  refresh: vi.fn(),
  createLink: vi.fn(),
  createAgent: vi.fn(),
}));

vi.mock('../../../middleware/auth.js', () => ({
  authenticateToken: (req: express.Request, _res: express.Response, next: express.NextFunction) => {
    Object.assign(req, {
      user: { id: state.userId },
      ...(state.serviceApp ? { serviceApp: { appName: 'other' } } : {}),
    });
    next();
  },
}));
vi.mock('../../../db/index.js', () => ({
  getDb: () => ({ transaction: (run: (tx: unknown) => Promise<unknown>) => run({}) }),
}));
vi.mock('../../../db/agents/agentRepository.js', () => ({
  createAgent: state.createAgent,
  deleteAgent: vi.fn(),
  findAgentById: vi.fn(),
}));
vi.mock('../../../db/agents/externalAgentRepository.js', () => ({
  createPairing: vi.fn(),
  redeemPairing: async () => ({ ownerOxyUserId: 'owner-1', agentId: null }),
  createExternalLink: state.createLink,
  findExternalLink: async (_db: unknown, agentId: string) =>
    state.links.find((l) => l.agentId === agentId),
  listExternalLinks: async (_db: unknown, owner: string) =>
    state.links.filter((l) => l.ownerOxyUserId === owner),
  revokeExternalLink: async (_db: unknown, owner: string, agentId: string) => {
    const before = state.links.length;
    state.links = state.links.filter((l) => !(l.agentId === agentId && l.ownerOxyUserId === owner));
    return state.links.length < before;
  },
  chatgptConsentOf: () => null,
}));
vi.mock('../../../db/agents/externalEgressRepository.js', async () => ({
  ...(await import('../../../lib/external-agents/__tests__/egress-repository.fake.js'))
    .fakeEgressRepository,
}));
vi.mock('../../../db/agents/externalApprovalRepository.js', () => ({
  revokeAgentApprovalGrants: async () => undefined,
}));
vi.mock('../../../lib/external-agents/relay.js', () => ({
  isExternalAgentReachable: async () => false,
  externalEgressReadiness: async (agentId: string) =>
    state.ready.get(agentId) ?? { online: false, allowed: false },
  refreshExternalEgress: state.refresh,
  disconnectExternalAgent: vi.fn(),
}));
vi.mock('../../../lib/logger.js', () => {
  const child = { info: vi.fn(), warn: vi.fn(), error: vi.fn(), debug: vi.fn() };
  return { log: { agents: child, general: child, rateLimit: child } };
});

const { default: router } = await import('../external-agents.js');

const app = express();
app.use(express.json());
app.use('/agents', router);
let server: Server;
let base = '';
beforeAll(async () => {
  server = app.listen(0);
  await new Promise<void>((resolve) => server.once('listening', resolve));
  base = `http://127.0.0.1:${(server.address() as { port: number }).port}/agents/external`;
});
afterAll(() => new Promise<void>((resolve) => server.close(() => resolve())));

beforeEach(() => {
  vi.clearAllMocks();
  resetLocalWindows();
  egressStore.reset();
  state.userId = 'owner-1';
  state.serviceApp = false;
  state.ready.clear();
  state.links = [
    link('desk-codex', 'owner-1', { machineId: 'desk' }),
    link('desk-claude', 'owner-1', { machineId: 'desk', cli: 'claude' }),
    link('pi', 'owner-1', { cli: 'network' }),
    link('other-pc', 'owner-2'),
  ];
});

interface Computer {
  computerId: string;
  networkOnly: boolean;
  agentIds: string[];
  online: boolean;
  allowedOnComputer: boolean;
  egress: { active: boolean; at: string | null };
}

async function list() {
  const response = await fetch(base);
  return (await response.json()) as {
    agents: { agentId: string }[];
    computers: Computer[];
    egress: { consentVersion: string };
  };
}

const put = (computerId: string, body: unknown) =>
  fetch(`${base}/computers/${computerId}/egress`, {
    method: 'PUT',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify(body),
  });

const on = (computerId: string) =>
  put(computerId, { active: true, consentVersion: EGRESS_CONSENT_VERSION });

describe('the computers list', () => {
  it('shows each computer once, off by default', async () => {
    state.ready.set('desk-claude', { online: true, allowed: true });
    const body = await list();
    expect(body.egress.consentVersion).toBe(EGRESS_CONSENT_VERSION);
    expect(body.computers).toEqual([
      expect.objectContaining({
        computerId: 'desk',
        agentIds: ['desk-codex', 'desk-claude'],
        networkOnly: false,
        online: true,
        allowedOnComputer: true,
        egress: { active: false, at: null },
      }),
      expect.objectContaining({
        computerId: 'pi',
        networkOnly: true,
        online: false,
        egress: { active: false, at: null },
      }),
    ]);
    // A network-only computer is not a gemie: old apps must not draw it as one.
    expect(body.agents.map((agent) => agent.agentId)).toEqual(['desk-codex', 'desk-claude']);
  });
});

describe('the switch', () => {
  it('needs the consent wording to switch on', async () => {
    expect((await put('desk', { active: true })).status).toBe(400);
    expect((await put('desk', { active: true, consentVersion: 'older' })).status).toBe(400);
    expect((await list()).computers[0]?.egress.active).toBe(false);
    expect(egressStore.events).toEqual([]);
  });

  it('records consent, tells every daemon of the computer and audits it', async () => {
    const response = await on('desk');
    expect(response.status).toBe(200);
    expect(egressStore.rows.get('desk')).toMatchObject({
      ownerOxyUserId: 'owner-1',
      consentVersion: EGRESS_CONSENT_VERSION,
      consentAt: expect.any(Date),
      disabledAt: null,
    });
    expect(state.refresh.mock.calls.map(([id]) => id)).toEqual(['desk-codex', 'desk-claude']);
    expect(egressStore.events).toEqual([{ computerId: 'desk', kind: 'enabled' }]);
  });

  it('routes through one computer at a time', async () => {
    await on('desk');
    state.refresh.mockClear();
    await on('pi');
    const computers = (await list()).computers;
    expect(computers.map((c) => [c.computerId, c.egress.active])).toEqual([
      ['desk', false],
      ['pi', true],
    ]);
    expect(state.refresh.mock.calls.map(([id]) => id).sort()).toEqual([
      'desk-claude',
      'desk-codex',
      'pi',
    ]);
  });

  it('switches off at once', async () => {
    await on('desk');
    state.refresh.mockClear();
    expect((await put('desk', { active: false })).status).toBe(200);
    expect((await list()).computers[0]?.egress.active).toBe(false);
    expect(state.refresh).toHaveBeenCalledTimes(2);
    expect(egressStore.events.at(-1)).toEqual({
      computerId: 'desk',
      kind: 'disabled',
      reason: 'settings',
    });
  });

  it('is switched by the person’s own session only, never an app acting for them', async () => {
    state.serviceApp = true;
    expect((await on('desk')).status).toBe(401);
    expect(egressStore.rows.size).toBe(0);
  });

  it('is never another person’s computer’s', async () => {
    state.userId = 'owner-2';
    expect((await on('desk')).status).toBe(404);
    expect((await on('pi')).status).toBe(404);
    expect(egressStore.rows.size).toBe(0);

    state.userId = 'owner-1';
    await on('desk');
    state.userId = 'owner-2';
    expect((await put('desk', { active: false })).status).toBe(404);
    expect(egressStore.rows.get('desk')?.disabledAt).toBeNull();
    expect((await list()).computers.map((c) => c.computerId)).toEqual(['other-pc']);
  });

  it('goes off when the computer’s last connection is removed', async () => {
    await on('pi');
    expect((await fetch(`${base}/pi`, { method: 'DELETE' })).status).toBe(204);
    expect(egressStore.events.at(-1)).toEqual({
      computerId: 'pi',
      kind: 'disabled',
      reason: 'removed',
    });
  });
});

describe('pairing a computer only for routing', () => {
  it('makes a link and nothing else, with routing off', async () => {
    const response = await fetch(`${base}/redeem`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ code: 'ABCD-EFGH-JKMN-PQRS', cli: 'network', hostName: 'pi' }),
    });
    expect(response.status).toBe(201);
    expect(await response.json()).toMatchObject({ cli: 'network', ownerUserId: 'owner-1' });
    expect(state.createLink).toHaveBeenCalledOnce();
    expect(state.createAgent).not.toHaveBeenCalled();
    expect(egressStore.rows.size).toBe(0);
  });

  it('mints the one-line command, and refuses network inside a machine of CLIs', async () => {
    const paired = await fetch(`${base}/pair`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ kind: 'network' }),
    });
    const body = (await paired.json()) as { code: string; prompt: string };
    expect(body.prompt).toBe(`npx -y @gemies/cli@latest connect ${body.code} --cli network`);

    const mixed = await fetch(`${base}/redeem`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({
        code: 'ABCD-EFGH-JKMN-PQRS',
        clis: ['codex', 'network'],
        hostName: 'pi',
      }),
    });
    expect(mixed.status).toBe(400);
  });
});
