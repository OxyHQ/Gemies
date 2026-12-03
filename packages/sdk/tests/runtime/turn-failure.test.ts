import { describe, expect, it } from 'vitest';
import { failureDetail, readGemieMeta, traceIdOf } from '../../src/runtime/turn-failure';

/**
 * How a stream chunk is told apart from an answer.
 *
 * The server's stand-in for an answer it could not get is an ordinary content
 * delta with `alia_meta: { synthetic: true, retryable: true }` beside it —
 * and nothing else about it differs from real output. This reader is what the
 * hook consults on every content delta, so its tolerance matters as much as
 * its verdict: a throw here on an odd shape would end the stream.
 */
describe('readGemieMeta', () => {
  it('flags the server’s stand-in as synthetic and retryable', () => {
    expect(readGemieMeta({ alia_meta: { synthetic: true, retryable: true } })).toEqual({
      synthetic: true,
      retryable: true,
    });
  });

  it('honours an explicit refusal to retry', () => {
    expect(readGemieMeta({ alia_meta: { synthetic: true, retryable: false } })).toEqual({
      synthetic: true,
      retryable: false,
    });
  });

  it('keeps only the safe failure code and correlation reference', () => {
    expect(
      readGemieMeta({
        alia_meta: {
          synthetic: true,
          retryable: true,
          error: {
            code: 'RATE_LIMITED',
            reference: 'chatcmpl-safe-reference',
            retryAfter: 10,
          },
        },
      }),
    ).toEqual({
      synthetic: true,
      retryable: true,
      code: 'RATE_LIMITED',
      reference: 'chatcmpl-safe-reference',
      retryAfter: 10,
    });
  });

  it('drops malformed failure detail instead of rendering upstream data', () => {
    expect(
      readGemieMeta({
        alia_meta: {
          synthetic: true,
          error: { code: { provider: 'secret' }, reference: 42, retryAfter: 'soon' },
        },
      }),
    ).toEqual({ synthetic: true, retryable: true });
  });

  it('treats a chunk with no meta as real output', () => {
    expect(readGemieMeta({ choices: [{ delta: { content: 'hi' } }] })).toEqual({
      synthetic: false,
      retryable: true,
    });
  });

  it('defaults retryable to true when the meta leaves it out', () => {
    expect(readGemieMeta({ alia_meta: { synthetic: true } })).toEqual({
      synthetic: true,
      retryable: true,
    });
  });

  it('survives every shape a chunk can have', () => {
    for (const odd of [
      null,
      undefined,
      'text',
      42,
      { alia_meta: null },
      { alia_meta: 'yes' },
      { alia_meta: { synthetic: 'true' } },
    ]) {
      expect(readGemieMeta(odd)).toEqual({ synthetic: false, retryable: true });
    }
  });
});

describe('failureDetail', () => {
  it('names a failed turn by its code and reference, never by the server’s words', () => {
    expect(
      failureDetail({ code: 'TIMEOUT', reference: 'chatcmpl-1', message: 'Slow', traceId: 'x' }),
    ).toBe('TIMEOUT · Ref chatcmpl-1');
  });

  it('keeps a refusal’s words and adds the id of the request', () => {
    expect(
      failureDetail({ code: 'invalid_request', message: 'Too many tools', traceId: 'req_1' }),
    ).toBe('Too many tools · Ref req_1');
  });

  it('says what it has when the server sent no id, or nothing', () => {
    expect(failureDetail({ message: 'Too many tools' })).toBe('Too many tools');
    expect(failureDetail({ code: 'INTERNAL', traceId: 'req_2' })).toBe('INTERNAL · Ref req_2');
    expect(failureDetail({})).toBeUndefined();
  });
});

describe('traceIdOf', () => {
  it('reads the id inside the error object, or beside an error that is a string', () => {
    expect(traceIdOf({ error: { traceId: 'req_1' } })).toBe('req_1');
    expect(traceIdOf({ error: 'Something went wrong!', traceId: 'req_2' })).toBe('req_2');
    expect(traceIdOf({ error: 'Something went wrong!' })).toBeUndefined();
    expect(traceIdOf(null)).toBeUndefined();
  });
});
