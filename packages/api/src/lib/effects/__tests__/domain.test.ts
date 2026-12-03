import { describe, expect, it } from 'vitest';
import { parseCommandId } from '../../../domain/command-receipts';
import { effectRetryDelayMs } from '../../../domain/effect-outbox';

describe('effectRetryDelayMs', () => {
  it('doubles from five seconds with equal jitter', () => {
    expect(effectRetryDelayMs(1, 0)).toBe(2_500);
    expect(effectRetryDelayMs(1, 1)).toBe(5_000);
    expect(effectRetryDelayMs(2, 1)).toBe(10_000);
    expect(effectRetryDelayMs(3, 1)).toBe(20_000);
  });

  it('never waits more than an hour, however many attempts have failed', () => {
    expect(effectRetryDelayMs(40, 1)).toBe(3_600_000);
    expect(effectRetryDelayMs(40, 0)).toBe(1_800_000);
  });

  it('treats an attempt count below one as the first', () => {
    expect(effectRetryDelayMs(0, 1)).toBe(5_000);
  });
});

describe('parseCommandId', () => {
  it('accepts a UUID and the characters a client id is built from', () => {
    expect(parseCommandId('3f2b8c1e-6a4d-4e0b-9a57-0c1d2e3f4a5b')).not.toBeNull();
    expect(parseCommandId('create-gemie_2026.12:03')).toBe('create-gemie_2026.12:03');
  });

  it.each([
    undefined,
    null,
    42,
    '',
    'short',
    'has space in it',
    'x'.repeat(129),
    'émoji-ключ-0001',
  ])('refuses %j', (value) => {
    expect(parseCommandId(value)).toBeNull();
  });
});
