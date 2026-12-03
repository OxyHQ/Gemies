import { afterEach, describe, expect, it } from 'vitest';
import { ChatgptTurnError } from '../errors.js';
import { createChatgptRelay } from '../relay.js';
import {
  completed,
  delta,
  fakeFetch,
  json,
  NOW,
  sse,
  tempStore,
  tokenResponse,
  tokensAt,
  type Call,
} from './kit.js';

const cleanups: (() => void)[] = [];
afterEach(() => {
  for (const cleanup of cleanups.splice(0)) cleanup();
});

const MODELS = {
  models: [
    { slug: 'gpt-first', visibility: 'list' },
    { slug: 'gpt-second', visibility: 'list' },
  ],
};

function setup(
  handler: (call: Call, index: number) => Response | Promise<Response>,
  options: { model?: string; tokens?: boolean } = {},
) {
  const made = tempStore();
  cleanups.push(made.cleanup);
  if (options.tokens !== false) made.store.saveTokens(tokensAt());
  let n = 0;
  const net = fakeFetch((call) => handler(call, n++));
  const clock = { now: NOW };
  const relay = createChatgptRelay({
    store: made.store,
    fetch: net.fetch,
    now: () => clock.now,
    ...(options.model ? { model: () => options.model } : {}),
  });
  const run = async (signal = new AbortController().signal) => {
    const deltas: string[] = [];
    const text = await relay.run({
      input: [{ role: 'user', content: 'hi' }],
      instructions: 'sys',
      signal,
      onDelta: (d) => deltas.push(d),
    });
    return { text, deltas };
  };
  return { ...made, ...net, relay, run, clock };
}

const fails = async (promise: Promise<unknown>): Promise<ChatgptTurnError> => {
  try {
    await promise;
  } catch (err) {
    expect(err).toBeInstanceOf(ChatgptTurnError);
    return err as ChatgptTurnError;
  }
  throw new Error('expected a failure');
};

const route = (call: Call) => new URL(call.url).pathname;

