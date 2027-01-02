import { describe, expect, it, vi } from 'vitest';
import { type SupportConfig, normalizeConfig } from '../src/config';
import { createSupportController } from '../src/controller';
import {
  chatCalls,
  conversation,
  delta,
  DONE,
  fakeApi,
  flush,
  json,
  sse,
} from './support/fake-api';

const memory = () => {
  const data = new Map<string, string>();
  return {
    getItem: (k: string) => data.get(k) ?? null,
    setItem: (k: string, v: string) => void data.set(k, v),
  };
};

function setup(config: Partial<SupportConfig>, routes: Parameters<typeof fakeApi>[0]) {
  const api = fakeApi(routes);
  const controller = createSupportController(normalizeConfig({ tenantId: 'oxy', ...config }), {
    fetch: api.fetch,
    storage: memory(),
  });
  return { ...api, controller };
}

const answer =
  (...parts: string[]) =>
  () =>
    sse([conversation('conv-1'), ...parts.map(delta), DONE]);

describe('signed-out support', () => {
  it('posts the chat with the tenant, locale, notice version, context and session', async () => {
    const { controller, calls } = setup(
      { locale: 'es', clientContext: '/pricing', aiNoticeVersion: '2027-01-v2' },
      { 'POST /support/chat': answer('Hola, ', 'soy el asistente.') },
    );
    await controller.send('  How much is it?  ');

    const [call] = chatCalls(calls);
    expect(call?.url).toBe('https://api.gemies.ai/support/chat');
    expect(call?.method).toBe('POST');
    expect(call?.headers).toEqual({
      'Content-Type': 'application/json',
      Accept: 'text/event-stream',
      'X-Support-Tenant': 'oxy',
    });
    expect(call?.body).toEqual({
      tenantId: 'oxy',
      locale: 'es',
      aiNoticeVersion: '2027-01-v2',
      messages: [{ role: 'user', content: 'How much is it?' }],
      clientContext: '/pricing',
      sessionId: controller.getState().sessionId,
    });

    const state = controller.getState();
    expect(state.signedIn).toBe(false);
    expect(state.turn).toBe('idle');
    expect(state.conversationId).toBe('conv-1');
    expect(state.messages.map((m) => [m.role, m.content])).toEqual([
      ['assistant', ''], // the local greeting, drawn from the dictionary
      ['user', 'How much is it?'],
      ['assistant', 'Hola, soy el asistente.'],
    ]);
  });

  it('never sends the greeting, and carries the conversation id on the next turn', async () => {
    const { controller, calls } = setup({}, { 'POST /support/chat': answer('ok') });
    await controller.send('one');
    await controller.send('two');
    const [first, second] = chatCalls(calls);
    expect(first?.body?.conversationId).toBeUndefined();
    expect(second?.body?.conversationId).toBe('conv-1');
    expect(second?.body?.messages).toEqual([
      { role: 'user', content: 'one' },
      { role: 'assistant', content: 'ok' },
      { role: 'user', content: 'two' },
    ]);
  });

  it('never calls the approvals API and sends no cookies or credentials', async () => {
    const { controller, calls, fetch } = setup({}, { 'POST /support/chat': answer('ok') });
    await controller.send('hi');
    expect(calls.some((c) => c.url.includes('/v1/'))).toBe(false);
    expect(fetch.mock.calls[0]?.[1]).toMatchObject({ credentials: 'omit' });
  });

  it('streams the answer into the last message as it arrives', async () => {
    const seen: string[] = [];
    const { controller } = setup({}, { 'POST /support/chat': answer('a', 'b', 'c') });
    controller.subscribe(() => {
      const last = controller.getState().messages.at(-1);
      if (last?.role === 'assistant' && last.content !== '' && seen.at(-1) !== last.content)
        seen.push(last.content);
    });
    await controller.send('go');
    expect(seen).toEqual(['a', 'ab', 'abc']);
  });

  it('ignores an empty message and a send while an answer is streaming', async () => {
    let release: (() => void) | undefined;
    const gate = new Promise<void>((resolve) => {
      release = resolve;
    });
    const { controller, calls } = setup(
      {},
      {
        'POST /support/chat': async () => {
          await gate;
          return sse([delta('ok'), DONE]);
        },
      },
    );
    await controller.send('   ');
    expect(calls).toHaveLength(0);
    const first = controller.send('first');
    await flush();
    expect(controller.getState().turn).toBe('streaming');
    await controller.send('second');
    release?.();
    await first;
    expect(chatCalls(calls)).toHaveLength(1);
  });
});

