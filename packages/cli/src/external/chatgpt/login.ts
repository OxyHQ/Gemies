/**
 * `gemies connect … --cli chatgpt`, the sign-in half: Sign in with ChatGPT through a loopback server
 * on this computer. The browser goes to OpenAI, OpenAI redirects back to `127.0.0.1`, and the tokens
 * are exchanged straight with OpenAI and kept in a 0600 file here. Nothing of it reaches Gemies.
 */
import { createServer, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import type { ChatgptAuthStore } from './auth-store.js';
import { createJwksProvider, IdTokenError, validateIdToken, type JwksProvider } from './jwt.js';
import {
  buildAuthorizeUrl,
  exchangeCode,
  ISSUED_CLIENT_ID,
  pkceChallenge,
  randomToken,
  readCallback,
  REQUIRED_SCOPE,
} from './oauth.js';

const STATE_SHAPE = /^[\w-]{16,128}$/;
const DEFAULT_TIMEOUT_MS = 5 * 60 * 1000;

export type LoginResult =
  | { readonly ok: true; readonly email?: string; readonly clientId: string }
  | { readonly ok: false; readonly message: string };

export interface LoginDeps {
  readonly store: ChatgptAuthStore;
  readonly fetch?: typeof fetch;
  /** Opens the authorize URL in the person's browser. Tests drive the callback themselves. */
  readonly openBrowser: (url: string) => void;
  readonly print: (line: string) => void;
  readonly now?: () => number;
  readonly jwks?: JwksProvider;
  readonly random?: (bytes: number) => Buffer;
  readonly timeoutMs?: number;
}

const fail = (message: string): LoginResult => ({ ok: false, message });

function callbackPage(ok: boolean): string {
  const title = ok ? 'Signed in' : 'Sign-in did not finish';
  const body = ok
    ? 'ChatGPT is signed in on this computer. You can close this tab and go back to your terminal.'
    : 'Go back to your terminal to see what happened, then try again.';
  return `<!doctype html><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>${title}</title><style>body{font:16px system-ui,sans-serif;display:grid;place-items:center;min-height:100vh;margin:0;background:#fff;color:#111}@media(prefers-color-scheme:dark){body{background:#111;color:#eee}}main{max-width:26rem;padding:1.5rem}</style><main><h1>${title}</h1><p>${body}</p></main>`;
}

interface Callback {
  readonly code?: string;
  readonly error?: string;
  readonly clientId?: string;
  readonly scope?: string;
}

/** Listens on a random loopback port for the one redirect that carries this attempt's `state`. */
async function listen(
  state: string,
  onResult: (result: Callback) => Promise<boolean>,
): Promise<{ server: Server; port: number }> {
  let used = false;
  const server = createServer((request, response) => {
    const url = new URL(request.url ?? '/', 'http://127.0.0.1');
    if (request.method !== 'GET' || url.pathname !== '/auth/callback') {
      response.writeHead(404).end();
      return;
    }
    if (used) {
      response.writeHead(410).end('Sign-in is no longer active.');
      return;
    }
    // A stray request is turned away without ending the sign-in, so the real redirect still lands.
    const returned = readCallback(url, state);
    if (returned === null) {
      response.writeHead(400).end('This response does not belong to the active sign-in.');
      return;
    }
    used = true;
    void onResult(returned).then((ok) => {
      response
        .writeHead(200, {
          'content-type': 'text/html; charset=utf-8',
          'cache-control': 'no-store',
          'referrer-policy': 'no-referrer',
          'content-security-policy':
            "default-src 'none'; style-src 'unsafe-inline'; base-uri 'none'; frame-ancestors 'none'",
          'x-content-type-options': 'nosniff',
        })
        .end(callbackPage(ok));
    });
  });
  await new Promise<void>((resolve, reject) => {
    server.once('error', reject);
    server.listen(0, '127.0.0.1', resolve);
  });
  return { server, port: (server.address() as AddressInfo).port };
}

export async function signInWithChatgpt(deps: LoginDeps): Promise<LoginResult> {
  const fetchFn = deps.fetch ?? fetch;
  const now = deps.now ?? Date.now;
  const rng = deps.random;
  const token = (bytes: number) => (rng ? randomToken(bytes, rng) : randomToken(bytes));

  // The host id exists, on disk, before anything is sent to OpenAI.
  const host = deps.store.host();
  const saved = deps.store.tokens();
  const issuedClientId = host.clientId;
  const state = token(32);
  const nonce = token(32);
  const verifier = token(64);
  if (!STATE_SHAPE.test(state)) return fail('Could not prepare a safe sign-in. Try again.');

  let settle!: (result: Callback) => void;
  const received = new Promise<Callback>((resolve) => {
    settle = resolve;
  });
  let outcome: LoginResult = fail('Sign-in did not finish.');
  let finish!: () => void;
  const finished = new Promise<void>((resolve) => {
    finish = resolve;
  });

  let listening: { server: Server; port: number };
  try {
    listening = await listen(state, async (result) => {
      settle(result);
      await finished;
      return outcome.ok;
    });
  } catch {
    return fail('Could not start the local sign-in callback on this computer. Try again.');
  }
  const { server, port } = listening;
  const redirectUri = `http://127.0.0.1:${port}/auth/callback`;

  const url = buildAuthorizeUrl({
    ...(issuedClientId ? { issuedClientId } : {}),
    hostId: host.hostId,
    redirectUri,
    state,
    nonce,
    challenge: pkceChallenge(verifier),
    ...(host.account?.email ? { loginHint: host.account.email } : {}),
    ...(saved && !saved.scopes.includes(REQUIRED_SCOPE) ? { promptConsent: true } : {}),
  });

  const timer = setTimeout(
    () => settle({ error: 'timeout' }),
    deps.timeoutMs ?? DEFAULT_TIMEOUT_MS,
  );
  try {
    deps.print('Opening your browser to sign in with ChatGPT. If it does not open, visit:');
    deps.print(url);
    try {
      deps.openBrowser(url);
    } catch {
      // The address was printed above.
    }
    const result = await received;
    outcome = await complete(result);
    return outcome;
  } finally {
    clearTimeout(timer);
    finish();
    // Let the browser get its page, then stop listening.
    setTimeout(() => {
      server.closeAllConnections();
      server.close();
    }, 200).unref();
  }

  async function complete(returned: Callback): Promise<LoginResult> {
    if (returned.error) {
      if (returned.error === 'timeout')
        return fail('Sign-in timed out. Run the command again to retry.');
      return fail(
        returned.error === 'access_denied'
          ? 'ChatGPT sign-in was declined. Run the command again when you are ready.'
          : 'ChatGPT sign-in could not be completed. Run the command again.',
      );
    }
    const code = returned.code;
    const clientId = issuedClientId ?? returned.clientId;
    if (!code || !clientId || !ISSUED_CLIENT_ID.test(clientId)) {
      return fail('ChatGPT registration was incomplete. Run the command again.');
    }
    if (issuedClientId && returned.clientId !== undefined && returned.clientId !== issuedClientId) {
      return fail('ChatGPT answered for a different registration. Run the command again.');
    }
    // Kept as soon as OpenAI issued it: a failed exchange must not register a second client.
    if (!issuedClientId) deps.store.setClientId(clientId);

    const exchanged = await exchangeCode(fetchFn, { clientId, code, verifier, redirectUri }, now());
    if (!exchanged.ok) {
      return fail(
        exchanged.code === 'invalid_grant'
          ? 'OpenAI no longer accepts that sign-in. Run the command again.'
          : exchanged.code === 'network'
            ? 'Could not reach OpenAI to finish signing in. Check your connection and try again.'
            : 'ChatGPT could not complete sign-in. Run the command again.',
      );
    }
    const { tokens } = exchanged;
    if (!tokens.idToken || !tokens.refreshToken) {
      return fail('ChatGPT did not return a verified identity. Run the command again.');
    }
    let identity: { sub: string; email?: string };
    try {
      identity = await validateIdToken(tokens.idToken, {
        clientId,
        nonce,
        now: now(),
        jwks: deps.jwks ?? createJwksProvider(fetchFn, now),
      });
    } catch (err) {
      return fail(
        err instanceof IdTokenError
          ? 'ChatGPT sign-in could not be verified. Run the command again.'
          : "Could not check OpenAI's signing keys. Check your connection and try again.",
      );
    }
    const knownSub = host.account?.sub;
    if (issuedClientId && knownSub && knownSub !== identity.sub) {
      return fail(
        'That is a different ChatGPT account from the one this computer was set up with. Your saved sign-in is unchanged; remove it with `gemies disconnect --forget` to use another account.',
      );
    }
    if (!tokens.scopes.includes(REQUIRED_SCOPE)) {
      return fail(
        'Signed in, but ChatGPT plan usage was not enabled for apps on this account. Run the command again and allow Gemies to use your ChatGPT plan, or use another way to answer.',
      );
    }
    deps.store.saveTokens({
      clientId,
      accessToken: tokens.accessToken,
      refreshToken: tokens.refreshToken,
      expiresAt: now() + tokens.expiresInSeconds * 1000,
      earliestRefreshAt: tokens.earliestRefreshAt,
      scopes: tokens.scopes,
      account: identity,
    });
    deps.store.setAccount(identity);
    return { ok: true, clientId, ...(identity.email ? { email: identity.email } : {}) };
  }
}
