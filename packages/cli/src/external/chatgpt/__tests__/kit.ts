/** Fixtures for the ChatGPT tests: a signing key, ID tokens and fake OpenAI endpoints. No network. */
import { createSign, generateKeyPairSync, type webcrypto } from 'node:crypto';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { ChatgptAuthStore, type StoredTokens } from '../auth-store.js';
import type { Jwk, JwksProvider } from '../jwt.js';

export const CLIENT_ID = 'oaiapp_test_client-123';
export const NOW = Date.UTC(2026, 11, 3, 12, 0, 0);

const pair = generateKeyPairSync('rsa', { modulusLength: 2048 });
const other = generateKeyPairSync('rsa', { modulusLength: 2048 });
export const KID = 'test-key-1';
export const jwk = (): Jwk => ({
  ...(pair.publicKey.export({ format: 'jwk' }) as webcrypto.JsonWebKey),
  kid: KID,
  alg: 'RS256',
  use: 'sig',
});
export const staticJwks = (): JwksProvider => async () => [jwk()];

const b64 = (value: unknown) => Buffer.from(JSON.stringify(value)).toString('base64url');

export function idToken(
  claims: Record<string, unknown> = {},
  options: { header?: Record<string, unknown>; signWithOtherKey?: boolean; tamper?: boolean } = {},
): string {
  const header = b64({ alg: 'RS256', typ: 'JWT', kid: KID, ...(options.header ?? {}) });
  const body = b64({
    iss: 'https://auth.openai.com',
    aud: CLIENT_ID,
    exp: Math.floor(NOW / 1000) + 3600,
    iat: Math.floor(NOW / 1000),
    nonce: 'nonce-1',
    sub: 'user-1',
    email: 'person@example.com',
    ...claims,
  });
  const signer = createSign('RSA-SHA256');
  signer.update(`${header}.${body}`);
  const signature = signer
    .sign(options.signWithOtherKey ? other.privateKey : pair.privateKey)
    .toString('base64url');
  return options.tamper
    ? `${header}.${b64({ sub: 'attacker' })}.${signature}`
    : `${header}.${body}.${signature}`;
}

export function tempStore(): { store: ChatgptAuthStore; dir: string; cleanup: () => void } {
  const dir = mkdtempSync(join(tmpdir(), 'gemies-chatgpt-'));
  return {
    store: new ChatgptAuthStore(dir),
    dir,
    cleanup: () => rmSync(dir, { recursive: true, force: true }),
  };
}

export const tokensAt = (overrides: Partial<StoredTokens> = {}): StoredTokens => ({
  clientId: CLIENT_ID,
  accessToken: 'access-token-AAAAAAAA',
  refreshToken: 'refresh-token-AAAAAAAA',
  expiresAt: NOW + 3_600_000,
  earliestRefreshAt: null,
  scopes: ['openid', 'chatgpt.tokens.use.direct'],
  account: { sub: 'user-1', email: 'person@example.com' },
  ...overrides,
});

export interface Call {
  url: string;
  method: string;
  headers: Record<string, string>;
  body: string;
  signal?: AbortSignal;
}

export type Handler = (call: Call) => Response | Promise<Response>;

/** A `fetch` that records every call and answers with `handler`: the only "network" tests have. */
export function fakeFetch(handler: Handler): { fetch: typeof fetch; calls: Call[] } {
  const calls: Call[] = [];
  const fn = (async (input: string | URL | Request, init?: RequestInit) => {
    const headers: Record<string, string> = {};
    new Headers(init?.headers).forEach((value, key) => {
      headers[key] = value;
    });
    const call: Call = {
      url: String(input),
      method: init?.method ?? 'GET',
      headers,
      body: typeof init?.body === 'string' ? init.body : '',
      ...(init?.signal ? { signal: init.signal } : {}),
    };
    calls.push(call);
    return handler(call);
  }) as typeof fetch;
  return { fetch: fn, calls };
}

export const json = (body: unknown, status = 200): Response =>
  new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } });

export const tokenResponse = (overrides: Record<string, unknown> = {}) => ({
  access_token: 'access-token-NEWNEWNEW',
  refresh_token: 'refresh-token-NEWNEWNEW',
  id_token: idToken(),
  token_type: 'Bearer',
  expires_in: 3600,
  scope: 'openid profile email offline_access resource.invoke chatgpt.tokens.use.direct',
  ...overrides,
});

/** A server-sent-event body from `[type, data]` pairs, optionally split into odd-sized chunks. */
export function sse(events: readonly Record<string, unknown>[], chunk = 0): Response {
  const text = events
    .map((event) => `event: ${String(event.type)}\ndata: ${JSON.stringify(event)}\n\n`)
    .join('');
  const bytes = new TextEncoder().encode(text);
  const stream = new ReadableStream<Uint8Array>({
    start(controller) {
      if (chunk <= 0) controller.enqueue(bytes);
      else
        for (let i = 0; i < bytes.length; i += chunk) controller.enqueue(bytes.slice(i, i + chunk));
      controller.close();
    },
  });
  return new Response(stream, { status: 200, headers: { 'content-type': 'text/event-stream' } });
}

export const delta = (text: string) => ({ type: 'response.output_text.delta', delta: text });
export const completed = { type: 'response.completed', response: { output: [] } };
