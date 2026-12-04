/**
 * `/agents/external/*` for the `chatgpt` kind (ADR 0047). The rules under test: with the switch off
 * the kind does not exist (no code, no redeem, nothing listed, no consent); redeeming makes a link
 * and NO gemie, records the consent the daemon accepted and replaces the previous computer; the
 * consent toggle is the owner's, records the wording and tells the daemon; a ChatGPT link is not
 * reachable through the gemie routes.
 */
import type { Server } from 'node:http';
import express from 'express';
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { CHATGPT_CONSENT_VERSION } from '../../../domain/external-agent.js';
import { resetLocalWindows } from '../../../lib/sliding-window-limiter.js';

const state = vi.hoisted(() => ({
  userId: 'owner-1',
  online: new Set<string>(),
  tx: { tx: true },
  createPairing: vi.fn(),
  redeemPairing: vi.fn(),
  findLink: vi.fn(),
  createAgent: vi.fn(),
  deleteAgent: vi.fn(),
  createLink: vi.fn(),
  revoke: vi.fn(),
  revokeChatgpt: vi.fn(),
  setConsent: vi.fn(),
  disconnect: vi.fn(),
  pushConsent: vi.fn(),
  links: vi.fn(),
}));

vi.mock('../../../middleware/auth.js', () => ({
  authenticateToken: (req: express.Request, _res: express.Response, next: express.NextFunction) => {
    Object.assign(req, { user: { id: state.userId }, accessToken: 'TOKEN' });
    next();
  },
}));
vi.mock('../../../db/index.js', () => ({
  getDb: () => ({ transaction: (run: (tx: unknown) => Promise<unknown>) => run(state.tx) }),
}));
vi.mock('../../../db/agents/agentRepository.js', () => ({
  createAgent: state.createAgent,
  deleteAgent: state.deleteAgent,
  findAgentById: vi.fn(),
}));
vi.mock('../../../db/agents/externalAgentRepository.js', () => ({
  createPairing: state.createPairing,
  redeemPairing: state.redeemPairing,
  findExternalLink: state.findLink,
  replaceExternalLinkCredential: vi.fn(),
  createExternalLink: state.createLink,
  revokeExternalLink: state.revoke,
  revokeChatgptLinksOf: state.revokeChatgpt,
  setChatgptConsent: state.setConsent,
  openExternalSession: vi.fn(),
  recentExternalFolders: vi.fn(),
  listExternalLinks: state.links,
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
          at: link.consentRevokedAt ?? link.consentAt,
        },
}));
vi.mock('../../../db/agents/externalEgressRepository.js', async () => ({
  ...(await import('../../../lib/external-agents/__tests__/egress-repository.fake.js'))
    .fakeEgressRepository,
}));
vi.mock('../../../lib/external-agents/relay.js', () => ({
  externalEgressReadiness: async () => ({ online: false, allowed: false }),
  refreshExternalEgress: vi.fn(),
  isExternalAgentReachable: async (id: string) => state.online.has(id),
  disconnectExternalAgent: state.disconnect,
  pushChatgptConsent: state.pushConsent,
  listExternalAgentSessions: vi.fn(),
  answerExternalApproval: vi.fn(),
  ExternalAgentOfflineError: class ExternalAgentOfflineError extends Error {},
}));
vi.mock('../../../lib/realtime/account.js', () => ({ publishGemieChanged: vi.fn() }));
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
  const address = server.address();
  base = `http://127.0.0.1:${typeof address === 'object' && address ? address.port : 0}`;
});
afterAll(() => new Promise<void>((resolve) => server.close(() => resolve())));

const CODE = 'ABCD-EFGH-JKMN-PQRS';
const CONSENT = { version: CHATGPT_CONSENT_VERSION };
const consentAt = new Date('2026-12-03T10:00:00Z');

