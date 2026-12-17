import type { AddressInfo } from 'node:net';
import type { Server } from 'node:http';
import express, { type ErrorRequestHandler, type RequestHandler } from 'express';
import { afterAll, afterEach, beforeAll, expect, it, vi } from 'vitest';

vi.mock('../../middleware/channel-auth.js', () => ({
  authenticateIntegrations: vi.fn<RequestHandler>((_req, res) => {
    res.sendStatus(401);
  }),
}));
vi.mock('../../lib/observability/metrics.js', () => ({ channelAdmissionLimited: vi.fn() }));
vi.mock('../../lib/channels/accept-inbound.js', () => ({ enqueueSystemBotMessage: vi.fn() }));
// A promise, as the real one returns: a bare `vi.fn()` made the route's `.catch` throw after its
// 202, and Express then destroyed the socket of every request, which the next fetch could reuse.
vi.mock('../../lib/channels/inbound-sweep.js', () => ({
  processAcceptedChannelInbound: vi.fn(async () => undefined),
}));
vi.mock('../../lib/gemie-telegram-bot.js', () => ({ answerGemieTelegramMessage: vi.fn() }));

import { log } from '../../lib/logger.js';
import { enqueueSystemBotMessage } from '../../lib/channels/accept-inbound.js';
import { channelAdmissionLimited } from '../../lib/observability/metrics.js';
import { authenticateIntegrations } from '../../middleware/channel-auth.js';
import channelBots from '../channel-bots.js';

let server: Server;
let base: string;
/** What the route threw. Express answers it by destroying the socket, so none may go unseen. */
const thrown: unknown[] = [];

beforeAll(async () => {
  const app = express();
  app.set('trust proxy', 1);
  app.use('/channel-bots', express.json(), channelBots);
  app.use(((error, _req, _res, next) => {
    thrown.push(error);
    next(error);
  }) satisfies ErrorRequestHandler);
  server = await new Promise<Server>((resolve) => {
    const listening = app.listen(0, '127.0.0.1', () => resolve(listening));
  });
  base = `http://127.0.0.1:${(server.address() as AddressInfo).port}/channel-bots`;
});

afterEach(() => {
  expect(thrown).toEqual([]);
});

afterAll(() => new Promise<void>((resolve) => server.close(() => resolve())));

it('bounds binding attempts before workload authentication with their own request budget', async () => {
  const headers = { 'Content-Type': 'application/json' };
  const post = (route: string) => fetch(`${base}/discord/${route}`, { method: 'POST', headers });
  const message = await post('messages');
  expect(message.status).toBe(401);
  expect(message.headers.get('ratelimit')).toContain('limit=600');
  await message.text();

  for (let attempt = 0; attempt < 60; attempt += 1) {
    const response = await post('bindings');
    expect(response.status).toBe(401);
    await response.text();
  }
  expect(authenticateIntegrations).toHaveBeenCalledTimes(61);
  const warn = vi.spyOn(log.webhook, 'warn');
  const denied = await post('bindings');
  expect(denied.status).toBe(429);
  expect(Number(denied.headers.get('retry-after'))).toBeGreaterThan(0);
  await denied.text();
  expect(authenticateIntegrations).toHaveBeenCalledTimes(61);
  expect(warn).toHaveBeenCalledWith(
    { route: 'bindings', channelType: 'discord' },
    'Discord request rejected by rate limit',
  );
  expect(channelAdmissionLimited).toHaveBeenCalledWith('rejected', 'discord');
  warn.mockRestore();
});

it('admits a noisy sender and an independent sender from the same proxy', async () => {
  vi.mocked(authenticateIntegrations).mockImplementation(async (_req, _res, next) => next());
  vi.mocked(enqueueSystemBotMessage).mockResolvedValue('durably-queued');
  const noisy = '100000000000000001';
  const quiet = '100000000000000002';
  const post = (sender: string, index: number) =>
    fetch(`${base}/discord/messages`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: 'Bearer fixture-workload',
        'X-Forwarded-For': '203.0.113.12',
      },
      body: JSON.stringify({
        messageId: String(100_000_000_000_000_000n + BigInt(index)),
        chatId: '100000000000000003',
        platformUserId: sender,
        text: 'message',
        isDirect: false,
        mentionsBot: true,
      }),
    });
  for (let index = 0; index < 601; index++) {
    const response = await post(noisy, index);
    expect(response.status).toBe(202);
    await response.text();
  }
  const response = await post(quiet, 601);
  expect(response.status).toBe(202);
  expect(response.headers.get('ratelimit')).toContain('remaining=599');
  expect(enqueueSystemBotMessage).toHaveBeenCalledTimes(602);
  await response.text();
});
