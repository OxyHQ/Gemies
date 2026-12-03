import { KaanaError } from '@kaana.ai/sdk';
import { describe, expect, it } from 'vitest';
import { toAliaError } from '../../errors/failover-error.js';
import { SSEWriter } from '../../chat/sse-writer.js';
import { providerUsageResetsAt } from '../classify.js';

const NOW = Date.parse('2026-12-03T10:00:00Z');
const refusal = (code: string, retryAfterMs?: number) =>
  new KaanaError({
    code,
    message: code,
    retryable: false,
    ...(retryAfterMs === undefined ? {} : { retryAfterMs }),
  } as never);

describe('which failures are a usage limit with a reset time', () => {
  it.each(['rate_limited', 'quota_exceeded'])('%s with a wait says when', (code) => {
    expect(providerUsageResetsAt(refusal(code, 3_600_000), NOW)).toEqual(new Date(NOW + 3_600_000));
  });

  it('reads it through the product error the route answers with', () => {
    expect(providerUsageResetsAt(toAliaError(refusal('quota_exceeded', 120_000)), NOW)).toEqual(
      new Date(NOW + 120_000),
    );
  });

  it.each([
    ['no time given', refusal('quota_exceeded')],
    ['a rate blip', refusal('rate_limited', 5_000)],
    ['a time nobody waits for', refusal('quota_exceeded', 30 * 24 * 3_600_000)],
    ['another kind of failure', refusal('provider_overloaded', 3_600_000)],
    ['an error that only mentions a limit', new Error('usage limit, try again in 1 hour')],
  ])('is none for %s', (_name, error) => {
    expect(providerUsageResetsAt(error, NOW)).toBeNull();
  });
});

describe('a limit on an open stream', () => {
  it('keeps what the client’s dialog reads', () => {
    const written: string[] = [];
    const res = { write: (chunk: string) => written.push(chunk), end: () => undefined };
    const limit = {
      suggestedAction: 'wait',
      details: { limitType: 'usage_window', current: 150, limit: 150 },
      resetsAt: '2026-12-03T12:00:00.000Z',
      autoResume: false,
    };
    new SSEWriter(res as never).writeError({ code: 'USAGE_WINDOW_EXCEEDED', ...limit });
    expect(JSON.parse(written[0].slice('data: '.length)).error).toMatchObject(limit);
  });
});
