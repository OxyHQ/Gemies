import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { normalizeConfig, type SupportConfig } from '../src/config';
import { createSupportController } from '../src/controller';
import { conversation, delta, DONE, fakeApi, json, sse } from './support/fake-api';

const memory = () => {
  const data = new Map<string, string>();
  return {
    data,
    getItem: (k: string) => data.get(k) ?? null,
    setItem: (k: string, v: string) => void data.set(k, v),
  };
};

const SECRET = 'S'.repeat(43);
const staffMessage = (id: string, body: string, name: string | null = 'Ada') => ({
  id,
  senderType: 'staff',
  senderName: name,
  body,
  createdAt: '2027-01-02T10:00:00.000Z',
});

function setup(
  config: Partial<SupportConfig>,
  routes: Parameters<typeof fakeApi>[0],
  storage = memory(),
) {
  const api = fakeApi({
    'POST /support/handoff': () =>
      json({ ok: true, ticketId: 'ticket-0001', status: 'open', ticketToken: SECRET }),
    ...routes,
  });
  const controller = createSupportController(normalizeConfig({ tenantId: 'oxy', ...config }), {
    fetch: api.fetch,
    storage,
  });
  return { ...api, controller, storage };
}

beforeEach(() => vi.useFakeTimers());
afterEach(() => vi.useRealTimers());

describe('after a handoff', () => {
  it("keeps the visitor's secret, listens from the end, and shows what the team answers", async () => {
    let page = 0;
    const { controller, calls, storage } = setup(
      {},
      {
        'GET /support/tickets/ticket-0001/messages': () =>
          json(
            page++ === 0
              ? {
                  ticket: { id: 'ticket-0001', status: 'open' },
                  messages: [],
                  nextCursor: 'end-0',
                  hasMore: false,
                }
              : {
                  ticket: { id: 'ticket-0001', status: 'pending' },
                  messages: [staffMessage('m1', 'Hello, this is Ada.')],
                  nextCursor: 'end-1',
                  hasMore: false,
                },
          ),
      },
    );
    await controller.requestHandoff({ email: 'me@example.test' });
    await vi.advanceTimersByTimeAsync(0);
    expect(controller.getState().ticket).toEqual({ id: 'ticket-0001', status: 'open' });
    const first = calls.find((c) => c.url.includes('/support/tickets/'));
    // A fresh request only listens from the end: the tab already shows everything before it.
    expect(first?.url).toContain('?after=latest');
    expect(first?.headers['X-Support-Ticket-Token']).toBe(SECRET);

    controller.open();
    await vi.advanceTimersByTimeAsync(15_000);
    const state = controller.getState();
    expect(state.ticket?.status).toBe('pending');
    expect(state.messages.at(-1)).toMatchObject({
      role: 'staff',
      author: 'Ada',
      content: 'Hello, this is Ada.',
    });
    expect(calls.some((c) => c.url.includes('after=end-0'))).toBe(true);
    // The secret is in this tab's storage only.
    expect(storage.data.get('oxy-support:oxy:ticket')).toContain(SECRET);
    controller.destroy();
  });

  it("counts the team's answers as unread while the panel is closed", async () => {
    let page = 0;
    const { controller } = setup(
      {},
      {
        'GET /support/tickets/ticket-0001/messages': () =>
          json(
            page++ === 0
              ? {
                  ticket: { id: 'ticket-0001', status: 'open' },
                  messages: [],
                  nextCursor: 'e0',
                  hasMore: false,
                }
              : {
                  ticket: { id: 'ticket-0001', status: 'open' },
                  messages: [staffMessage('m1', 'Hi')],
                  nextCursor: 'e1',
                  hasMore: false,
                },
          ),
      },
    );
    await controller.requestHandoff({ email: 'me@example.test' });
    await vi.advanceTimersByTimeAsync(60_000);
    expect(controller.getState().unread).toBe(1);
    controller.destroy();
  });

  it('sends what the visitor writes to the team, not to the assistant, and returns it on failure', async () => {
    let fail = false;
    const { controller, calls } = setup(
      {},
      {
        'GET /support/tickets/ticket-0001/messages': () =>
          json({
            ticket: { id: 'ticket-0001', status: 'open' },
            messages: [],
            nextCursor: 'e0',
            hasMore: false,
          }),
        'POST /support/tickets/ticket-0001/messages': (call) =>
          fail
            ? json({ error: 'x' }, 500)
            : json(
                {
                  message: {
                    id: 'c1',
                    senderType: 'customer',
                    senderName: null,
                    body: call.body?.body,
                  },
                  ticket: { id: 'ticket-0001', status: 'open' },
                },
                201,
              ),
      },
    );
    await controller.requestHandoff({ email: 'me@example.test' });
    await vi.advanceTimersByTimeAsync(0);
    await controller.send('More details');
    const post = calls.find((c) => c.method === 'POST' && c.url.endsWith('/messages'));
    expect(post?.headers['X-Support-Ticket-Token']).toBe(SECRET);
    expect(post?.body).toMatchObject({ body: 'More details', clientRequestId: expect.any(String) });
    expect(calls.some((c) => c.url.includes('/support/chat'))).toBe(false);
    expect(controller.getState().messages.at(-1)).toMatchObject({
      role: 'user',
      content: 'More details',
    });

    fail = true;
    await controller.send('Lost words');
    expect(controller.getState()).toMatchObject({ error: 'ticket', draft: 'Lost words' });
    expect(controller.getState().messages.some((m) => m.content === 'Lost words')).toBe(false);
    controller.destroy();
  });

  it('stops writing to a closed request, and stops polling it', async () => {
    const { controller, calls } = setup(
      {},
      {
        'GET /support/tickets/ticket-0001/messages': () =>
          json({
            ticket: { id: 'ticket-0001', status: 'closed' },
            messages: [],
            nextCursor: 'e0',
            hasMore: false,
          }),
      },
    );
    await controller.requestHandoff({ email: 'me@example.test' });
    await vi.advanceTimersByTimeAsync(0);
    expect(controller.getState().ticket?.status).toBe('closed');
    const before = calls.length;
    await controller.send('Anyone?');
    await vi.advanceTimersByTimeAsync(120_000);
    expect(calls.length).toBe(before);
    controller.destroy();
  });

  it('forgets a request the server no longer lets this person read', async () => {
    const { controller, storage } = setup(
      {},
      { 'GET /support/tickets/ticket-0001/messages': () => json({ error: 'not_found' }, 404) },
    );
    await controller.requestHandoff({ email: 'me@example.test' });
    await vi.advanceTimersByTimeAsync(0);
    expect(controller.getState().ticket).toBeNull();
    expect(storage.data.get('oxy-support:oxy:ticket')).toBe('');
    controller.destroy();
  });

  it('starts over with a new conversation, forgetting the request', async () => {
    const { controller, storage } = setup(
      {},
      {
        'GET /support/tickets/ticket-0001/messages': () =>
          json({
            ticket: { id: 'ticket-0001', status: 'open' },
            messages: [],
            nextCursor: 'e0',
            hasMore: false,
          }),
      },
    );
    await controller.requestHandoff({ email: 'me@example.test' });
    await vi.advanceTimersByTimeAsync(0);
    controller.startConversation('again');
    expect(controller.getState().ticket).toBeNull();
    expect(storage.data.get('oxy-support:oxy:ticket')).toBe('');
    controller.destroy();
  });
});

