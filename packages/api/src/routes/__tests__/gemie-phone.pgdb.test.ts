/** `/calls/phone/:gemieId`: a gemie's phone as its owner reads and sets it (docs/calls-api.md). */

import { randomUUID } from 'node:crypto';
import http from 'node:http';
import type { AddressInfo } from 'node:net';
import express from 'express';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';

vi.mock('../../lib/logger.js', () => {
  const quiet = { info: vi.fn(), warn: vi.fn(), error: vi.fn(), debug: vi.fn() };
  return { log: new Proxy({}, { get: () => quiet }) };
});
vi.mock('../../middleware/auth.js', () => ({
  authenticateToken: (req: any, res: any, next: () => void) => {
    const user = req.header('x-person');
    if (!user) return res.status(401).json({ error: 'Unauthorized' });
    req.user = { id: user };
    if (req.header('x-service')) req.serviceApp = { appId: 'an-app' };
    next();
  },
}));
const OWNER = `owner-${randomUUID()}`;
const GEMIE = `gemie-${randomUUID()}`;
vi.mock('../../lib/calls/ownership.js', () => ({
  ownsGemie: vi.fn(async (user: string, gemie: string) => user === OWNER && gemie === GEMIE),
}));
vi.mock('../../lib/plan-access.js', () => ({
  getUserEntitlements: vi.fn(async () => ({ features: {} })),
}));

const { closePostgres, connectPostgres } = await import('../../db/index.js');
const callsRouter = (await import('../calls.js')).default;

let server: http.Server;
let base: string;
beforeAll(async () => {
  if (!connectPostgres(process.env.DATABASE_URL)) throw new Error('DATABASE_URL is not set');
  const app = express();
  app.use(express.json());
  app.use('/calls', callsRouter);
  server = http.createServer(app);
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
});
afterAll(async () => {
  await new Promise((resolve) => server.close(resolve));
  await closePostgres();
});

async function call(
  method: string,
  path: string,
  who: string | null,
  body?: object,
  service = false,
) {
  const response = await fetch(`${base}/calls${path}`, {
    method,
    headers: {
      'content-type': 'application/json',
      ...(who ? { 'x-person': who } : {}),
      ...(service ? { 'x-service': '1' } : {}),
    },
    ...(body ? { body: JSON.stringify(body) } : {}),
  });
  return { status: response.status, body: (await response.json().catch(() => ({}))) as any };
}

describe('a gemie’s phone, over the API', () => {
  it('shows its owner the line, the credit, the allowance, the limit and the emergency notice', async () => {
    const { status, body } = await call('GET', `/phone/${GEMIE}`, OWNER);
    expect(status).toBe(200);
    expect(body.phone).toMatchObject({
      gemieId: GEMIE,
      line: { status: 'none', phoneNumber: null, feeWaivedByPlan: false },
      credit: { credits: 0, held: 0 },
      allowance: { includedMinutes: 0, remainingMinutes: 0 },
      spendCap: { monthlyCapCredits: null },
      emergencyCalls: { supported: false },
    });
    expect(body.phone.emergencyCalls.notice).toContain('does not support emergency calls');
  });

  it('is the owner’s alone: another person, a service and a stranger get nothing', async () => {
    expect((await call('GET', `/phone/${GEMIE}`, `other-${randomUUID()}`)).status).toBe(404);
    expect((await call('GET', `/phone/${GEMIE}`, OWNER, undefined, true)).status).toBe(403);
    expect((await call('GET', `/phone/${GEMIE}`, null)).status).toBe(401);
    expect(
      (
        await call('PUT', `/phone/${GEMIE}/spend-cap`, `other-${randomUUID()}`, {
          monthlyCapCredits: 5,
        })
      ).status,
    ).toBe(404);
    expect(
      (await call('POST', `/phone/${GEMIE}/line/cancel`, `other-${randomUUID()}`)).status,
    ).toBe(404);
  });

  it('sets, and clears, the owner’s monthly limit', async () => {
    const set = await call('PUT', `/phone/${GEMIE}/spend-cap`, OWNER, { monthlyCapCredits: 1_500 });
    expect(set.status).toBe(200);
    expect(set.body.phone.spendCap).toMatchObject({ monthlyCapCredits: 1_500, spentCredits: 0 });
    const cleared = await call('PUT', `/phone/${GEMIE}/spend-cap`, OWNER, {
      monthlyCapCredits: null,
    });
    expect(cleared.body.phone.spendCap.monthlyCapCredits).toBeNull();
    expect(
      (await call('PUT', `/phone/${GEMIE}/spend-cap`, OWNER, { monthlyCapCredits: -1 })).status,
    ).toBe(400);
    expect(
      (await call('PUT', `/phone/${GEMIE}/spend-cap`, OWNER, { monthlyCapCredits: 5, extra: 1 }))
        .status,
    ).toBe(400);
  });

  it('cancels the line at no cost (nothing to cancel is not an error)', async () => {
    const cancelled = await call('POST', `/phone/${GEMIE}/line/cancel`, OWNER);
    expect(cancelled.status).toBe(200);
    expect(cancelled.body.phone.line.status).toBe('none');
  });
});