beforeEach(() => {
  vi.clearAllMocks();
  vi.stubEnv('GEMIES_CHATGPT_RELAY_ENABLED', 'true');
  resetLocalWindows();
  state.userId = 'owner-1';
  state.online.clear();
  state.redeemPairing.mockResolvedValue({ ownerOxyUserId: 'owner-1', agentId: null });
  state.revokeChatgpt.mockResolvedValue([]);
  state.revoke.mockResolvedValue(true);
  state.findLink.mockResolvedValue({
    agentId: 'gpt-1',
    ownerOxyUserId: 'owner-1',
    cli: 'chatgpt',
  });
  state.links.mockResolvedValue([
    {
      agentId: 'gpt-1',
      cli: 'chatgpt',
      hostName: 'laptop',
      machineId: null,
      createdAt: 'x',
      lastConnectedAt: null,
      consentVersion: CHATGPT_CONSENT_VERSION,
      consentAt,
      consentRevokedAt: null,
    },
    { agentId: 'a1', cli: 'codex', hostName: 'laptop', machineId: null, createdAt: 'x' },
  ]);
});

const send = (method: string, path: string, body?: unknown) =>
  fetch(`${base}/agents/external${path}`, {
    method,
    headers: { 'content-type': 'application/json' },
    ...(body === undefined ? {} : { body: JSON.stringify(body) }),
  });

describe('with the switch off', () => {
  beforeEach(() => vi.stubEnv('GEMIES_CHATGPT_RELAY_ENABLED', 'false'));

  it('mints no code for the kind, and a coding code still works', async () => {
    expect((await send('POST', '/pair', { kind: 'chatgpt' })).status).toBe(404);
    expect(state.createPairing).not.toHaveBeenCalled();
    expect((await send('POST', '/pair', {})).status).toBe(201);
  });

  it('redeems nothing, and leaves the code unspent', async () => {
    const response = await send('POST', '/redeem', {
      code: CODE,
      cli: 'chatgpt',
      hostName: 'laptop',
      consent: CONSENT,
    });
    expect(response.status).toBe(404);
    expect(state.redeemPairing).not.toHaveBeenCalled();
    expect(state.createLink).not.toHaveBeenCalled();
  });

  it('hides the connection from the list and says the kind is off', async () => {
    const body = (await (await send('GET', '')).json()) as {
      agents: { cli: string }[];
      chatgptRelay: { enabled: boolean };
    };
    expect(body.chatgptRelay).toEqual({ enabled: false });
    expect(body.agents.map((a) => a.cli)).toEqual(['codex']);
  });

  it('refuses the consent toggle', async () => {
    expect((await send('PUT', '/gpt-1/consent', { active: true })).status).toBe(404);
    expect(state.setConsent).not.toHaveBeenCalled();
  });
});

describe('POST /agents/external/pair for chatgpt', () => {
  it('mints a code and the one-line command, never a reconnect', async () => {
    const response = await send('POST', '/pair', { kind: 'chatgpt' });
    expect(response.status).toBe(201);
    const body = (await response.json()) as { code: string; prompt: string };
    expect(body.prompt).toBe(`npx -y @gemies/cli@latest connect ${body.code} --cli chatgpt`);
    expect((await send('POST', '/pair', { kind: 'chatgpt', agentId: 'gpt-1' })).status).toBe(404);
  });
});

describe('POST /agents/external/redeem for chatgpt', () => {
  const redeem = (over: Record<string, unknown> = {}) =>
    send('POST', '/redeem', {
      code: CODE,
      cli: 'chatgpt',
      hostName: 'laptop',
      consent: CONSENT,
      ...over,
    });

  it('makes a link with the consent and NO gemie, and answers who it is for', async () => {
    const response = await redeem();
    expect(response.status).toBe(201);
    const body = (await response.json()) as Record<string, unknown>;
    expect(body).toMatchObject({
      cli: 'chatgpt',
      name: 'ChatGPT (your computer)',
      ownerUserId: 'owner-1',
      consent: { active: true, version: CHATGPT_CONSENT_VERSION },
    });
    expect(body.credential).toMatch(/^gxa_/);
    expect(state.createAgent).not.toHaveBeenCalled();
    const link = state.createLink.mock.calls[0][1] as Record<string, unknown>;
    expect(link).toMatchObject({
      cli: 'chatgpt',
      ownerOxyUserId: 'owner-1',
      consentVersion: CHATGPT_CONSENT_VERSION,
    });
    expect(link.credentialHash).toMatch(/^[0-9a-f]{64}$/);
    expect(JSON.stringify(link)).not.toContain(body.credential as string);
  });

  it('cuts off the computer it replaces', async () => {
    state.revokeChatgpt.mockResolvedValue(['old-link']);
    await redeem();
    expect(state.disconnect).toHaveBeenCalledWith('old-link', { reason: 'revoked' });
  });

  it('needs the consent, in the wording this Gemies knows, before it spends the code', async () => {
    expect((await redeem({ consent: undefined })).status).toBe(400);
    expect((await redeem({ consent: { version: 'older' } })).status).toBe(400);
    expect(state.redeemPairing).not.toHaveBeenCalled();
  });

  it('refuses a code that is unusable, or one that reconnects a coding agent', async () => {
    state.redeemPairing.mockResolvedValue(null);
    expect((await redeem()).status).toBe(400);
    state.redeemPairing.mockResolvedValue({ ownerOxyUserId: 'owner-1', agentId: 'agent-9' });
    expect((await redeem()).status).toBe(400);
    expect(state.createLink).not.toHaveBeenCalled();
  });

  it('is never part of a machine of coding CLIs, and a coding redeem takes no consent', async () => {
    expect(
      (
        await send('POST', '/redeem', {
          code: CODE,
          clis: ['codex', 'chatgpt'],
          hostName: 'laptop',
        })
      ).status,
    ).toBe(400);
    expect(
      (
        await send('POST', '/redeem', {
          code: CODE,
          cli: 'codex',
          hostName: 'laptop',
          consent: CONSENT,
        })
      ).status,
    ).toBe(400);
  });
});

