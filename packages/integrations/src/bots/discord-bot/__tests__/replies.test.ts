import type { Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import express, { type RequestHandler } from 'express';
import { afterAll, afterEach, beforeAll, beforeEach, expect, it, vi } from 'vitest';

vi.mock('../../../shared/internal-auth', () => ({
  requireAliaApi: vi.fn<RequestHandler>((_req, _res, next) => next()),
}));

import { discordReplyRouter } from '../replies';

const localFetch = globalThis.fetch;
const providerFetch = vi.fn<typeof fetch>();
let server: Server;
let base: string;

beforeAll(async () => {
  const app = express();
  app.use(express.json(), discordReplyRouter);
  server = await new Promise<Server>((resolve) => {
    const listening = app.listen(0, '127.0.0.1', () => resolve(listening));
  });
  base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
});

afterAll(() => new Promise<void>((resolve) => server.close(() => resolve())));

beforeEach(() => {
  providerFetch.mockReset();
  vi.stubGlobal('fetch', providerFetch);
  vi.stubEnv('DISCORD_BOT_TOKEN', 'discord-fixture-token');
  vi.stubEnv('DISCORD_BOT_ENABLED', 'true');
});

afterEach(() => {
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
});

const post = (channel: string) =>
  localFetch(`${base}/channels/${channel}/replies`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ content: 'hello', nonce: 'a'.repeat(22) }),
  });

it('posts one reply to the fixed Discord origin and forbids redirects', async () => {
  providerFetch.mockResolvedValueOnce(Response.json({ id: 'reply-1' }));
  const response = await post('123456789012345678');
  expect(response.status).toBe(200);
  expect(await response.json()).toEqual({ id: 'reply-1' });
  expect(response.headers.get('ratelimit')).toContain('limit=600');
  expect(providerFetch).toHaveBeenCalledExactlyOnceWith(
    new URL('https://discord.com/api/v10/channels/123456789012345678/messages'),
    expect.objectContaining({
      method: 'POST',
      redirect: 'error',
      body: JSON.stringify({
        content: 'hello',
        nonce: 'a'.repeat(22),
        enforce_nonce: true,
        allowed_mentions: { parse: [], replied_user: false },
      }),
    }),
  );
});

it('rejects channel values that are not Discord snowflakes before making a provider request', async () => {
  const response = await post(encodeURIComponent('123/not-a-channel'));
  expect(response.status).toBe(400);
  await response.text();
  expect(providerFetch).not.toHaveBeenCalled();
});
