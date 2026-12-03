/**
 * The id one request is traced by, and where it is carried.
 *
 * A chat turn already has an id that names it everywhere: the run id (`chatcmpl-<uuid>`) it answers
 * under, charges under and logs as `runId`. That IS its trace id; every other request gets a
 * `req_<uuid>`. There is never a second id beside it.
 *
 * The id is kept on the response (`res.locals`), so whatever writes an error to that response can
 * put it on the error, and in async context, so every log line written while serving the request
 * carries it (`lib/logger.ts`). This module imports nothing of Gemies: the logger reads it.
 */

import { AsyncLocalStorage } from 'node:async_hooks';
import { randomUUID } from 'node:crypto';

export const TRACE_ID_HEADER = 'X-Request-Id';

const CHAT_RUN_PREFIX = 'chatcmpl-';

export interface TraceContext {
  traceId: string;
  /** The code of the last error written to this request's response. */
  errorCode?: string;
}

/** Any response: Express's, or a stand-in that has neither `locals` nor headers. */
export interface TraceCarrier {
  locals?: Record<string, unknown>;
  headersSent?: boolean;
  setHeader?: (name: string, value: string) => unknown;
}

export const traceStorage = new AsyncLocalStorage<TraceContext>();

export const currentTraceId = (): string | undefined => traceStorage.getStore()?.traceId;

export const newRequestId = (): string => `req_${randomUUID()}`;

export const newChatRunId = (): string => `${CHAT_RUN_PREFIX}${randomUUID()}`;

export function traceOf(res: TraceCarrier): TraceContext | undefined {
  return res.locals?.trace as TraceContext | undefined;
}

/** Trace `res` under `traceId`. */
export function beginTrace(res: TraceCarrier, traceId: string): TraceContext {
  const trace: TraceContext = { traceId };
  res.locals ??= {};
  res.locals.trace = trace;
  if (!res.headersSent) res.setHeader?.(TRACE_ID_HEADER, traceId);
  return trace;
}

/**
 * The run id of the chat turn `res` answers: the request's own trace id, which the tracing
 * middleware already issued as a run id for a chat turn. A handler reached without it (a test, a
 * mount that skips the middleware) begins the trace here.
 */
export function chatRunId(res: TraceCarrier): string {
  const traced = traceOf(res);
  if (traced?.traceId.startsWith(CHAT_RUN_PREFIX)) return traced.traceId;
  const runId = newChatRunId();
  if (traced) {
    traced.traceId = runId;
    if (!res.headersSent) res.setHeader?.(TRACE_ID_HEADER, runId);
  } else {
    beginTrace(res, runId);
  }
  return runId;
}

/**
 * An error object about to be written to `res`, with the id to quote for it, and its code noted for
 * the request's span. An id the error already carries is kept: a replayed failure is traced by the
 * request that produced it.
 */
export function tracedError<T extends object>(
  res: TraceCarrier,
  error: T,
): T & { traceId?: string } {
  const trace = traceOf(res);
  if (!trace) return error;
  const { code, traceId } = error as { code?: unknown; traceId?: unknown };
  if (typeof code === 'string') trace.errorCode = code;
  return { ...error, traceId: typeof traceId === 'string' ? traceId : trace.traceId };
}
