/**
 * `GET /local-runtimes` offers the person's own ChatGPT (ADR 0047) only when it can answer: the
 * switch is on, their daemon is connected and their consent is active.
 */
import type { Server } from 'node:http';
import express from 'express';
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';

const state = vi.hoisted(() => ({ computer: null as { agentId: string } | null }));

vi.mock('../../middleware/auth.js', () => ({
  authenticateToken: (req: express.Request, _res: express.Response, next: express.NextFunction) => {
    Object.assign(req, { userId: 'user-1' });
    next();
  },
}));
vi.mock('../../lib/inference/user-runtime-bridge.js', () => ({
  listUserRuntimes: async () => [{ id: 'rt-1', label: 'Ollama', models: ['llama'] }],
  formatUserRuntimeModel: (runtime: string, model: string) => `local/${runtime}/${model}`,
}));
vi.mock('../../lib/external-agents/chatgpt.js', () => ({
  chatgptComputerOf: async () => state.computer,
}));
vi.mock('../../lib/logger.js', () => {
  const channel = () => ({ error: vi.fn(), info: vi.fn(), warn: vi.fn(), debug: vi.fn() });
  return { log: new Proxy({}, { get: channel }) };
});

const { default: router } = await import('../local-runtimes.js');

const app = express();
app.use('/local-runtimes', router);
let server: Server;
let base = '';
beforeAll(async () => {
  server = app.listen(0);
  await new Promise<void>((resolve) => server.once('listening', resolve));
  const address = server.address();
  base = `http://127.0.0.1:${typeof address === 'object' && address ? address.port : 0}`;
});
afterAll(() => new Promise<void>((resolve) => server.close(() => resolve())));
beforeEach(() => {
  state.computer = null;
});

const list = async () =>
  (await (await fetch(`${base}/local-runtimes`)).json()) as {
    runtimes: { id: string; label: string; models: { id: string }[] }[];
  };

describe('GET /local-runtimes', () => {
  it('offers the ChatGPT computer beside the person’s own runtimes when it can answer', async () => {
    state.computer = { agentId: 'gpt-1' };
    const { runtimes } = await list();
    expect(runtimes.map((r) => r.id)).toEqual(['rt-1', 'chatgpt']);
    expect(runtimes[1]).toEqual({
      id: 'chatgpt',
      label: 'ChatGPT (your computer)',
      models: [{ id: 'computer/chatgpt', name: 'ChatGPT (your computer)' }],
    });
  });

  it('offers nothing of it when it cannot (off, offline, no consent): the runtimes are as before', async () => {
    const { runtimes } = await list();
    expect(runtimes.map((r) => r.id)).toEqual(['rt-1']);
  });
});