describe('relay', () => {
  it('lists models, takes the first, and answers', async () => {
    const { run, calls } = setup((call) =>
      route(call) === '/v1/models' ? json(MODELS) : sse([delta('Hi'), completed]),
    );
    expect(await run()).toEqual({ text: 'Hi', deltas: ['Hi'] });
    expect(calls.map(route)).toEqual(['/v1/models', '/v1/responses']);
    expect(JSON.parse(calls[1]?.body ?? '{}')).toMatchObject({
      model: 'gpt-first',
      instructions: 'sys',
      store: false,
      stream: true,
    });
  });

  it('refreshes the model list at most hourly', async () => {
    const { run, calls, clock } = setup((call) =>
      route(call) === '/v1/models'
        ? json(MODELS)
        : route(call) === '/api/accounts/oauth/token'
          ? json(tokenResponse())
          : sse([delta('x'), completed]),
    );
    await run();
    await run();
    expect(calls.filter((c) => route(c) === '/v1/models')).toHaveLength(1);
    clock.now += 61 * 60_000;
    await run();
    expect(calls.filter((c) => route(c) === '/v1/models')).toHaveLength(2);
  });

  it('uses the model the person chose, without listing', async () => {
    const { run, calls } = setup(() => sse([delta('x'), completed]), { model: 'gpt-mine' });
    await run();
    expect(calls.map(route)).toEqual(['/v1/responses']);
    expect(JSON.parse(calls[0]?.body ?? '{}').model).toBe('gpt-mine');
  });

  it('on a 401 before any text: refreshes once and retries once', async () => {
    let responses = 0;
    const { run, calls } = setup(
      (call) => {
        if (route(call) === '/v1/models') return json(MODELS);
        if (route(call) === '/api/accounts/oauth/token') return json(tokenResponse());
        responses++;
        return responses === 1 ? json({ detail: 'expired' }, 401) : sse([delta('ok'), completed]);
      },
      { model: 'gpt-x' },
    );
    expect((await run()).text).toBe('ok');
    const sent = calls
      .filter((c) => route(c) === '/v1/responses')
      .map((c) => c.headers.authorization);
    expect(sent).toEqual(['Bearer access-token-AAAAAAAA', 'Bearer access-token-NEWNEWNEW']);
    expect(calls.filter((c) => route(c) === '/api/accounts/oauth/token')).toHaveLength(1);
  });

  it('a second 401 after the renewal is signin_required, not a loop', async () => {
    const { run, calls } = setup(
      (call) =>
        route(call) === '/api/accounts/oauth/token'
          ? json(tokenResponse())
          : json({ detail: 'no' }, 401),
      { model: 'gpt-x' },
    );
    expect((await fails(run())).code).toBe('signin_required');
    expect(calls.filter((c) => route(c) === '/v1/responses')).toHaveLength(2);
  });

  it('revoked refresh token: signin_required, tokens deleted, and nothing more is called', async () => {
    const { run, calls, store } = setup(
      (call) =>
        route(call) === '/api/accounts/oauth/token'
          ? json({ error: 'invalid_grant' }, 400)
          : json({ detail: 'no' }, 401),
      { model: 'gpt-x' },
    );
    expect((await fails(run())).code).toBe('signin_required');
    expect(store.signedIn()).toBe(false);
    const before = calls.length;
    expect((await fails(run())).code).toBe('signin_required');
    expect(calls).toHaveLength(before);
  });

  it('never retries after the first token went out', async () => {
    const { run, calls } = setup(
      () =>
        sse([
          delta('part'),
          { type: 'response.failed', response: { error: { code: 'server_error', message: 'x' } } },
        ]),
      { model: 'gpt-x' },
    );
    expect((await fails(run())).code).toBe('upstream');
    expect(calls).toHaveLength(1);
  });

  it('maps the usage limit (as an HTTP 429 or inside the stream) to usage_limit with a friendly message', async () => {
    const http = setup(
      () =>
        json({ error: { code: 'subscription_sharing_usage_limit_exceeded', message: 'm' } }, 429),
      { model: 'm' },
    );
    const error = await fails(http.run());
    expect(error.code).toBe('usage_limit');
    expect(error.message).toContain('chatgpt.com/settings/usage');
    const inStream = setup(
      () =>
        sse([
          delta('a'),
          {
            type: 'response.failed',
            response: { error: { code: 'subscription_sharing_usage_limit_exceeded' } },
          },
        ]),
      { model: 'm' },
    );
    expect((await fails(inStream.run())).code).toBe('usage_limit');
  });

  it('maps 429, 5xx, incomplete and sharing errors to upstream', async () => {
    for (const response of [
      json({ error: { code: 'rate_limit' } }, 429),
      json({ detail: 'x' }, 503),
      json({ error: { code: 'subscription_sharing_usage_unavailable' } }, 503),
      json({ error: { code: 'subscription_sharing_user_not_eligible' } }, 403),
      sse([{ type: 'response.incomplete', response: {} }]),
    ]) {
      const { run } = setup(() => response.clone(), { model: 'm' });
      expect((await fails(run())).code).toBe('upstream');
    }
  });

  it('on model_not_found refreshes the list once and retries with the new first model', async () => {
    let listed = 0;
    const { run, calls } = setup((call) => {
      if (route(call) === '/v1/models') {
        listed++;
        return json({
          models: [{ slug: listed === 1 ? 'old-model' : 'new-model', visibility: 'list' }],
        });
      }
      return JSON.parse(call.body).model === 'old-model'
        ? json({ error: { code: 'model_not_found' } }, 404)
        : sse([delta('fine'), completed]);
    });
    expect((await run()).text).toBe('fine');
    expect(listed).toBe(2);
    expect(calls.filter((c) => route(c) === '/v1/responses')).toHaveLength(2);
  });

  it('signed out: signin_required, no call at all', async () => {
    const { run, calls } = setup(() => json({}), { tokens: false });
    expect((await fails(run())).code).toBe('signin_required');
    expect(calls).toHaveLength(0);
  });

  it('cancelling aborts the request to OpenAI', async () => {
    const controller = new AbortController();
    let upstream: AbortSignal | undefined;
    const { run } = setup(
      (call) => {
        upstream = call.signal;
        return new Response(
          new ReadableStream<Uint8Array>({
            start(stream) {
              call.signal?.addEventListener('abort', () =>
                stream.error(new DOMException('aborted', 'AbortError')),
              );
            },
          }),
          { status: 200 },
        );
      },
      { model: 'm' },
    );
    const pending = run(controller.signal).catch((err: Error) => err);
    await new Promise((r) => setTimeout(r, 20));
    controller.abort();
    expect(await pending).toBeInstanceOf(Error);
    expect(upstream?.aborted).toBe(true);
  });

  it('never puts a token in an error message, even when OpenAI echoes it', async () => {
    const { run } = setup(
      () =>
        json(
          {
            error: {
              code: 'weird_thing_access-token-AAAAAAAA',
              message: 'Bearer access-token-AAAAAAAA refresh-token-AAAAAAAA',
            },
          },
          400,
        ),
      { model: 'm' },
    );
    const error = await fails(run());
    expect(error.message).not.toContain('access-token-AAAAAAAA');
    expect(error.message).not.toContain('refresh-token-AAAAAAAA');
  });
});