describe('signed-in support', () => {
  it('sends the session token as a bearer, read fresh for every turn', async () => {
    let n = 0;
    const { controller, calls } = setup(
      { getAuthToken: async () => `token-${++n}` },
      {
        'POST /support/chat': answer('ok'),
        'GET /v1/action-approvals': () => json({ approvals: [] }),
      },
    );
    await controller.send('one');
    await controller.send('two');
    const [first, second] = chatCalls(calls);
    expect(first?.headers.Authorization).toBe('Bearer token-1');
    expect(second?.headers.Authorization).toBe('Bearer token-2');
    expect(controller.getState().signedIn).toBe(true);
  });

  it('treats a token that is null, empty or thrown as signed out', async () => {
    for (const getAuthToken of [
      () => null,
      () => '',
      () => Promise.resolve(null),
      () => Promise.reject(new Error('x')),
      () => {
        throw new Error('x');
      },
    ]) {
      const { controller, calls } = setup({ getAuthToken }, { 'POST /support/chat': answer('ok') });
      await controller.send('hi');
      expect(chatCalls(calls)[0]?.headers.Authorization).toBeUndefined();
      expect(controller.getState().signedIn).toBe(false);
    }
  });

  const approval = (status: string) => ({
    id: 'ap-1',
    conversationId: 'conv-1',
    preview: {
      title: 'Refund €20',
      action: 'approve',
      fields: [{ name: 'amount', label: 'Amount', value: '€20' }],
    },
    status,
    expiresAt: '2027-01-03T00:00:00Z',
  });

  it('lists the confirm-gated drafts of the conversation after each turn (ADR 0044)', async () => {
    const { controller, calls } = setup(
      { getAuthToken: () => 'tok' },
      {
        'POST /support/chat': answer('I drafted a refund.'),
        'GET /v1/action-approvals': () => json({ approvals: [approval('pending')] }),
      },
    );
    await controller.send('refund me');
    const list = calls.find((c) => c.url.includes('/v1/action-approvals'));
    expect(list?.url).toBe('https://api.gemies.ai/v1/action-approvals?conversationId=conv-1');
    expect(list?.headers).toMatchObject({ Authorization: 'Bearer tok', 'X-Support-Tenant': 'oxy' });
    expect(controller.getState().approvals.map((a) => [a.id, a.status])).toEqual([
      ['ap-1', 'pending'],
    ]);
  });

  it('approves or rejects a draft, then reads where it stands', async () => {
    let status = 'pending';
    const { controller, calls } = setup(
      { getAuthToken: () => 'tok' },
      {
        'POST /support/chat': answer('drafted'),
        'GET /v1/action-approvals': () => json({ approvals: [approval(status)] }),
        'POST /v1/action-approvals/ap-1/approve': () => {
          status = 'executed';
          return json({});
        },
        'POST /v1/action-approvals/ap-1/reject': () => json({}),
      },
    );
    await controller.send('refund me');
    await controller.decideApproval('ap-1', 'approve');
    const decision = calls.find((c) => c.url.endsWith('/approve'));
    expect(decision?.method).toBe('POST');
    expect(decision?.headers.Authorization).toBe('Bearer tok');
    expect(controller.getState().approvals[0]?.status).toBe('executed');
    expect(controller.getState().approvals[0]?.deciding).toBeUndefined();
  });

  it('draws only the text of a malformed or hostile draft', async () => {
    const { controller } = setup(
      { getAuthToken: () => 'tok' },
      {
        'POST /support/chat': answer('x'),
        'GET /v1/action-approvals': () =>
          json({
            approvals: [
              { id: 1 },
              {
                ...approval('pending'),
                id: 'ok',
                preview: {
                  title: 'T'.repeat(500),
                  fields: [{ label: 'L', value: 'V'.repeat(900) }, { label: 3 }, null],
                },
              },
              { ...approval('exploded'), id: 'bad-status' },
            ],
          }),
      },
    );
    await controller.send('x');
    const [only, ...rest] = controller.getState().approvals;
    expect(rest).toEqual([]);
    expect(only?.preview.title).toHaveLength(120);
    expect(only?.preview.fields).toHaveLength(1);
    expect(only?.preview.fields[0]?.value).toHaveLength(500);
  });

  it('does nothing to a draft when signed out', async () => {
    const { controller, calls } = setup({}, {});
    await controller.decideApproval('ap-1', 'approve');
    expect(calls).toHaveLength(0);
  });

  it('keeps the answer when the list of drafts fails', async () => {
    const { controller } = setup(
      { getAuthToken: () => 'tok' },
      { 'POST /support/chat': answer('fine'), 'GET /v1/action-approvals': () => json({}, 500) },
    );
    await controller.send('hi');
    expect(controller.getState().error).toBeNull();
    expect(controller.getState().messages.at(-1)?.content).toBe('fine');
  });
});

