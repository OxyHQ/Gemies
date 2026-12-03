/**
 * `/agents/external/:agentId/checkpoints` (ADR 0052). The rules under test: only the agent's owner
 * reads them; reverting does not exist while its switch is off; switched on, each outcome keeps its
 * status.
 */
import type { Server } from 'node:http';
import express from 'express';
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { resetLocalWindows } from '../../../lib/sliding-window-limiter.js';

const state = vi.hoisted(() => ({
  userId: 'owner-1',
  enabled: false,
  findLink: vi.fn(),
  list: vi.fn(),
  revert: vi.fn(),
}));

vi.mock('../../../middleware/auth.js', () => ({
  authenticateToken: (req: express.Request, _res: express.Response, next: express.NextFunction) => {
    Object.assign(req, { user: { id: state.userId } });
    next();
  },
}));
vi.mock('../../../db/index.js', () => ({ getDb: () => ({}) }));
vi.mock('../../../db/agents/externalAgentRepository.js', () => ({
  findExternalLink: state.findLink,
}));
vi.mock('../../../lib/external-agents/checkpoint-config.js', () => ({
  checkpointRevertEnabled: () => state.enabled,
}));
vi.mock('../../../lib/external-agents/checkpoints.js', () => ({
  listCheckpointViews: state.list,
  revertToBefore: state.revert,
}));
vi.mock('../../../lib/external-agents/relay.js', () => ({ revertExternalCheckpoints: vi.fn() }));
vi.mock('../../../lib/logger.js', () => {
  const child = { info: vi.fn(), warn: vi.fn(), error: vi.fn(), debug: vi.fn() };
  return { log: { agents: child, general: child, rateLimit: child } };
});

const { default: router } = await import('../external-checkpoints.js');

const ID = '11111111-2222-3333-4444-555555555555';
let server: Server;
let base: string;

beforeAll(async () => {
  const app = express();
  app.use(express.json());
  app.use('/agents', router);
  server = app.listen(0);
  await new Promise<void>((resolve) => server.once('listening', () => resolve()));
  base = `http://127.0.0.1:${(server.address() as { port: number }).port}/agents/external`;
});
afterAll(() => new Promise<void>((resolve) => server.close(() => resolve())));

beforeEach(() => {
  vi.clearAllMocks();
  resetLocalWindows();
  state.userId = 'owner-1';
  state.enabled = false;
  state.findLink.mockResolvedValue({ agentId: 'a1', ownerOxyUserId: 'owner-1', cli: 'claude' });
  state.list.mockResolvedValue([]);
});

const list = () => fetch(`${base}/a1/checkpoints?conversationId=conv-1`);
const revert = (id = ID, body: unknown = { locale: 'es-ES' }) =>
  fetch(`${base}/a1/checkpoints/${id}/revert`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify(body),
  });

describe('GET checkpoints', () => {
  it('lists the owner’s, and says reverting is off', async () => {
    const res = await list();
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ revertAvailable: false, checkpoints: [] });
    expect(state.list).toHaveBeenCalledWith(expect.anything(), {
      agentId: 'a1',
      ownerOxyUserId: 'owner-1',
      conversationId: 'conv-1',
    });
  });

  it('is not found for anyone else, and needs a conversation', async () => {
    state.userId = 'somebody-else';
    expect((await list()).status).toBe(404);
    expect((await fetch(`${base}/a1/checkpoints`)).status).toBe(400);
    expect(state.list).not.toHaveBeenCalled();
  });
});

describe('POST revert', () => {
  it('does not exist while reverting is switched off', async () => {
    expect((await revert()).status).toBe(404);
    expect(state.revert).not.toHaveBeenCalled();
  });

  it.each([
    [{ status: 200, reverted: [ID], paths: ['a.txt'] }, 200, { reverted: [ID], paths: ['a.txt'] }],
    [
      { status: 409, reason: 'conflict', paths: ['a.txt'] },
      409,
      { error: 'revert_refused', reason: 'conflict', paths: ['a.txt'] },
    ],
    [{ status: 503 }, 503, { error: 'agent_unavailable' }],
    [{ status: 404 }, 404, { error: 'Not found' }],
  ])('answers %o', async (outcome, status, body) => {
    state.enabled = true;
    state.revert.mockResolvedValue(outcome);
    const res = await revert();
    expect(res.status).toBe(status);
    expect(await res.json()).toEqual(body);
    expect(state.revert.mock.calls[0]?.[0]).toEqual({
      agentId: 'a1',
      ownerOxyUserId: 'owner-1',
      checkpointId: ID,
      locale: 'es',
    });
  });

  it('refuses a malformed id and another person’s agent', async () => {
    state.enabled = true;
    expect((await revert('nope')).status).toBe(400);
    state.userId = 'somebody-else';
    expect((await revert()).status).toBe(404);
    expect(state.revert).not.toHaveBeenCalled();
  });
});