describe('coming back', () => {
  it("restores the conversation after a reload from the tab's own secret", async () => {
    const storage = memory();
    storage.data.set(
      'oxy-support:oxy:ticket',
      JSON.stringify({ id: 'ticket-0001', secret: SECRET }),
    );
    const { controller, calls } = setup(
      {},
      {
        'GET /support/tickets/ticket-0001/messages': () =>
          json({
            ticket: { id: 'ticket-0001', status: 'pending' },
            messages: [
              { id: 'a', senderType: 'customer', senderName: null, body: 'Hello' },
              { id: 'b', senderType: 'ai', senderName: 'AI assistant', body: 'Asking a teammate' },
              staffMessage('c', 'Here I am'),
            ],
            nextCursor: 'e',
            hasMore: false,
          }),
      },
      storage,
    );
    controller.open();
    await vi.advanceTimersByTimeAsync(0);
    const read = calls.find((c) => c.url.includes('/support/tickets/'));
    expect(read?.url).not.toContain('after=');
    expect(controller.getState().messages.map((m) => [m.kind ?? m.role, m.content])).toEqual([
      ['opening', ''],
      ['user', 'Hello'],
      ['assistant', 'Asking a teammate'],
      ['staff', 'Here I am'],
    ]);
    controller.destroy();
  });

  it('takes a signed-in person back to their open request, with no secret', async () => {
    const { controller, calls } = setup(
      { getAuthToken: () => 'token-1' },
      {
        'GET /support/tickets': () => json({ tickets: [{ id: 'ticket-0009', status: 'open' }] }),
        'GET /v1/action-approvals': () => json({ approvals: [] }),
        'GET /support/tickets/ticket-0009/messages': () =>
          json({
            ticket: { id: 'ticket-0009', status: 'open' },
            messages: [staffMessage('z', 'Welcome back')],
            nextCursor: 'e',
            hasMore: false,
          }),
      },
    );
    controller.open();
    await vi.advanceTimersByTimeAsync(10);
    const read = calls.find((c) => c.url.includes('/ticket-0009/messages'));
    expect(read?.headers.Authorization).toBe('Bearer token-1');
    expect(read?.headers['X-Support-Ticket-Token']).toBeUndefined();
    expect(controller.getState().messages.at(-1)).toMatchObject({
      role: 'staff',
      content: 'Welcome back',
    });
    controller.destroy();
  });

  it('does not take a visitor with no account or a live conversation anywhere', async () => {
    const { controller, calls } = setup({}, {});
    controller.open();
    await vi.advanceTimersByTimeAsync(0);
    expect(calls.some((c) => c.url.includes('/support/tickets'))).toBe(false);
    controller.destroy();
  });
});

describe('a request the assistant opened', () => {
  it('is adopted from the stream, with the secret', async () => {
    const { controller, calls } = setup(
      {},
      {
        'POST /support/chat': () =>
          sse([
            conversation('conv-1'),
            `event: alia.handoff\ndata: ${JSON.stringify({ ticketId: 'ticket-0002', ticketToken: SECRET, conversationId: 'conv-1' })}\n\n`,
            delta('A teammate will answer.'),
            DONE,
          ]),
        'GET /support/tickets/ticket-0002/messages': () =>
          json({
            ticket: { id: 'ticket-0002', status: 'open' },
            messages: [],
            nextCursor: 'e',
            hasMore: false,
          }),
      },
    );
    await controller.send('I want a refund');
    await vi.advanceTimersByTimeAsync(0);
    expect(controller.getState().ticket).toEqual({ id: 'ticket-0002', status: 'open' });
    expect(
      calls.find((c) => c.url.includes('/ticket-0002/'))?.headers['X-Support-Ticket-Token'],
    ).toBe(SECRET);
    expect(controller.getState().messages.at(-1)).toMatchObject({
      role: 'assistant',
      content: 'A teammate will answer.',
    });
    controller.destroy();
  });
});
