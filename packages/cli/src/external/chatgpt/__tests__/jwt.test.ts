import { describe, expect, it } from 'vitest';
import { IdTokenError, validateIdToken, type IdTokenFailure } from '../jwt.js';
import { CLIENT_ID, idToken, jwk, NOW, staticJwks } from './kit.js';

const expectations = { clientId: CLIENT_ID, nonce: 'nonce-1', now: NOW, jwks: staticJwks() };
const reason = async (
  token: string,
  over: Partial<typeof expectations> = {},
): Promise<IdTokenFailure | 'accepted'> => {
  try {
    await validateIdToken(token, { ...expectations, ...over });
    return 'accepted';
  } catch (err) {
    if (err instanceof IdTokenError) return err.reason;
    throw err;
  }
};

describe('ID token validation', () => {
  it('accepts a genuine token for this client and attempt, and returns who signed in', async () => {
    expect(await validateIdToken(idToken(), expectations)).toEqual({
      sub: 'user-1',
      email: 'person@example.com',
    });
  });
  it('rejects a bad signature (a different key, a tampered body)', async () => {
    expect(await reason(idToken({}, { signWithOtherKey: true }))).toBe('signature');
    expect(await reason(idToken({}, { tamper: true }))).toBe('signature');
  });
  it('rejects the wrong issuer, audience, expiry and nonce', async () => {
    expect(await reason(idToken({ iss: 'https://evil.example' }))).toBe('issuer');
    expect(await reason(idToken({ aud: 'oaiapp_someone_else' }))).toBe('audience');
    expect(await reason(idToken({ exp: Math.floor(NOW / 1000) - 600 }))).toBe('expired');
    expect(await reason(idToken({ nonce: 'replayed' }))).toBe('nonce');
  });
  it('accepts an audience list that includes the client', async () => {
    expect(await reason(idToken({ aud: ['x', CLIENT_ID] }))).toBe('accepted');
  });
  it('rejects a malformed token, an unsupported algorithm and an unknown key', async () => {
    expect(await reason('not-a-jwt')).toBe('malformed');
    expect(await reason('a..b')).toBe('malformed');
    expect(await reason(idToken({}, { header: { alg: 'none' } }))).toBe('algorithm');
    expect(await reason(idToken({}, { header: { alg: 'HS256' } }))).toBe('algorithm');
    expect(await reason(idToken({}, { header: { kid: 'unknown' } }))).toBe('key');
  });
  it('refetches the keys once when a kid is unknown (rotation)', async () => {
    let fetched = 0;
    const jwks = async (options?: { refresh?: boolean }) => {
      fetched += options?.refresh ? 1 : 0;
      return options?.refresh ? [jwk()] : [];
    };
    expect(await reason(idToken(), { jwks })).toBe('accepted');
    expect(fetched).toBe(1);
  });
});
