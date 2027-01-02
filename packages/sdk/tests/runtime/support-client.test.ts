import { describe, expect, it, vi } from 'vitest';
import {
  createSupportClientFactory,
  isConversationEndedBody,
  isSessionRequiredBody,
} from '../../src/runtime/support-client';
import type { GemieSupportCredential } from '../../src/runtime/support';

/**
 * A visitor's requests: the host's token and headers on each, one renewal for requests refused
 * together, one replay, and the token kept to the API it is for.
 */

const REQUIRED = { error: { code: 'support_session_required', message: 'Verify' } };
const expired = (body: unknown = REQUIRED) => new Response(JSON.stringify(body), { status: 401 });

function desk(
  answer: (token: string) => Response,
  credential: Partial<GemieSupportCredential> = {},
) {
  const state = { token: 'one' as string | null, sent: [] as RequestInit[], urls: [] as string[] };
  const onSessionExpired = vi.fn(async () => {
    await new Promise((resolve) => setTimeout(resolve, 5));
    state.token = 'two';
  });
  const transport = vi.fn(async (url: string, init: RequestInit) => {
    state.urls.push(url);
    state.sent.push(init);
    return answer((init.headers as Record<string, string>).Authorization?.slice(7) ?? '');
  }) as unknown as typeof fetch;
  const onNewVisitor = vi.fn();
  const factory = createSupportClientFactory(
    () => ({ getAccessToken: async () => state.token, onSessionExpired, ...credential }),
    onNewVisitor,
  );
  const { client } = factory.createLinkedClient({ baseURL: 'https://api.example/' });
  const get = (url = '/v1/conversations', signal?: AbortSignal) =>
    client.requestAuthenticatedResponse({
      method: 'GET',
      url,
      fetch: transport,
      ...(signal ? { signal } : {}),
    });
  const post = (url: string, body: unknown) =>
    client.requestAuthenticatedResponse({
      method: 'POST',
      url,
      body: JSON.stringify(body),
      fetch: transport,
    });
  return { state, onSessionExpired, onNewVisitor, get, post };
}

describe('a support request', () => {
  it('carries the token and the host’s headers, and no cookie', async () => {
    const { state, get } = desk(() => new Response('{}'), {
      extraHeaders: { 'X-Support-Tenant': 'oxy', Authorization: 'not this' },
    });
    await get();
    expect(state.urls).toEqual(['https://api.example/v1/conversations']);
    expect(state.sent[0]).toMatchObject({
      credentials: 'omit',
      headers: { Authorization: 'Bearer one', 'X-Support-Tenant': 'oxy' },
    });
  });

  it('never leaves the API', async () => {
    const { state, get } = desk(() => new Response('{}'));
    await expect(get('https://elsewhere.example/v1')).rejects.toThrow('must be a path');
    await expect(get('//elsewhere.example/v1')).rejects.toThrow('must be a path');
    expect(state.sent).toEqual([]);
  });

  it('renews once for requests refused together and replays each', async () => {
    const { state, onSessionExpired, get } = desk((token) =>
      token === 'one' ? expired() : new Response('{}'),
    );
    const answers = await Promise.all([get(), get(), get()]);
    expect(answers.map(({ status }) => status)).toEqual([200, 200, 200]);
    expect(onSessionExpired).toHaveBeenCalledTimes(1);
    expect(state.sent).toHaveLength(6);
  });

  it('takes a token the host already renewed without asking for another', async () => {
    const { state, onSessionExpired, get } = desk((token) => {
      state.token = 'two';
      return token === 'one' ? expired() : new Response('{}');
    });
    expect((await get()).status).toBe(200);
    expect(onSessionExpired).not.toHaveBeenCalled();
  });

  it('replays once only, and hands the refusal on', async () => {
    const { state, get } = desk(() => expired());
    const answer = await get();
    expect(answer.status).toBe(401);
    expect(await answer.json()).toEqual(REQUIRED);
    expect(state.sent).toHaveLength(2);
  });

  it('leaves any other 401 as it is', async () => {
    const { state, onSessionExpired, get } = desk(() => expired({ error: 'Unauthorized' }));
    expect(await (await get()).json()).toEqual({ error: 'Unauthorized' });
    expect(onSessionExpired).not.toHaveBeenCalled();
    expect(state.sent).toHaveLength(1);
  });

  it('answers as an ended session itself when the host has no token to give', async () => {
    const { state, get } = desk(() => new Response('{}'), {
      getAccessToken: async () => null,
      onSessionExpired: undefined,
    });
    const answer = await get();
    expect(answer.status).toBe(401);
    expect(isSessionRequiredBody(await answer.json())).toBe(true);
    expect(state.sent).toEqual([]);
  });

  it('stops waiting for the host’s token when the request is aborted', async () => {
    const { state, get } = desk(() => new Response('{}'), {
      getAccessToken: () => new Promise(() => {}),
    });
    const controller = new AbortController();
    const pending = get('/v1/conversations', controller.signal);
    controller.abort();
    await expect(pending).rejects.toMatchObject({ name: 'AbortError' });
    expect(state.sent).toEqual([]);
  });

  it('reads the code where the API puts it, and nowhere else', () => {
    expect(isSessionRequiredBody(REQUIRED)).toBe(true);
    for (const body of [null, undefined, 'x', { error: null }, { error: 'x' }, { error: {} }]) {
      expect(isSessionRequiredBody(body)).toBe(false);
      expect(isConversationEndedBody(body)).toBe(false);
    }
  });
});

describe('a new token is a new visitor', () => {
  const ABOUT_ONE: [string, unknown?][] = [
    ['/v1/conversations/c1'],
    ['/v1/conversations/c1/read', {}],
    ['/v1/chat/completions', { conversationId: 'c1' }],
    ['/v1/chat/turns/t1/cancel', { conversationId: 'c1' }],
    ['/v1/chat/turns/t1/stream?cursor=3&conversationId=c1'],
  ];

  it.each(ABOUT_ONE)('never sends %s again with it', async (url, body) => {
    const { state, onSessionExpired, onNewVisitor, get, post } = desk((token) =>
      token === 'one' ? expired() : new Response('{}'),
    );
    const answer = await (body === undefined ? get(url) : post(url, body));
    expect(answer.status).toBe(404);
    expect(isConversationEndedBody(await answer.json())).toBe(true);
    expect(onSessionExpired).toHaveBeenCalledTimes(1);
    expect(onNewVisitor).toHaveBeenCalledTimes(1);
    expect(state.sent).toHaveLength(1);
  });

  it('knows a conversation of the last one when the host renewed by itself', async () => {
    const { state, onNewVisitor, post } = desk(() => new Response('{}'));
    await post('/v1/chat/completions', { conversationId: 'c1' });
    state.token = 'two';
    const answer = await post('/v1/chat/completions', { conversationId: 'c1' });
    expect(isConversationEndedBody(await answer.json())).toBe(true);
    expect(onNewVisitor).toHaveBeenCalledTimes(1);
    expect(state.sent).toHaveLength(1);
    expect((await post('/v1/chat/completions', { conversationId: 'c2' })).status).toBe(200);
  });

  it('starts a conversation again with it', async () => {
    const { state, post } = desk((token) => (token === 'one' ? expired() : new Response('{}')));
    expect((await post('/v1/conversations/new', { agentId: 'a' })).status).toBe(200);
    expect(state.sent).toHaveLength(2);
  });
});
