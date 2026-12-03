/**
 * Talking to OpenAI's Responses API with the person's own ChatGPT plan: the request body, the model
 * list and the server-sent stream. Only api.openai.com is ever called, only with the access token.
 * Text only: no tools run through it (Gemies ADR 0047).
 */
import type { ApiFailure } from './errors.js';

export const RESPONSES_URL = 'https://api.openai.com/v1/responses';
export const MODELS_URL = 'https://api.openai.com/v1/models';

/** Fields OpenAI documents as unsupported on this route: they are removed, never sent. */
export const UNSUPPORTED_FIELDS = [
  'background',
  'conversation',
  'max_output_tokens',
  'max_tool_calls',
  'metadata',
  'moderation',
  'multi_agent',
  'previous_response_id',
  'prompt',
  'prompt_cache_retention',
  'safety_identifier',
  'service_tier',
  'temperature',
  'top_logprobs',
  'top_p',
  'truncation',
  'user',
] as const;

export interface InputMessage {
  readonly role: 'user' | 'assistant';
  readonly content: string;
}

/**
 * The request body: the whole history in `input` (there is no `previous_response_id` here), the
 * system prompt as `instructions`, `store: false` and `stream: true` as OpenAI requires. Anything
 * unsupported in `extra` is dropped; whatever `extra` says, store and stream are fixed.
 */
export function buildResponsesBody(input: {
  readonly model: string;
  readonly instructions?: string;
  readonly input: readonly InputMessage[];
  readonly extra?: Record<string, unknown>;
}): Record<string, unknown> {
  const body: Record<string, unknown> = {
    ...(input.extra ?? {}),
    model: input.model,
    ...(input.instructions ? { instructions: input.instructions } : {}),
    input: input.input.map((turn) => ({ role: turn.role, content: turn.content })),
  };
  for (const field of UNSUPPORTED_FIELDS) delete body[field];
  body.store = false;
  body.stream = true;
  return body;
}

/** The result of one call: the failure carries what OpenAI said, never a token. */
export type ApiResult<T> =
  | { readonly ok: true; readonly value: T }
  | { readonly ok: false; readonly failure: ApiFailure };

async function failureOf(response: Response, emitted: boolean): Promise<ApiFailure> {
  let code: string | undefined;
  let message: string | undefined;
  try {
    const text = (await response.text()).slice(0, 8192);
    const body = JSON.parse(text) as Record<string, unknown>;
    const error = (
      typeof body.error === 'object' && body.error !== null ? body.error : body
    ) as Record<string, unknown>;
    if (typeof error.code === 'string') code = error.code;
    if (typeof error.message === 'string') message = error.message;
    else if (typeof body.detail === 'string') message = body.detail;
  } catch {
    // A body that is not JSON carries nothing we can classify; the status still does.
  }
  return {
    status: response.status,
    ...(code ? { code } : {}),
    ...(message ? { message } : {}),
    emitted,
  };
}

/** The models the person's plan lists, in the order OpenAI gives them. */
export async function listModels(
  fetchFn: typeof fetch,
  accessToken: string,
  signal?: AbortSignal,
): Promise<ApiResult<string[]>> {
  let response: Response;
  try {
    response = await fetchFn(MODELS_URL, {
      headers: { authorization: `Bearer ${accessToken}` },
      ...(signal ? { signal } : {}),
    });
  } catch (err) {
    if (signal?.aborted) throw err;
    return { ok: false, failure: { message: 'network', emitted: false } };
  }
  if (!response.ok) return { ok: false, failure: await failureOf(response, false) };
  let body: unknown;
  try {
    body = await response.json();
  } catch {
    return {
      ok: false,
      failure: { status: response.status, message: 'unreadable', emitted: false },
    };
  }
  const models = (body as { models?: unknown }).models;
  if (!Array.isArray(models)) return { ok: true, value: [] };
  return {
    ok: true,
    value: models
      .filter(
        (model): model is { slug: string; visibility: string } =>
          typeof model === 'object' &&
          model !== null &&
          typeof (model as { slug?: unknown }).slug === 'string' &&
          (model as { visibility?: unknown }).visibility === 'list',
      )
      .map((model) => model.slug),
  };
}

export interface SseEvent {
  readonly event?: string;
  readonly data: string;
}