describe('multi-tenant', () => {
  it('sends each tenant its own id, header, base URL and session', async () => {
    const storage = memory();
    const mk = (tenantId: string, apiBaseUrl: string) => {
      const api = fakeApi({ 'POST /support/chat': answer('ok') });
      const controller = createSupportController(normalizeConfig({ tenantId, apiBaseUrl }), {
        fetch: api.fetch,
        storage,
      });
      return { ...api, controller };
    };
    const a = mk('acme', 'https://support.acme.test');
    const b = mk('globex', 'https://api.globex.test/v1');
    await a.controller.send('hi');
    await b.controller.send('hi');

    expect(a.calls[0]?.url).toBe('https://support.acme.test/support/chat');
    expect(a.calls[0]?.headers['X-Support-Tenant']).toBe('acme');
    expect(a.calls[0]?.body?.tenantId).toBe('acme');
    expect(b.calls[0]?.url).toBe('https://api.globex.test/v1/support/chat');
    expect(b.calls[0]?.headers['X-Support-Tenant']).toBe('globex');
    expect(b.calls[0]?.body?.tenantId).toBe('globex');
    expect(a.controller.getState().sessionId).not.toBe(b.controller.getState().sessionId);
  });

  it('continues the same session after a reload, in the same tab', () => {
    const storage = memory();
    const mk = () =>
      createSupportController(normalizeConfig({ tenantId: 'oxy' }), {
        fetch: fakeApi({}).fetch,
        storage,
      });
    expect(mk().getState().sessionId).toBe(mk().getState().sessionId);
  });

  it('still works when storage is unavailable', () => {
    const blocked = {
      getItem: () => {
        throw new Error('blocked');
      },
      setItem: () => {
        throw new Error('blocked');
      },
    };
    const controller = createSupportController(normalizeConfig({ tenantId: 'oxy' }), {
      storage: blocked,
      fetch: fakeApi({}).fetch,
    });
    expect(controller.getState().sessionId).toMatch(/^[\w-]{8,}$/);
  });
});

