/**
 * Every HTTP request is traced: it gets its id (`trace-context.ts`), an `http.request` span, and
 * every error body it answers with carries `traceId`.
 */

import type { Request, RequestHandler, Response } from 'express';
import { startSpan } from './spans.js';
import {
  beginTrace,
  newChatRunId,
  newRequestId,
  type TraceCarrier,
  tracedError,
  traceStorage,
} from './trace-context.js';

/** The two mounts of the chat-completions handler: a `POST` to either is a chat turn. */
const CHAT_TURN_PATHS = new Set(['/alia/chat', '/v1/chat/completions']);

const isChatTurn = (req: Request): boolean =>
  req.method === 'POST' && CHAT_TURN_PATHS.has(req.path.toLowerCase().replace(/\/$/, ''));

const isPlainObject = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null && Object.getPrototypeOf(value) === Object.prototype;

/**
 * An error response's JSON body with the id on it: inside `error` when that is an object (the
 * OpenAI shape), beside it otherwise. A JSON-RPC answer is left alone: its error object is closed.
 */
function tracedBody(res: TraceCarrier, body: unknown): unknown {
  if (!isPlainObject(body) || 'jsonrpc' in body) return body;
  if (isPlainObject(body.error)) return { ...body, error: tracedError(res, body.error) };
  return tracedError(res, body);
}

function traceErrorBodies(res: Response): void {
  const json = res.json.bind(res);
  res.json = (body?: unknown) => json(res.statusCode >= 400 ? tracedBody(res, body) : body);
}

/**
 * The route's PATTERN (`/conversations/:id`), never the requested path: a path can carry a token,
 * and each one would be its own group.
 */
function routeOf(req: Request): string {
  const path = (req.route as { path?: unknown } | undefined)?.path;
  return typeof path === 'string' ? `${req.baseUrl}${path}` : 'unmatched';
}

/** Mounted before everything else, so a request refused by any middleware is traced too. */
export function traceRequests(): RequestHandler {
  return (req, res, next) => {
    const trace = beginTrace(res, isChatTurn(req) ? newChatRunId() : newRequestId());
    traceErrorBodies(res);
    const span = startSpan('http.request', () => trace.traceId);
    res.once('close', () => {
      const route = routeOf(req);
      // The load balancer's probes, several a second and all alike, are noise unless they fail.
      if (route.startsWith('/health') && res.statusCode < 400) {
        span.discard();
        return;
      }
      span.end({
        method: req.method,
        route,
        status: res.statusCode,
        ...(res.writableFinished ? {} : { aborted: true }),
        ...(trace.errorCode === undefined ? {} : { errorCode: trace.errorCode }),
      });
    });
    traceStorage.run(trace, next);
  };
}
