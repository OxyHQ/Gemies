import { useMemo } from 'react';
import {
  type AppAssertionHeaders,
  NO_APP_ASSERTION,
  useAppAssertionHeaders,
} from './app-assertion';
import { useGemieRuntime } from './config';
import { useGemieSession } from './session';

/**
 * A refusal or failure from the Gemies API, shaped so the helpers in
 * `error-utils.ts` read it: `status`, and the parsed body under
 * `response.data`.
 */
export class GemieApiError extends Error {
  readonly status: number;
  readonly response: { status: number; data: unknown };

  constructor(status: number, data: unknown, message?: string) {
    super(message ?? `Alia request failed with status ${status}.`);
    this.name = 'GemieApiError';
    this.status = status;
    this.response = { status, data };
  }
}

export interface GemieApiResult<T> {
  status: number;
  data: T;
}

export interface GemieApiRequest {
  params?: Record<string, string | number | undefined>;
  body?: unknown;
  signal?: AbortSignal;
  /**
   * For a route that answers a visitor who is not signed in (`GET /mcp/registry`): the request goes
   * out with the person's bearer when there is one and without it when there is none, instead of
   * failing because nobody is signed in. Leave it out for a route that is the person's own.
   */
  publicRoute?: boolean;
}

/**
 * Alia's REST API for the signed-in person. Authentication, the preflight
 * refresh and the single 401 replay belong to the linked Oxy client; this
 * layer never reads or writes a bearer itself.
 */
export interface GemieApi {
  get<T>(path: string, request?: GemieApiRequest): Promise<GemieApiResult<T>>;
  post<T>(path: string, body?: unknown, request?: GemieApiRequest): Promise<GemieApiResult<T>>;
  patch<T>(path: string, body?: unknown, request?: GemieApiRequest): Promise<GemieApiResult<T>>;
  /** Replaces a resource whole, for the routes that take PUT (the memory profile's sections). */
  put<T>(path: string, body?: unknown, request?: GemieApiRequest): Promise<GemieApiResult<T>>;
  delete<T>(path: string, request?: GemieApiRequest): Promise<GemieApiResult<T>>;
}

function withParams(path: string, params: GemieApiRequest['params']): string {
  if (!params) return path;
  const search = new URLSearchParams();
  for (const [key, value] of Object.entries(params)) {
    if (value !== undefined) search.append(key, String(value));
  }
  const query = search.toString();
  return query === '' ? path : `${path}${path.includes('?') ? '&' : '?'}${query}`;
}

async function readBody(response: Response): Promise<unknown> {
  const text = await response.text().catch(() => '');
  if (text === '') return undefined;
  try {
    return JSON.parse(text);
  } catch {
    return text;
  }
}

/** A request as the linked Oxy client sends it. */
export interface LinkedRequest {
  method: 'GET' | 'POST' | 'PUT' | 'PATCH' | 'DELETE';
  url: string;
  body?: string;
  headers?: Record<string, string>;
  signal?: AbortSignal;
  fetch?: typeof fetch;
}

/** The structural slice of `OxyServices` the API layer needs. */
export interface LinkableOxy {
  createLinkedClient(config: { baseURL: string; receiverSendsNoStore?: boolean }): {
    client: {
      /** A request that needs the person's session. */
      requestAuthenticatedResponse(config: LinkedRequest): Promise<Response>;
      /** A request that carries the session when there is one and goes out without it otherwise. */
      requestResponse(config: LinkedRequest): Promise<Response>;
    };
    dispose(): void;
  };
}

/**
 * Build the API over an Oxy client for `apiUrl`. Exposed for tests and for non-React callers.
 *
 * @param appAssertionHeaders the host's `X-Oxy-App-Assertion` (`app-assertion.ts`), on every request
 */
export function createGemieApi(
  oxyServices: LinkableOxy,
  apiUrl: string,
  appAssertionHeaders: AppAssertionHeaders = NO_APP_ASSERTION,
): GemieApi {
  async function send<T>(
    method: 'GET' | 'POST' | 'PUT' | 'PATCH' | 'DELETE',
    path: string,
    request: GemieApiRequest = {},
  ): Promise<GemieApiResult<T>> {
    const assertion = await appAssertionHeaders();
    // The Gemies API sends `Cache-Control: no-store` on every response, so the browser may use its
    // CORS preflight cache (`@oxy.so/core` >= 7.50; an older core ignores the flag).
    const linked = oxyServices.createLinkedClient({ baseURL: apiUrl, receiverSendsNoStore: true });
    try {
      const headers = {
        ...assertion,
        ...(request.body === undefined ? {} : { 'Content-Type': 'application/json' }),
      };
      const sendRequest = request.publicRoute
        ? linked.client.requestResponse.bind(linked.client)
        : linked.client.requestAuthenticatedResponse.bind(linked.client);
      const response = await sendRequest({
        method,
        url: withParams(path, request.params),
        ...(request.body === undefined ? {} : { body: JSON.stringify(request.body) }),
        ...(Object.keys(headers).length === 0 ? {} : { headers }),
        ...(request.signal ? { signal: request.signal } : {}),
      });
      const data = await readBody(response);
      if (!response.ok) throw new GemieApiError(response.status, data);
      return { status: response.status, data: data as T };
    } finally {
      linked.dispose();
    }
  }

  return {
    get: (path, request) => send('GET', path, request),
    post: (path, body, request) => send('POST', path, { ...request, body: body ?? {} }),
    patch: (path, body, request) => send('PATCH', path, { ...request, body: body ?? {} }),
    put: (path, body, request) => send('PUT', path, { ...request, body: body ?? {} }),
    delete: (path, request) => send('DELETE', path, request),
  };
}

/** Alia's REST API for the nearest runtime's `apiUrl`, as whoever the session is (`useGemieSession`). */
export function useGemieApi(): GemieApi {
  const { oxyServices } = useGemieSession();
  const { apiUrl } = useGemieRuntime();
  const appAssertionHeaders = useAppAssertionHeaders();
  return useMemo(
    () => createGemieApi(oxyServices as LinkableOxy, apiUrl, appAssertionHeaders),
    [oxyServices, apiUrl, appAssertionHeaders],
  );
}