describe('GET /agents/external', () => {
  it('lists the connection with its consent and presence when the switch is on', async () => {
    state.online.add('gpt-1');
    const body = (await (await send('GET', '')).json()) as {
      agents: Record<string, unknown>[];
      chatgptRelay: { enabled: boolean };
    };
    expect(body.chatgptRelay).toEqual({ enabled: true });
    expect(body.agents[0]).toMatchObject({
      agentId: 'gpt-1',
      cli: 'chatgpt',
      online: true,
      consent: { active: true, version: CHATGPT_CONSENT_VERSION },
    });
    expect(body.agents[1]).not.toHaveProperty('consent');
  });
});

describe('PUT /agents/external/:agentId/consent', () => {
  it('records the owner’s choice and tells the daemon at once', async () => {
    state.setConsent.mockResolvedValue({
      active: false,
      version: CHATGPT_CONSENT_VERSION,
      at: consentAt,
    });
    const response = await send('PUT', '/gpt-1/consent', { active: false });
    expect(response.status).toBe(200);
    expect(state.setConsent.mock.calls[0][1]).toMatchObject({
      ownerOxyUserId: 'owner-1',
      agentId: 'gpt-1',
      active: false,
      version: CHATGPT_CONSENT_VERSION,
    });
    expect(state.pushConsent).toHaveBeenCalledWith('gpt-1', {
      active: false,
      version: CHATGPT_CONSENT_VERSION,
    });
  });

  it('is 404 for a link that is not the caller’s ChatGPT link, and 400 for a bad body', async () => {
    state.setConsent.mockResolvedValue(undefined);
    expect((await send('PUT', '/gpt-1/consent', { active: true })).status).toBe(404);
    expect(state.pushConsent).not.toHaveBeenCalled();
    expect((await send('PUT', '/gpt-1/consent', { active: 'yes' })).status).toBe(400);
  });
});

describe('a ChatGPT link is not a gemie', () => {
  it('is not found by the gemie routes (sessions, folders, terminal sessions, approvals)', async () => {
    expect(
      (await send('POST', '/gpt-1/sessions', { conversationId: 'c', cwd: '/tmp' })).status,
    ).toBe(404);
    expect((await send('GET', '/gpt-1/folders')).status).toBe(404);
    expect((await send('GET', '/gpt-1/terminal-sessions')).status).toBe(404);
    expect(
      (
        await send('POST', '/gpt-1/approvals/00000000-0000-4000-8000-000000000000', {
          decision: 'allow',
        })
      ).status,
    ).toBe(404);
  });

  it('is disconnected without deleting an agent that does not exist', async () => {
    const response = await send('DELETE', '/gpt-1');
    expect(response.status).toBe(204);
    expect(state.disconnect).toHaveBeenCalledWith('gpt-1', { reason: 'revoked' });
    expect(state.deleteAgent).not.toHaveBeenCalled();
  });
});
