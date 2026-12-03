import { describe, expect, it } from 'vitest';
import {
  buildResponsesBody,
  listModels,
  parseSse,
  streamResponse,
  UNSUPPORTED_FIELDS,
} from '../responses.js';
import { completed, delta, fakeFetch, json, sse } from './kit.js';

const stream = async (events: Record<string, unknown>[] | Response, chunk = 0) => {
  const net = fakeFetch(() => (events instanceof Response ? events : sse(events, chunk)));
  const deltas: string[] = [];
  const result = await streamResponse({
    fetch: net.fetch,
    accessToken: 'access-token-AAAAAAAA',
    body: buildResponsesBody({ model: 'gpt-x', input: [{ role: 'user', content: 'hi' }] }),
    signal: new AbortController().signal,
    onDelta: (text) => deltas.push(text),
  });
  return { result, deltas, calls: net.calls };
};

describe('request body', () => {
  it('is store:false, stream:true, the whole history, no previous_response_id', () => {
    const body = buildResponsesBody({
      model: 'gpt-x',
      instructions: 'be kind',
      input: [
        { role: 'user', content: 'a' },
        { role: 'assistant', content: 'b' },
        { role: 'user', content: 'c' },
      ],
    });
    expect(body).toEqual({
      model: 'gpt-x',
      instructions: 'be kind',
      input: [
        { role: 'user', content: 'a' },
        { role: 'assistant', content: 'b' },
        { role: 'user', content: 'c' },
      ],
      store: false,
      stream: true,
    });
    expect(body).not.toHaveProperty('previous_response_id');
  });

  it('drops every unsupported field and cannot be talked out of store:false / stream:true', () => {
    const extra: Record<string, unknown> = {
      store: true,
      stream: false,
      tools: undefined,
      safe: 1,
    };
    for (const field of UNSUPPORTED_FIELDS) extra[field] = 'x';
    const body = buildResponsesBody({ model: 'm', input: [], extra });
    for (const field of UNSUPPORTED_FIELDS) expect(body).not.toHaveProperty(field);
    expect(body).toMatchObject({ store: false, stream: true, safe: 1 });
    for (const field of [
      'temperature',
      'max_output_tokens',
      'metadata',
      'user',
      'previous_response_id',
    ]) {
      expect(UNSUPPORTED_FIELDS).toContain(field);
    }
  });

  it('omits instructions when there are none', () => {
    expect(buildResponsesBody({ model: 'm', input: [] })).not.toHaveProperty('instructions');
  });
});

describe('SSE parser', () => {
  it('reassembles events split anywhere, with CRLF, comments and multi-line data', async () => {
    const text =
      ': ping\r\nevent: a\r\ndata: one\r\n\r\ndata: x\ndata: y\n\nevent: last\ndata: end';
    const bytes = new TextEncoder().encode(text);
    const body = new ReadableStream<Uint8Array>({
      start(controller) {
        for (let i = 0; i < bytes.length; i += 3) controller.enqueue(bytes.slice(i, i + 3));
        controller.close();
      },
    });
    const events = [];
    for await (const event of parseSse(body)) events.push(event);
    expect(events).toEqual([
      { event: 'a', data: 'one' },
      { data: 'x\ny' },
      { event: 'last', data: 'end' },
    ]);
  });
});

describe('streamResponse', () => {
  it('forwards deltas as they come and finishes on response.completed', async () => {
    const { result, deltas, calls } = await stream([delta('Hel'), delta('lo'), completed], 7);
    expect(deltas).toEqual(['Hel', 'lo']);
    expect(result).toEqual({ ok: true, value: 'Hello' });
    expect(calls[0]?.url).toBe('https://api.openai.com/v1/responses');
    expect(calls[0]?.headers.authorization).toBe('Bearer access-token-AAAAAAAA');
    const sent = JSON.parse(calls[0]?.body ?? '{}');
    expect(sent).toMatchObject({ store: false, stream: true });
  });

  it('falls back to the completed response text when no delta arrived', async () => {
    const { result } = await stream([
      {
        type: 'response.completed',
        response: {
          output: [{ type: 'message', content: [{ type: 'output_text', text: 'whole' }] }],
        },
      },
    ]);
    expect(result).toEqual({ ok: true, value: 'whole' });
  });

  it('reports response.failed with its code, even after text started', async () => {
    const { result, deltas } = await stream([
      delta('par'),
      {
        type: 'response.failed',
        response: { error: { code: 'subscription_sharing_usage_limit_exceeded', message: 'm' } },
      },
    ]);
    expect(deltas).toEqual(['par']);
    expect(result).toEqual({
      ok: false,
      failure: { code: 'subscription_sharing_usage_limit_exceeded', message: 'm', emitted: true },
    });
  });

  it('reports response.incomplete, an error event and a stream that just stops as failures', async () => {
    expect((await stream([{ type: 'response.incomplete', response: {} }])).result).toMatchObject({
      ok: false,
      failure: { code: 'response_incomplete' },
    });
    expect(
      (await stream([{ type: 'error', code: 'server_error', message: 'boom' }])).result,
    ).toMatchObject({
      ok: false,
      failure: { code: 'server_error' },
    });
    expect((await stream([delta('half')])).result).toMatchObject({
      ok: false,
      failure: { code: 'stream_interrupted', emitted: true },
    });
  });

  it('reads an HTTP error body for its structured code, and a {detail} body for its text', async () => {
    const coded = await stream(json({ error: { code: 'model_not_found', message: 'no' } }, 404));
    expect(coded.result).toEqual({
      ok: false,
      failure: { status: 404, code: 'model_not_found', message: 'no', emitted: false },
    });
    const detail = await stream(json({ detail: 'nope' }, 401));
    expect(detail.result).toEqual({
      ok: false,
      failure: { status: 401, message: 'nope', emitted: false },
    });
  });
});

describe('model list', () => {
  it('keeps only visibility "list", in OpenAI’s order', async () => {
    const { fetch, calls } = fakeFetch(() =>
      json({
        models: [
          { slug: 'a', display_name: 'A', visibility: 'list' },
          { slug: 'hidden', visibility: 'hide' },
          { slug: 'b', visibility: 'list' },
        ],
      }),
    );
    expect(await listModels(fetch, 'access-token-AAAAAAAA')).toEqual({
      ok: true,
      value: ['a', 'b'],
    });
    expect(calls[0]?.url).toBe('https://api.openai.com/v1/models');
  });
});
