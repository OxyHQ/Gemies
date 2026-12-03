import { createServer } from 'node:http';
import { OxyServices } from '@oxy.so/core';
import { DataProvider, Store } from '@oxy.so/bloom-data';
import { act, create, type ReactTestRenderer } from 'react-test-renderer';
import { expect, it, vi } from 'vitest';

const world = vi.hoisted(() => ({ oxy: null as OxyServices | null }));
vi.mock('@oxy.so/services/ui/client', () => ({
  useAppAssertion: () => ({
    getAppAssertionHeaders: async () => ({}),
    getAppAssertion: async () => null,
  }),
  useOxy: () => ({ user: null, oxyServices: world.oxy }),
}));
vi.mock('@oxy.so/bloom/toast', () => ({
  toast: { error: vi.fn(), success: vi.fn(), info: vi.fn() },
}));

import { GemieRuntimeProvider } from '../../src/runtime/config';
import { useConversationStream } from '../../src/runtime/use-conversation-stream';

Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });

/** A client and a server on a real socket, so the header on the wire is what is asserted. */
async function withTurnServer<T>(
  answer: (turnId: string, res: import('node:http').ServerResponse) => void,
  run: (ctx: {
    api: () => ReturnType<typeof useConversationStream>;
    seen: { turnId?: string; key?: string | string[] };
  }) => Promise<T>,
): Promise<T> {
  const seen: { turnId?: string; key?: string | string[] } = {};
  const server = createServer(async (req, res) => {
    let body = '';
    for await (const chunk of req) body += chunk;
    seen.turnId = JSON.parse(body).turnId;
    seen.key = req.headers['idempotency-key'];
    answer(seen.turnId as string, res);
  });
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  const address = server.address();
  if (!address || typeof address === 'string') throw new Error('Missing test address');
  const baseURL = `http://127.0.0.1:${address.port}`;
  const oxy = new OxyServices({ baseURL });
  world.oxy = oxy;
  oxy.session.setAccessToken(
    `e30.${Buffer.from(JSON.stringify({ userId: 'A', operatorId: 'operator', sessionId: 'session-A', exp: Math.floor(Date.now() / 1000) + 3600 })).toString('base64url')}.sig`,
  );
  const queries = new Store();
  let api!: ReturnType<typeof useConversationStream>;
  let renderer: ReactTestRenderer | undefined;
  function Probe() {
    api = useConversationStream({ conversationId: 'owned-conversation' });
    return null;
  }
  try {
    await act(async () => {
      renderer = create(
        <DataProvider store={queries}>
          <GemieRuntimeProvider apiUrl={baseURL} host={{}}>
            <Probe />
          </GemieRuntimeProvider>
        </DataProvider>,
      );
    });
    return await run({ api: () => api, seen });
  } finally {
    await act(async () => {
      renderer?.unmount();
    });
    void queries.close();
    oxy.dispose();
    world.oxy = null;
    server.closeAllConnections();
    await new Promise<void>((resolve) => server.close(() => resolve()));
  }
}

it('names the turn request with the turn id as its Idempotency-Key', async () => {
  await withTurnServer(
    (_turnId, res) => {
      res.writeHead(200, { 'content-type': 'text/event-stream' });
      res.end(
        `data: ${JSON.stringify({ choices: [{ index: 0, delta: { content: 'hi' }, finish_reason: 'stop' }] })}\n\ndata: [DONE]\n\n`,
      );
    },
    async ({ api, seen }) => {
      await act(async () => {
        await api().append({ role: 'user', content: 'hello' });
      });
      expect(seen.turnId).toMatch(/^[a-f0-9-]{36}$/);
      // One id for the action: the key the server dedupes on is the id the turn is named by.
      expect(seen.key).toBe(seen.turnId);
    },
  );
});

it('keeps the message and offers no Retry when the server says it already has this turn', async () => {
  await withTurnServer(
    (turnId, res) => {
      res.writeHead(200, { 'content-type': 'application/json', 'idempotency-replayed': 'true' });
      res.end(
        JSON.stringify({
          object: 'chat.turn.receipt',
          id: turnId,
          status: 'accepted',
          replayed: true,
          turn: { state: 'running' },
        }),
      );
    },
    async ({ api }) => {
      let outcome = '';
      await act(async () => {
        outcome = await api().append({ role: 'user', content: 'hello' });
      });
      // Retry would send the message a second time, so the failed turn is not retryable.
      expect(api().failedTurn).toMatchObject({ retryable: false });
      expect(api().messages.find((message) => message.role === 'user')).toMatchObject({
        content: 'hello',
      });
      // No empty assistant bubble is left drawn under a stream that will never come.
      expect(api().messages.filter((message) => message.role === 'assistant')).toHaveLength(0);
      expect(outcome).not.toBe('sent');
    },
  );
});
