import type { AddressInfo } from 'node:net';
import type { Server } from 'node:http';
import express, { type RequestHandler } from 'express';
import { afterAll, beforeAll, expect, it, vi } from 'vitest';

vi.mock('../../middleware/channel-auth.js', () => ({
  authenticateIntegrations: vi.fn<RequestHandler>((_req, res) => {
    res.sendStatus(401);
  }),
}));
vi.mock('../../lib/channels/accept-inbound.js', () => ({ enqueueSystemBotMessage: vi.fn() }));
vi.mock('../../lib/channels/inbound-sweep.js', () => ({ processAcceptedChannelInbound: vi.fn() }));
vi.mock('../../lib/gemie-telegram-bot.js', () => ({ answerGemieTelegramMessage: vi.fn() }));

import { authenticateIntegrations } from '../../middleware/channel-auth.js';
import channelBots from '../channel-bots.js';

let server: Server;
let base: string;

beforeAll(async () => {
  const app = express();
  app.use('/channel-bots', channelBots);
  server = await new Promise<Server>((resolve) => {
    const listening = app.listen(0, '127.0.0.1', () => resolve(listening));
  });
  base = `http://127.0.0.1:${(server.address() as AddressInfo).port}/channel-bots`;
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
  const denied = await post('bindings');
  expect(denied.status).toBe(429);
  expect(Number(denied.headers.get('retry-after'))).toBeGreaterThan(0);
  await denied.text();
  expect(authenticateIntegrations).toHaveBeenCalledTimes(61);
});
