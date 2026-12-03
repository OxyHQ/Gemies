import { randomUUID } from 'node:crypto';
import type { AddressInfo } from 'node:net';
import type { Server } from 'node:http';
import express, { type NextFunction, type Request, type Response } from 'express';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { TEST_CHARACTER } from '../../db/__tests__/support/agent-character.js';

/** The person's own view of a gemie's memory of them, over HTTP against a REAL server. */

const state = vi.hoisted(() => ({ userId: 'nobody' }));

vi.mock('../../middleware/auth.js', () => ({
  authenticateToken: (req: Request, _res: Response, next: NextFunction) => {
    Object.assign(req, { user: { id: state.userId }, accessToken: 'token' });
    next();
  },
}));
vi.mock('../../lib/agent-account.js', () => ({
  loadAgentForActor: async () => ({ ok: false, refusal: 'agent_not_found' }),
  refusalStatus: () => 403,
  refusalMessage: () => 'no',
}));

const { closePostgres, connectPostgres, getDb } = await import('../../db/index.js');
const { createAgent } = await import('../../db/agents/agentRepository.js');
const { insertAgentMemory } = await import('../../db/agents/agentMemoryRepository.js');
const { default: memoryRouter } = await import('../agents/memory.js');

let server: Server;
let base: string;
let agentId: string;

beforeAll(async () => {
  if (!connectPostgres(process.env.DATABASE_URL)) throw new Error('No test DB');
  const agent = await createAgent(getDb(), {
    character: TEST_CHARACTER,
    identity: { source: 'oxy', oxyAccountId: randomUUID() },
    ownerOxyAccountId: randomUUID(),
    authorOxyUserId: randomUUID(),
    tagline: 'test',
    description: 'test',
    category: 'research',
  });
  agentId = agent._id;
  const app = express();
  app.use(express.json());
  app.use('/agents', memoryRouter);
  server = app.listen(0);
  base = `http://127.0.0.1:${(server.address() as AddressInfo).port}/agents/${agentId}/memory`;
});

afterAll(async () => {
  server.close();
  await closePostgres();
});

async function person() {
  const userId = `person-${randomUUID()}`;
  const row = await insertAgentMemory(getDb(), {
    agentId,
    oxyUserId: userId,
    actorOxyAccountId: agentId,
    type: 'fact',
    source: 'inferred',
    confidence: 0.5,
    sensitivity: 'health',
    content: 'Has asthma',
  });
  state.userId = userId;
  return { userId, id: row.id };
}

const call = async (method: string, path = '', body?: object) => {
  const response = await fetch(`${base}${path}`, {
    method,
    ...(body
      ? { headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) }
      : {}),
  });
  const answer = (await response.json()) as {
    memories?: unknown[];
    memory?: unknown;
    removed?: number;
  };
  return { status: response.status, body: answer };
};

describe('GET /agents/:id/memory', () => {
  it('shows the caller their records with source, validity and sensitivity', async () => {
    const mine = await person();
    const { status, body } = await call('GET');
    expect(status).toBe(200);
    expect(body.memories).toEqual([
      expect.objectContaining({
        id: mine.id,
        content: 'Has asthma',
        source: 'inferred',
        sensitivity: 'health',
        validUntil: null,
      }),
    ]);
  });

  it('is a 404 for somebody it remembers nothing about and who may not act as it', async () => {
    await person();
    state.userId = `stranger-${randomUUID()}`;
    expect((await call('GET')).status).toBe(404);
  });
});

describe('PATCH /agents/:id/memory/:memoryId', () => {
  it('makes a correction the person’s own words', async () => {
    const mine = await person();
    const { status, body } = await call('PATCH', `/${mine.id}`, {
      content: 'Had asthma as a child',
      importance: 3,
      validUntil: '2100-01-01T00:00:00Z',
      sensitivity: null,
    });
    expect(status).toBe(200);
    expect(body.memory).toMatchObject({
      id: mine.id,
      content: 'Had asthma as a child',
      source: 'user_stated',
      confidence: 1,
      importance: 3,
      sensitivity: null,
      validUntil: '2100-01-01T00:00:00.000Z',
    });
  });

  it('refuses a follow-up on a sensitive record, a past end and an unknown field', async () => {
    const mine = await person();
    const path = `/${mine.id}`;
    expect((await call('PATCH', path, { followUpAt: '2100-01-01T00:00:00Z' })).status).toBe(400);
    expect((await call('PATCH', path, { validUntil: '2000-01-01T00:00:00Z' })).status).toBe(400);
    expect((await call('PATCH', path, { source: 'user_stated' })).status).toBe(400);
  });

  it('never reaches another person’s record', async () => {
    const theirs = await person();
    await person();
    expect((await call('PATCH', `/${theirs.id}`, { importance: 1 })).status).toBe(404);
    expect((await call('DELETE', `/${theirs.id}`)).status).toBe(404);
  });
});

describe('DELETE /agents/:id/memory', () => {
  it('forgets one, or everything, and never reads a file path as everything', async () => {
    const mine = await person();
    expect((await call('DELETE', '?path=MEMORY.md')).status).toBe(400);
    expect((await call('DELETE', `/${mine.id}`)).body).toEqual({ removed: 1 });

    const again = await person();
    state.userId = again.userId;
    expect((await call('DELETE')).body).toEqual({ removed: 1 });
  });
});
