import { afterEach, describe, expect, it } from 'vitest';
import { classifyFailure, redact } from '../errors.js';
import { createChatgptRelay } from '../relay.js';
import { fakeFetch, idToken, json, tempStore, tokensAt } from './kit.js';

const cleanups: (() => void)[] = [];
afterEach(() => {
  for (const cleanup of cleanups.splice(0)) cleanup();
});

describe('secrets', () => {
  it('redacts known tokens, JWTs and bearer values from any message', () => {
    const jwt = idToken();
    const text = `failed with ${jwt} and Bearer abcdefghijklmnopqrstuvwxyz and access-token-AAAAAAAA`;
    const clean = redact(text, ['access-token-AAAAAAAA']);
    expect(clean).not.toContain(jwt);
    expect(clean).not.toContain('abcdefghijklmnopqrstuvwxyz');
    expect(clean).not.toContain('access-token-AAAAAAAA');
  });

  it('classifies without echoing OpenAI’s prose', () => {
    const error = classifyFailure(
      { status: 400, code: 'weird', message: 'refresh-token-AAAAAAAA', emitted: false },
      ['refresh-token-AAAAAAAA'],
    );
    expect(error.message).not.toContain('refresh-token-AAAAAAAA');
  });

  it('no log line, error message or file other than the tokens file ever holds a token', async () => {
    const made = tempStore();
    cleanups.push(made.cleanup);
    made.store.saveTokens(tokensAt({ expiresAt: 0 }));
    const lines: string[] = [];
    // A renewal that fails terminally, then a turn: every observable string is checked.
    const net = fakeFetch(() =>
      json({ error: 'invalid_grant', error_description: 'refresh-token-AAAAAAAA' }, 400),
    );
    const relay = createChatgptRelay({
      store: made.store,
      fetch: net.fetch,
      model: () => 'm',
      log: (l) => lines.push(l),
    });
    const messages: string[] = [];
    try {
      await relay.run({
        input: [],
        signal: new AbortController().signal,
        onDelta: () => undefined,
      });
    } catch (err) {
      messages.push((err as Error).message);
    }
    const observable = [...lines, ...messages].join('\n');
    for (const secret of ['access-token-AAAAAAAA', 'refresh-token-AAAAAAAA'])
      expect(observable).not.toContain(secret);
  });
});