describe('failures are typed, never filler', () => {
  it('reports an unreachable service as a network error, then retries', async () => {
    let up = false;
    const api = fakeApi({ 'POST /support/chat': answer('back') });
    const fetch = vi.fn(async (input: string, init?: RequestInit) => {
      if (!up) throw new TypeError('Failed to fetch');
      return api.fetch(input, init);
    });
    const controller = createSupportController(normalizeConfig({ tenantId: 'oxy' }), {
      fetch,
      storage: memory(),
    });
    await controller.send('hello');
    expect(controller.getState()).toMatchObject({ turn: 'idle', error: 'network' });
    // No empty bubble is left behind, and the visitor's words stay.
    expect(controller.getState().messages.map((m) => m.role)).toEqual(['assistant', 'user']);

    up = true;
    await controller.retry();
    expect(controller.getState().error).toBeNull();
    expect(
      controller
        .getState()
        .messages.map((m) => m.content)
        .slice(1),
    ).toEqual(['hello', 'back']);
    expect(chatCalls(api.calls)[0]?.body?.messages).toEqual([{ role: 'user', content: 'hello' }]);
  });

  it.each([400, 401, 429, 500, 503])('reports HTTP %i as a generic error', async (status) => {
    const { controller } = setup({}, { 'POST /support/chat': () => json({ error: 'no' }, status) });
    await controller.send('hi');
    expect(controller.getState().error).toBe('generic');
  });

  it('reports a typed error frame, and keeps what had been said', async () => {
    const { controller } = setup(
      {},
      {
        'POST /support/chat': () =>
          sse([delta('Part of an'), 'event: alia.error\ndata: {"error":{"code":"x"}}\n\n']),
      },
    );
    await controller.send('hi');
    expect(controller.getState().error).toBe('generic');
    expect(controller.getState().messages.at(-1)).toMatchObject({
      role: 'assistant',
      content: 'Part of an',
    });
  });

  it('treats a stream that ends without [DONE] as a dropped connection', async () => {
    const { controller } = setup({}, { 'POST /support/chat': () => sse([delta('cut o')]) });
    await controller.send('hi');
    expect(controller.getState().error).toBe('generic');
  });

  it('does not retry when there is nothing to retry', async () => {
    const { controller, calls } = setup({}, {});
    await controller.retry();
    expect(calls).toHaveLength(0);
  });

  it('abandons an answer on stop() and on destroy()', async () => {
    const { controller, calls } = setup(
      {},
      { 'POST /support/chat': () => new Promise<Response>(() => undefined) },
    );
    const sending = controller.send('hi');
    await flush();
    expect(calls[0]?.signal?.aborted).toBe(false);
    controller.stop();
    expect(calls[0]?.signal?.aborted).toBe(true);
    expect(controller.getState().turn).toBe('idle');
    void sending;

    const other = setup({}, { 'POST /support/chat': () => new Promise<Response>(() => undefined) });
    void other.controller.send('hi');
    await flush();
    other.controller.destroy();
    expect(other.calls[0]?.signal?.aborted).toBe(true);
  });
});

describe('opening, closing and unread', () => {
  it('counts answers that arrive while the panel is closed, and clears them on open', async () => {
    const { controller } = setup({}, { 'POST /support/chat': answer('ok') });
    await controller.send('hi');
    expect(controller.getState().unread).toBe(1);
    controller.open();
    expect(controller.getState()).toMatchObject({ isOpen: true, hasOpened: true, unread: 0 });
    await controller.send('again');
    expect(controller.getState().unread).toBe(0);
    controller.toggle();
    expect(controller.getState().isOpen).toBe(false);
    expect(controller.getState().hasOpened).toBe(true);
  });

  it('reads the session as soon as the panel opens', async () => {
    const getAuthToken = vi.fn(() => 'tok');
    const { controller } = setup({ getAuthToken }, {});
    controller.open();
    await flush();
    expect(getAuthToken).toHaveBeenCalled();
    expect(controller.getState().signedIn).toBe(true);
  });

  it('only wakes listeners for a configuration change that shows', () => {
    const { controller } = setup({}, {});
    const listener = vi.fn();
    controller.subscribe(listener);
    controller.setConfig(normalizeConfig({ tenantId: 'oxy', getAuthToken: () => 'x' }));
    expect(listener).not.toHaveBeenCalled();
    controller.setConfig(normalizeConfig({ tenantId: 'oxy', locale: 'de' }));
    expect(listener).toHaveBeenCalledTimes(1);
    expect(controller.getConfig().locale).toBe('de');
  });
});

describe('startConversation', () => {
  it('opens the panel with the draft in the composer, and sends nothing', () => {
    const { controller, calls } = setup({}, {});
    controller.startConversation('I need help with billing');
    expect(controller.getState()).toMatchObject({
      isOpen: true,
      draft: 'I need help with billing',
      draftVersion: 1,
    });
    expect(chatCalls(calls)).toHaveLength(0);
  });

  it('starts over when there is a conversation, and keeps an untouched one', async () => {
    const { controller } = setup({}, { 'POST /support/chat': answer('ok') });
    controller.startConversation();
    const untouched = controller.getState().messages[0]?.id;
    controller.startConversation('draft');
    expect(controller.getState().messages[0]?.id).toBe(untouched);

    await controller.send('hi');
    expect(controller.getState().conversationId).toBe('conv-1');
    controller.startConversation('new topic');
    expect(controller.getState()).toMatchObject({
      conversationId: undefined,
      approvals: [],
      draft: 'new topic',
    });
    expect(controller.getState().messages).toHaveLength(1);
  });

  it('takes an equal draft again, and bounds a huge one', () => {
    const { controller } = setup({}, {});
    controller.startConversation('same');
    controller.startConversation('same');
    expect(controller.getState().draftVersion).toBe(2);
    controller.startConversation('x'.repeat(9000));
    expect(controller.getState().draft).toHaveLength(4000);
  });
});

