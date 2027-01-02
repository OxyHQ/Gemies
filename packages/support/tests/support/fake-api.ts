import { vi } from 'vitest';

export interface Call {
  url: string;
  method: string;
  headers: Record<string, string>;
  body: Record<string, unknown> | undefined;
  signal: AbortSignal | null | undefined;
}

export const delta = (content: string): string =>
  `data: ${JSON.stringify({ choices: [{ delta: { content } }] })}\n\n`;
export const conversation = (conversationId: string): string =>
  `event: alia.conversation\ndata: ${JSON.stringify({ conversationId })}\n\n`;
export const DONE = 'data: [DONE]\n\n';

/** A streaming SSE response whose body arrives in `chunkSize`-character pieces. */
export function sse(frames: readonly string[], chunkSize = 7): Response {
  const bytes = new TextEncoder().encode(frames.join(''));
  let offset = 0;
  const body = new ReadableStream<Uint8Array>({
    pull(controller) {
      if (offset >= bytes.length) {
        controller.close();
        return;
      }
      controller.enqueue(bytes.slice(offset, offset + chunkSize));
      offset += chunkSize;
    },
  });
  return new Response(body, { status: 200, headers: { 'Content-Type': 'text/event-stream' } });
}

export const json = (value: unknown, status = 200): Response =>
  new Response(JSON.stringify(value), { status, headers: { 'Content-Type': 'application/json' } });

type Handler = (call: Call) => Response | Promise<Response>;

/** A `fetch` that records every request and answers from `routes` (`"POST /support/chat"`). */
export function fakeApi(routes: Record<string, Handler>) {
  const calls: Call[] = [];
  const fetch = vi.fn(async (input: string, init?: RequestInit) => {
    const url = new URL(input);
    const call: Call = {
      url: input,
      method: init?.method ?? 'GET',
      headers: { ...(init?.headers as Record<string, string>) },
      body: typeof init?.body === 'string' ? JSON.parse(init.body) : undefined,
      signal: init?.signal,
    };
    calls.push(call);
    const handler = routes[`${call.method} ${url.pathname}`];
    if (handler === undefined) return json({ error: 'not found' }, 404);
    return handler(call);
  });
  return { fetch, calls };
}

export const chatCalls = (calls: readonly Call[]): Call[] =>
  calls.filter((c) => c.url.includes('/support/chat'));

export const flush = async (): Promise<void> => {
  for (let i = 0; i < 5; i += 1) await new Promise((resolve) => setTimeout(resolve, 0));
};
