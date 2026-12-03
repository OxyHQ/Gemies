import express from 'express';
import type { AddressInfo } from 'node:net';
import type { Server } from 'node:http';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { log } from '../../logger.js';
import { SSEWriter } from '../../chat/sse-writer.js';
import { traceRequests } from '../request-trace.js';
import { chatRunId, currentTraceId, traceOf } from '../trace-context.js';

const info = vi.spyOn(log.general, 'info').mockImplementation(() => undefined);

const spans = () =>
  info.mock.calls
    .filter((call) => call[1] === 'trace.span')
    .map((call) => call[0] as unknown as Record<string, unknown>);

let server: Server;
let base: string;

beforeEach(async () => {
  info.mockClear();
  const app = express();
  app.use(traceRequests());
  app.use(express.json());
  const router = express.Router();
  router.get('/:id', (_req, res) => {
    res.json({ traceId: currentTraceId(), error: null });
  });
  router.get('/:id/refused', (_req, res) => {
    res.status(404).json({ error: { code: 'not_found', message: 'No such thing' } });
  });
  router.get('/:id/text', (_req, res) => {
    res.status(500).json({ error: 'Something went wrong!' });
  });
  router.get('/:id/rpc', (_req, res) => {
    res.status(400).json({ jsonrpc: '2.0', id: 1, error: { code: -32600, message: 'bad' } });
  });
  app.use('/things', router);
  app.post('/v1/chat/completions', (req, res) => {
    const runId = chatRunId(res);
    // Inside the request, after the body parser: the logger still knows the request.
    const logged = currentTraceId();
    const sse = new SSEWriter(res);
    if (req.body?.stream) {
      sse.openEarly();
      sse.writeError({ code: 'TIMEOUT', message: 'Too slow', reference: runId, logged });
      return;
    }
    res.status(503).json({ error: { code: 'PROVIDER_UNAVAILABLE', runId, logged } });
  });
  app.get('/health/live', (_req, res) => {
    res.json({ ok: true });
  });
  server = app.listen(0);
  await new Promise<void>((resolve) => server.once('listening', resolve));
  base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
});

afterEach(async () => {
  await new Promise<void>((resolve) => server.close(() => resolve()));
});

const chat = (body: object, path = '/v1/chat/completions') =>
  fetch(`${base}${path}`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
  });

describe('request tracing', () => {
  it('gives each request its own id, on the response and in its async context', async () => {
    const first = await fetch(`${base}/things/1`);
    const second = await fetch(`${base}/things/1`);
    const traceId = first.headers.get('x-request-id');
    expect(traceId).toMatch(/^req_[0-9a-f-]{36}$/);
    expect(second.headers.get('x-request-id')).not.toBe(traceId);
    // A success carries the id in the header only.
    expect(await first.json()).toEqual({ traceId, error: null });
  });

  it('puts the id on an error body, inside the error object', async () => {
    const response = await fetch(`${base}/things/secret-id/refused`);
    const traceId = response.headers.get('x-request-id');
    expect(await response.json()).toEqual({
      error: { code: 'not_found', message: 'No such thing', traceId },
    });
    await vi.waitFor(() => expect(spans()).toHaveLength(1));
    // The route's pattern, never the requested path.
    expect(spans()[0]).toEqual({
      traceId,
      span: 'http.request',
      durationMs: expect.any(Number),
      method: 'GET',
      route: '/things/:id/refused',
      status: 404,
      errorCode: 'not_found',
    });
  });

  it('puts the id beside an error that is a string, and leaves a JSON-RPC answer alone', async () => {
    const text = await fetch(`${base}/things/1/text`);
    expect(await text.json()).toEqual({
      error: 'Something went wrong!',
      traceId: text.headers.get('x-request-id'),
    });
    const rpc = await fetch(`${base}/things/1/rpc`);
    expect(await rpc.json()).toEqual({
      jsonrpc: '2.0',
      id: 1,
      error: { code: -32600, message: 'bad' },
    });
  });

  it('traces a chat turn by its run id, with no second id beside it', async () => {
    const response = await chat({ stream: false });
    const traceId = response.headers.get('x-request-id');
    expect(traceId).toMatch(/^chatcmpl-[0-9a-f-]{36}$/);
    expect(await response.json()).toEqual({
      error: { code: 'PROVIDER_UNAVAILABLE', runId: traceId, logged: traceId, traceId },
    });
  });

  it('puts the run id on an error written into the stream', async () => {
    const response = await chat({ stream: true });
    const traceId = response.headers.get('x-request-id');
    const frame = (await response.text()).split('\n').find((line) => line.startsWith('data: {'));
    expect(JSON.parse(frame?.slice('data: '.length) ?? '').error).toMatchObject({
      code: 'TIMEOUT',
      reference: traceId,
      traceId,
    });
    await vi.waitFor(() => expect(spans()).toHaveLength(1));
    // The status is 200: the span is where the failure shows.
    expect(spans()[0]).toMatchObject({ traceId, status: 200, errorCode: 'TIMEOUT' });
  });

  it('writes no span for a healthy probe, and one for a request no route answers', async () => {
    await (await fetch(`${base}/health/live`)).text();
    await (await fetch(`${base}/nowhere/token-123`)).text();
    await vi.waitFor(() => expect(spans()).toHaveLength(1));
    expect(spans()[0]).toMatchObject({ route: 'unmatched', status: 404 });
  });
});

describe('a response nothing traces', () => {
  it('is given a run id by the chat handler itself', () => {
    const res: { locals?: Record<string, unknown> } = {};
    const runId = chatRunId(res);
    expect(runId).toMatch(/^chatcmpl-/);
    expect(chatRunId(res)).toBe(runId);
    expect(traceOf(res)).toEqual({ traceId: runId });
  });

  it('writes its stream errors without an id', () => {
    const written: string[] = [];
    const res = { write: (chunk: string) => written.push(chunk), end: () => undefined };
    new SSEWriter(res as never).writeError({ code: 'x', message: 'y' });
    expect(written[0]).not.toContain('traceId');
  });
});