describe('asking for a person', () => {
  it('needs a valid email from a signed-out visitor, and sends nothing without one', async () => {
    const { controller, calls } = setup({}, { 'POST /support/handoff': () => json({}) });
    for (const email of [undefined, '', 'nope', 'a@b']) {
      await controller.requestHandoff({ email });
      expect(controller.getState().handoff).toMatchObject({ status: 'error', error: 'email' });
    }
    expect(calls).toHaveLength(0);
  });

  it('posts the handoff with the tenant, the email, the context and the transcript', async () => {
    const onHandoff = vi.fn();
    const { controller, calls } = setup(
      { locale: 'de', clientContext: '/help', onHandoff },
      {
        'POST /support/chat': answer('ok'),
        'POST /support/handoff': () => json({ conversationId: 'conv-9' }),
      },
    );
    await controller.send('my order is missing');
    await controller.requestHandoff({ email: ' me@example.com ', reason: 'order' });

    const call = calls.find((c) => c.url.endsWith('/support/handoff'));
    expect(call?.url).toBe('https://api.gemies.ai/support/handoff');
    expect(call?.headers).toMatchObject({ 'X-Support-Tenant': 'oxy', Accept: 'application/json' });
    expect(call?.headers.Authorization).toBeUndefined();
    expect(call?.body).toEqual({
      tenantId: 'oxy',
      locale: 'de',
      aiNoticeVersion: '2027-01-v2',
      clientContext: '/help',
      sessionId: controller.getState().sessionId,
      conversationId: 'conv-1',
      email: 'me@example.com',
      reason: 'order',
      transcript: [
        { role: 'user', content: 'my order is missing' },
        { role: 'assistant', content: 'ok' },
      ],
    });
    expect(controller.getState().handoff).toEqual({ visible: true, status: 'sent', error: null });
    expect(controller.getState().conversationId).toBe('conv-9');
    expect(onHandoff).toHaveBeenCalledWith({ conversationId: 'conv-9', reason: 'order' });
  });

  it('needs no email from a signed-in person, and sends their token', async () => {
    const onHandoff = vi.fn();
    const { controller, calls } = setup(
      { getAuthToken: () => 'tok', onHandoff },
      { 'POST /support/handoff': () => json({}) },
    );
    await controller.requestHandoff();
    const call = calls.find((c) => c.url.endsWith('/support/handoff'));
    expect(call?.headers.Authorization).toBe('Bearer tok');
    expect(call?.body?.email).toBeUndefined();
    expect(controller.getState().handoff.status).toBe('sent');
    expect(onHandoff).toHaveBeenCalledWith({});
  });

  it('says so when the request fails, and does not call the host', async () => {
    const onHandoff = vi.fn();
    const { controller } = setup({ onHandoff }, { 'POST /support/handoff': () => json({}, 500) });
    await controller.requestHandoff({ email: 'me@example.com' });
    expect(controller.getState().handoff).toMatchObject({ status: 'error', error: 'generic' });
    expect(onHandoff).not.toHaveBeenCalled();
  });

  it('keeps an accepted request accepted when the host callback throws', async () => {
    const { controller } = setup(
      {
        onHandoff: () => {
          throw new Error('host bug');
        },
      },
      { 'POST /support/handoff': () => json({}) },
    );
    await controller.requestHandoff({ email: 'me@example.com' });
    expect(controller.getState().handoff.status).toBe('sent');
  });

  it('opens and closes the request without losing the conversation', async () => {
    const { controller } = setup({}, { 'POST /support/chat': answer('ok') });
    await controller.send('hi');
    controller.openHandoff();
    expect(controller.getState().handoff.visible).toBe(true);
    controller.closeHandoff();
    expect(controller.getState().handoff.visible).toBe(false);
    expect(controller.getState().messages).toHaveLength(3);
  });
});