/** Server-sent events from a byte stream: blank-line separated, `data:` lines joined by newlines. */
export async function* parseSse(body: ReadableStream<Uint8Array>): AsyncGenerator<SseEvent> {
  const decoder = new TextDecoder();
  let buffer = '';
  const reader = body.getReader();
  const block = (raw: string): SseEvent | null => {
    let event: string | undefined;
    const data: string[] = [];
    for (const line of raw.split('\n')) {
      if (line === '' || line.startsWith(':')) continue;
      const colon = line.indexOf(':');
      const field = colon === -1 ? line : line.slice(0, colon);
      const value = colon === -1 ? '' : line.slice(colon + 1).replace(/^ /, '');
      if (field === 'event') event = value;
      else if (field === 'data') data.push(value);
    }
    return data.length === 0 ? null : { ...(event ? { event } : {}), data: data.join('\n') };
  };
  try {
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      buffer = (buffer + decoder.decode(value, { stream: true })).replace(/\r\n/g, '\n');
      for (let end = buffer.indexOf('\n\n'); end !== -1; end = buffer.indexOf('\n\n')) {
        const parsed = block(buffer.slice(0, end));
        buffer = buffer.slice(end + 2);
        if (parsed) yield parsed;
      }
    }
    const rest = block(buffer);
    if (rest) yield rest;
  } finally {
    reader.releaseLock();
  }
}

function errorFields(source: unknown): { code?: string; message?: string } {
  if (typeof source !== 'object' || source === null) return {};
  const record = source as Record<string, unknown>;
  const inner =
    typeof record.error === 'object' && record.error !== null
      ? (record.error as Record<string, unknown>)
      : record;
  return {
    ...(typeof inner.code === 'string' ? { code: inner.code } : {}),
    ...(typeof inner.message === 'string' ? { message: inner.message } : {}),
  };
}

function completedText(response: unknown): string {
  const output = (response as { output?: unknown })?.output;
  if (!Array.isArray(output)) return '';
  let text = '';
  for (const item of output as { type?: string; content?: { type?: string; text?: string }[] }[]) {
    if (item?.type !== 'message' || !Array.isArray(item.content)) continue;
    for (const part of item.content) {
      if (part?.type === 'output_text' && typeof part.text === 'string') text += part.text;
    }
  }
  return text;
}

/**
 * One streamed answer. Forwards `response.output_text.delta` as it arrives and finishes on
 * `response.completed`; `response.failed`, `response.incomplete`, an `error` event, an HTTP error or
 * a stream that ends early are failures, never text.
 */
export async function streamResponse(input: {
  readonly fetch: typeof fetch;
  readonly accessToken: string;
  readonly body: Record<string, unknown>;
  readonly signal: AbortSignal;
  readonly onDelta: (text: string) => void;
}): Promise<ApiResult<string>> {
  let emitted = false;
  let response: Response;
  try {
    response = await input.fetch(RESPONSES_URL, {
      method: 'POST',
      headers: {
        authorization: `Bearer ${input.accessToken}`,
        'content-type': 'application/json',
        accept: 'text/event-stream',
      },
      body: JSON.stringify(input.body),
      signal: input.signal,
    });
  } catch (err) {
    if (input.signal.aborted) throw err;
    return { ok: false, failure: { message: 'network', emitted } };
  }
  if (!response.ok) return { ok: false, failure: await failureOf(response, false) };
  if (!response.body)
    return { ok: false, failure: { status: response.status, message: 'empty', emitted } };

  let text = '';
  try {
    for await (const event of parseSse(response.body)) {
      if (event.data === '[DONE]') continue;
      let data: Record<string, unknown>;
      try {
        data = JSON.parse(event.data) as Record<string, unknown>;
      } catch {
        continue;
      }
      switch (data.type ?? event.event) {
        case 'response.output_text.delta':
          if (typeof data.delta === 'string' && data.delta !== '') {
            emitted = true;
            text += data.delta;
            input.onDelta(data.delta);
          }
          break;
        case 'response.completed':
          return { ok: true, value: text !== '' ? text : completedText(data.response) };
        case 'response.failed':
          return {
            ok: false,
            failure: { ...errorFields((data.response as { error?: unknown })?.error), emitted },
          };
        case 'response.incomplete':
          return {
            ok: false,
            failure: { message: 'incomplete', code: 'response_incomplete', emitted },
          };
        case 'error':
          return { ok: false, failure: { ...errorFields(data), emitted } };
      }
    }
  } catch (err) {
    if (input.signal.aborted) throw err;
    return { ok: false, failure: { message: 'interrupted', code: 'stream_interrupted', emitted } };
  }
  return { ok: false, failure: { message: 'interrupted', code: 'stream_interrupted', emitted } };
}
