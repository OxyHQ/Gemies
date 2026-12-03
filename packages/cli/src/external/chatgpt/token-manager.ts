/**
 * Hands out a valid access token and renews it. The refresh token rotates: every renewal returns a
 * new one and invalidates the old, so renewals are serialised (one at a time, in this process) and
 * write the access token, refresh token, expiry and scopes together, atomically. A refresh token
 * OpenAI says is dead, or a grant that lost plan usage, signs this computer out: the tokens are
 * deleted and nothing is served until `gemies connect --cli chatgpt` signs in again. A network
 * failure or a 5xx never deletes anything.
 */
import type { ChatgptAuthStore, StoredTokens } from './auth-store.js';
import { ChatgptTurnError, RECONNECT_HINT } from './errors.js';
import { REQUIRED_SCOPE, refreshTokens, TERMINAL_REFRESH_ERRORS } from './oauth.js';

/** Renew when the access token has less than this left. */
export const REFRESH_LEAD_MS = 60_000;

export interface TokenManagerDeps {
  readonly store: ChatgptAuthStore;
  readonly fetch?: typeof fetch;
  readonly now?: () => number;
  readonly log?: (message: string) => void;
}

const SIGNED_OUT = `This computer is signed out of ChatGPT. ${RECONNECT_HINT}`;

export class TokenManager {
  private chain: Promise<unknown> = Promise.resolve();
  private readonly fetchFn: typeof fetch;
  private readonly now: () => number;

  constructor(private readonly deps: TokenManagerDeps) {
    this.fetchFn = deps.fetch ?? fetch;
    this.now = deps.now ?? Date.now;
  }

  signedIn(): boolean {
    return this.deps.store.signedIn();
  }

  /** Every secret this manager has seen: callers redact messages against them. */
  secrets(): string[] {
    const tokens = this.deps.store.tokens();
    return tokens ? [tokens.accessToken, tokens.refreshToken] : [];
  }

  /**
   * A usable access token. `rejected` is one OpenAI just refused: it is renewed even if it looks
   * fresh, unless a newer one is already stored (another renewal got there first).
   */
  accessToken(options: { rejected?: string } = {}): Promise<string> {
    const run = this.chain.then(() => this.locked(options.rejected));
    this.chain = run.catch(() => undefined);
    return run;
  }

  private async locked(rejected: string | undefined): Promise<string> {
    // Read inside the lock: a renewal that finished meanwhile is not repeated.
    const tokens = this.deps.store.tokens();
    if (!tokens) throw new ChatgptTurnError('signin_required', SIGNED_OUT);
    if (!tokens.scopes.includes(REQUIRED_SCOPE)) {
      this.deps.store.clearTokens();
      throw new ChatgptTurnError(
        'signin_required',
        `ChatGPT plan usage is not enabled for Gemies on this account. ${RECONNECT_HINT}`,
      );
    }
    const now = this.now();
    const expiring = tokens.expiresAt - now <= REFRESH_LEAD_MS;
    const refused = rejected !== undefined && rejected === tokens.accessToken;
    if (!expiring && !refused) return tokens.accessToken;
    // OpenAI may say when renewing becomes possible; before that, a token that still works is used.
    if (tokens.earliestRefreshAt !== null && tokens.earliestRefreshAt > now) {
      if (tokens.expiresAt > now && !refused) return tokens.accessToken;
      throw new ChatgptTurnError(
        'upstream',
        'ChatGPT cannot renew this sign-in yet. Try again shortly.',
      );
    }
    return (await this.renew(tokens)).accessToken;
  }

  private async renew(tokens: StoredTokens): Promise<StoredTokens> {
    const result = await refreshTokens(
      this.fetchFn,
      { clientId: tokens.clientId, refreshToken: tokens.refreshToken },
      this.now(),
    );
    if (!result.ok) {
      if (TERMINAL_REFRESH_ERRORS.has(result.code)) {
        this.deps.store.clearTokens();
        this.deps.log?.('The ChatGPT sign-in was revoked or expired; signed out on this computer.');
        throw new ChatgptTurnError(
          'signin_required',
          `Your ChatGPT sign-in expired or was disconnected. ${RECONNECT_HINT}`,
        );
      }
      if (result.code === 'invalid_client') {
        throw new ChatgptTurnError(
          'upstream',
          "OpenAI rejected this computer's ChatGPT registration. Update `@gemies/cli` or sign in again.",
        );
      }
      throw new ChatgptTurnError(
        'upstream',
        'Could not renew the ChatGPT sign-in right now. It will be retried.',
      );
    }
    const { tokens: fresh } = result;
    // The refresh token must come back: without a replacement the old one is spent.
    if (!fresh.refreshToken) {
      throw new ChatgptTurnError('upstream', 'ChatGPT returned an unusable renewal. Try again.');
    }
    const next: StoredTokens = {
      clientId: tokens.clientId,
      accessToken: fresh.accessToken,
      refreshToken: fresh.refreshToken,
      expiresAt: this.now() + fresh.expiresInSeconds * 1000,
      earliestRefreshAt: fresh.earliestRefreshAt,
      scopes: fresh.scopes,
      account: tokens.account,
    };
    this.deps.store.saveTokens(next);
    if (!next.scopes.includes(REQUIRED_SCOPE)) {
      this.deps.store.clearTokens();
      throw new ChatgptTurnError(
        'signin_required',
        `ChatGPT plan usage is no longer enabled for Gemies on this account. ${RECONNECT_HINT}`,
      );
    }
    return next;
  }
}
