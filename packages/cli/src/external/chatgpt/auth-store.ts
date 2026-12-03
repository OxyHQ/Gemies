/**
 * What this computer keeps of its ChatGPT sign-in, in two files beside the agent state, both readable
 * by their owner only (0600) and always replaced atomically (a temp file, then a rename):
 *
 *  - `chatgpt-host.json`: the host id, the client id OpenAI issued and who signed in. Not secret, and
 *    kept across sign-outs: OpenAI wants the same host and the same client for the same computer.
 *  - `chatgpt-tokens.json`: the access and refresh tokens. They go only to auth.openai.com and
 *    api.openai.com; this file is the only place they rest, and `disconnect` deletes it.
 */
import { randomUUID } from 'node:crypto';
import {
  chmodSync,
  mkdirSync,
  readFileSync,
  renameSync,
  rmSync,
  writeFileSync,
  type PathLike,
} from 'node:fs';
import { join } from 'node:path';

export const HOST_FILE = 'chatgpt-host.json';
export const TOKENS_FILE = 'chatgpt-tokens.json';

/** The file operations the store uses; tests replace them to prove a failure leaves the old file. */
export interface FileOps {
  mkdirSync(path: PathLike, options: { recursive: true; mode: number }): unknown;
  writeFileSync(path: PathLike, data: string, options: { mode: number }): void;
  chmodSync(path: PathLike, mode: number): void;
  renameSync(from: PathLike, to: PathLike): void;
  rmSync(path: PathLike, options: { force: true }): void;
}

const realOps: FileOps = { mkdirSync, writeFileSync, chmodSync, renameSync, rmSync };

export interface ChatgptAccount {
  /** OpenAI's opaque subject id, from the validated ID token. */
  readonly sub: string;
  readonly email?: string;
}

export interface ChatgptHost {
  /** `urn:uuid:<uuidv4>`, generated once and persisted before the first sign-in. */
  readonly hostId: string;
  /** The client id OpenAI issued for this computer's registration; absent before the first sign-in. */
  readonly clientId?: string;
  readonly account?: ChatgptAccount;
}

export interface StoredTokens {
  /** The client the tokens were issued to: refreshing presents this one, never `dynamic_agent_client`. */
  readonly clientId: string;
  readonly accessToken: string;
  readonly refreshToken: string;
  /** Epoch milliseconds the access token stops working. */
  readonly expiresAt: number;
  /** Epoch ms before which OpenAI will not renew (`earliest_refresh_at`), or null. */
  readonly earliestRefreshAt: number | null;
  readonly scopes: readonly string[];
  readonly account: ChatgptAccount;
}

const HOST_ID = /^urn:uuid:[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;

const isString = (value: unknown): value is string => typeof value === 'string' && value !== '';

function parseAccount(value: unknown): ChatgptAccount | undefined {
  if (typeof value !== 'object' || value === null) return undefined;
  const { sub, email } = value as Record<string, unknown>;
  if (!isString(sub)) return undefined;
  return { sub, ...(isString(email) ? { email } : {}) };
}

/** Writes `value` so a reader sees the old file or the new one, never half of either. */
export function writeJsonAtomic(
  path: string,
  value: unknown,
  ops: FileOps = realOps,
  random: () => string = randomUUID,
): void {
  const dir = join(path, '..');
  const temp = `${path}.${process.pid}.${random()}.tmp`;
  try {
    ops.mkdirSync(dir, { recursive: true, mode: 0o700 });
    ops.writeFileSync(temp, `${JSON.stringify(value)}\n`, { mode: 0o600 });
    // Asserted, not assumed: the mode of a created file depends on the umask and the platform.
    ops.chmodSync(temp, 0o600);
    ops.renameSync(temp, path);
  } catch (err) {
    try {
      ops.rmSync(temp, { force: true });
    } catch {
      // Nothing left to clean.
    }
    throw err;
  }
}

function readJson(path: string): unknown {
  try {
    return JSON.parse(readFileSync(path, 'utf8'));
  } catch {
    return null;
  }
}

export class ChatgptAuthStore {
  readonly hostPath: string;
  readonly tokensPath: string;

  constructor(
    readonly dir: string,
    private readonly ops: FileOps = realOps,
  ) {
    this.hostPath = join(dir, HOST_FILE);
    this.tokensPath = join(dir, TOKENS_FILE);
  }

  /**
   * The host record, created and persisted on first use. Called before the first sign-in starts, so
   * the id OpenAI sees is the one this computer will present for as long as it exists.
   */
  host(): ChatgptHost {
    const raw = readJson(this.hostPath) as Record<string, unknown> | null;
    if (raw && typeof raw.hostId === 'string' && HOST_ID.test(raw.hostId)) {
      const account = parseAccount(raw.account);
      return {
        hostId: raw.hostId,
        ...(isString(raw.clientId) ? { clientId: raw.clientId } : {}),
        ...(account ? { account } : {}),
      };
    }
    const created: ChatgptHost = { hostId: `urn:uuid:${randomUUID()}` };
    writeJsonAtomic(this.hostPath, created, this.ops);
    return created;
  }

  private updateHost(change: Partial<ChatgptHost>): ChatgptHost {
    const next = { ...this.host(), ...change };
    writeJsonAtomic(this.hostPath, next, this.ops);
    return next;
  }

  /** Saves the client id OpenAI issued, reused by every later sign-in and refresh. */
  setClientId(clientId: string): void {
    this.updateHost({ clientId });
  }

  setAccount(account: ChatgptAccount): void {
    this.updateHost({ account });
  }

  /** Forgets the registration (not the host id): the next sign-in registers again. */
  clearRegistration(): void {
    const { hostId } = this.host();
    writeJsonAtomic(this.hostPath, { hostId }, this.ops);
  }

  tokens(): StoredTokens | null {
    const raw = readJson(this.tokensPath) as Record<string, unknown> | null;
    if (!raw) return null;
    const account = parseAccount(raw.account);
    if (
      !isString(raw.clientId) ||
      !isString(raw.accessToken) ||
      !isString(raw.refreshToken) ||
      typeof raw.expiresAt !== 'number' ||
      !Number.isFinite(raw.expiresAt) ||
      !(raw.earliestRefreshAt === null || typeof raw.earliestRefreshAt === 'number') ||
      !Array.isArray(raw.scopes) ||
      !raw.scopes.every((scope) => typeof scope === 'string') ||
      !account
    ) {
      return null;
    }
    return {
      clientId: raw.clientId,
      accessToken: raw.accessToken,
      refreshToken: raw.refreshToken,
      expiresAt: raw.expiresAt,
      earliestRefreshAt: raw.earliestRefreshAt,
      scopes: raw.scopes as string[],
      account,
    };
  }

  /** Replaces every field together: a refresh rotates the refresh token, so a half-write loses it. */
  saveTokens(tokens: StoredTokens): void {
    writeJsonAtomic(this.tokensPath, tokens, this.ops);
  }

  clearTokens(): void {
    this.ops.rmSync(this.tokensPath, { force: true });
  }

  signedIn(): boolean {
    return this.tokens() !== null;
  }
}
