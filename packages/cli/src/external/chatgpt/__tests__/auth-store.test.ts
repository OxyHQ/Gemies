import {
  mkdirSync as mkdirSyncReal,
  readFileSync,
  readdirSync,
  rmSync as rmReal,
  statSync,
  writeFileSync,
} from 'node:fs';
import { afterEach, describe, expect, it } from 'vitest';
import { ChatgptAuthStore, type FileOps } from '../auth-store.js';
import { tempStore, tokensAt } from './kit.js';

const cleanups: (() => void)[] = [];
afterEach(() => {
  for (const cleanup of cleanups.splice(0)) cleanup();
});
const fresh = () => {
  const made = tempStore();
  cleanups.push(made.cleanup);
  return made;
};

describe('ChatgptAuthStore', () => {
  it('creates the host id once, as urn:uuid, on disk before any sign-in, and keeps it', () => {
    const { store } = fresh();
    const first = store.host();
    expect(first.hostId).toMatch(/^urn:uuid:[0-9a-f-]{36}$/);
    expect(JSON.parse(readFileSync(store.hostPath, 'utf8')).hostId).toBe(first.hostId);
    expect(store.host().hostId).toBe(first.hostId);
  });

  it('saves the issued client id and account beside the host id', () => {
    const { store } = fresh();
    const { hostId } = store.host();
    store.setClientId('oaiapp_x');
    store.setAccount({ sub: 's', email: 'e@example.com' });
    expect(store.host()).toEqual({
      hostId,
      clientId: 'oaiapp_x',
      account: { sub: 's', email: 'e@example.com' },
    });
  });

  it('keeps tokens in a 0600 file and deletes it on clear, leaving the host id', () => {
    const { store } = fresh();
    store.saveTokens(tokensAt());
    expect(statSync(store.tokensPath).mode & 0o777).toBe(0o600);
    expect(store.tokens()).toEqual(tokensAt());
    const { hostId } = store.host();
    store.clearTokens();
    expect(store.signedIn()).toBe(false);
    expect(store.host().hostId).toBe(hostId);
  });

  it('forces 0600 even when the file already existed with a wider mode', () => {
    const { store } = fresh();
    store.saveTokens(tokensAt());
    writeFileSync(store.tokensPath, readFileSync(store.tokensPath), { mode: 0o644 });
    store.saveTokens(tokensAt({ accessToken: 'access-token-BBBBBBBB' }));
    expect(statSync(store.tokensPath).mode & 0o777).toBe(0o600);
  });

  it('replaces atomically: a failed rename leaves the old file whole and no temp file behind', () => {
    const { store, dir } = fresh();
    store.saveTokens(tokensAt());
    const failing: FileOps = {
      mkdirSync: (path, options) => mkdirSyncReal(path, options),
      writeFileSync: (path, data, options) => writeFileSync(path, data, options),
      chmodSync: () => undefined,
      renameSync: () => {
        throw new Error('disk full');
      },
      rmSync: (path) => rmReal(path),
    };
    const broken = new ChatgptAuthStore(dir, failing);
    expect(() => broken.saveTokens(tokensAt({ refreshToken: 'refresh-token-ROTATED1' }))).toThrow(
      'disk full',
    );
    expect(store.tokens()).toEqual(tokensAt());
    expect(readdirSync(dir).filter((name) => name.endsWith('.tmp'))).toEqual([]);
  });

  it('treats a corrupt or incomplete token file as signed out', () => {
    const { store } = fresh();
    writeFileSync(store.tokensPath, '{"accessToken":"x"}');
    expect(store.tokens()).toBeNull();
    writeFileSync(store.tokensPath, 'not json');
    expect(store.signedIn()).toBe(false);
  });
});
