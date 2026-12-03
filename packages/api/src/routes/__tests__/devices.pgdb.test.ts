// The mobile client and the model tool meet over the real HTTP routes and Postgres.
// Only Oxy sign-in is simulated. All names and telephone numbers are synthetic.
import express from 'express';
import { randomUUID } from 'node:crypto';
import type { Server } from 'node:http';
import { afterAll, beforeAll, expect, it, vi } from 'vitest';
import { connectPostgres, closePostgres, getDb } from '../../db/index.js';
import { buildMobileDeviceTools } from '../../lib/tools/mobile-device.js';
import devicesRouter from '../devices.js';

vi.mock('../../middleware/auth.js', () => ({
  authenticateToken: (req: express.Request, res: express.Response, next: express.NextFunction) => {
    if (req.get('Authorization') !== 'Bearer device-test') {
      res.sendStatus(401);
      return;
    }
    Object.assign(req, { user: { id: 'test-mobile-account' } });
    next();
  },
}));
let server: Server;
let origin: string;
beforeAll(async () => {
  connectPostgres(process.env.DATABASE_URL);
  const app = express().use(express.json()).use('/devices', devicesRouter);
  server = await new Promise<Server>((resolve) => {
    const s = app.listen(0, '127.0.0.1', () => resolve(s));
  });
  const address = server.address();
  if (!address || typeof address === 'string') throw Error('Missing test server address');
  origin = `http://127.0.0.1:${address.port}/devices`;
});
afterAll(async () => {
  await new Promise<void>((resolve) => server.close(() => resolve()));
  await closePostgres();
});
it('a paired agent looks up a contact through the linked phone; unlinking removes the tool', async () => {
  const agentId = randomUUID(),
    id = randomUUID(),
    key = 'ab'.repeat(32);
  async function call(method: string, path: string, body?: unknown, proof?: string) {
    return fetch(origin + path, {
      method,
      headers: {
        Authorization: 'Bearer device-test',
        'Content-Type': 'application/json',
        ...(proof ? { 'X-Gemies-Device-Key': proof } : {}),
      },
      body: body === undefined ? undefined : JSON.stringify(body),
    });
  }
  expect((await fetch(origin)).status).toEqual(401);
  expect(
    (
      await call('POST', '', {
        id,
        credential: key,
        name: 'Test',
        os: 'Test',
        model: 'Test',
        capabilities: [],
      })
    ).status,
  ).toBe(200);
  expect(
    (await call('PATCH', '/' + id, { agentIds: [agentId], capabilities: ['contacts'] })).status,
  ).toBe(401);
  expect(
    (await call('PATCH', '/' + id, { agentIds: [agentId], capabilities: ['contacts'] }, key))
      .status,
  ).toBe(200);
  const tools = await buildMobileDeviceTools(getDb(), 'test-mobile-account', agentId);
  expect(Object.keys(tools)).toEqual(['phone_contacts']);
  const run = tools.phone_contacts?.execute;
  if (!run) throw Error('Missing contacts tool');
  const waiting = run(
    { deviceId: id, input: { query: 'Example' } },
    { toolCallId: 'test-contact-search', messages: [] },
  );
  let action: { id: string; agentId: string; input: unknown } | undefined;
  await vi.waitFor(async () => {
    const res = await call('POST', `/${id}/next`, {}, key);
    const body = (await res.json()) as { action: typeof action };
    expect(body.action).toBeTruthy();
    action = body.action;
  });
  expect(action).toMatchObject({ agentId, input: { query: 'Example' } });
  const result = { contacts: [{ name: 'Example', phoneNumbers: ['5550100'] }] };
  const path = `/${id}/actions/${action?.id}/result`;
  expect((await call('POST', path, { ok: true, result }, key)).status).toBe(204);
  expect(await waiting).toEqual({ ok: true, result });
  expect((await call('POST', path, { ok: true, result }, key)).status).toBe(410);
  expect((await call('DELETE', '/' + id)).status).toBe(204);
  expect(await buildMobileDeviceTools(getDb(), 'test-mobile-account', agentId)).toEqual({});
});
