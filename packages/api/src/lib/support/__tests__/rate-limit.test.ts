import { beforeEach, describe, expect, it, vi } from 'vitest';
import { resetLocalWindows } from '../../sliding-window-limiter.js';
import { admitSupportRequest, resetSupportRateLimits } from '../rate-limit.js';

vi.mock('../../logger.js', () => {
  const child = { info: vi.fn(), warn: vi.fn(), error: vi.fn(), debug: vi.fn() };
  return { createLogger: () => child, log: new Proxy({}, { get: () => child }) };
});

const ip = (id: string) => ({ kind: 'ip' as const, id });
const session = (id: string) => ({ kind: 'session' as const, id });

beforeEach(() => {
  resetLocalWindows();
  resetSupportRateLimits();
});

describe('the unmetered lane’s pacing', () => {
  it('admits a burst up to the minute’s cap and then says when to return', async () => {
    const budget = { perMinute: 3, perDay: 100 };
    for (let i = 0; i < 3; i += 1) {
      expect(await admitSupportRequest('chat', [ip('1.1.1.1')], budget)).toEqual({ allowed: true });
    }
    const refused = await admitSupportRequest('chat', [ip('1.1.1.1')], budget);
    expect(refused.allowed).toBe(false);
    if (!refused.allowed) expect(refused.retryAfterSeconds).toBeGreaterThan(0);
  });

  it('stops at the day’s cap even when each minute is quiet', async () => {
    const budget = { perMinute: 1_000, perDay: 4 };
    const now = Date.UTC(2027, 0, 2, 12);
    for (let i = 0; i < 4; i += 1) {
      expect((await admitSupportRequest('chat', [ip('2.2.2.2')], budget, now)).allowed).toBe(true);
    }
    const refused = await admitSupportRequest('chat', [ip('2.2.2.2')], budget, now);
    expect(refused).toMatchObject({ allowed: false, retryAfterSeconds: 12 * 3600 });
    // The next UTC day starts a fresh count.
    expect(
      (await admitSupportRequest('chat', [ip('2.2.2.2')], budget, now + 13 * 3600_000)).allowed,
    ).toBe(true);
  });

  it('needs every key to admit: a fresh session does not escape a spent address', async () => {
    const budget = { perMinute: 2, perDay: 100 };
    await admitSupportRequest('chat', [ip('3.3.3.3'), session('a')], budget);
    await admitSupportRequest('chat', [ip('3.3.3.3'), session('b')], budget);
    const third = await admitSupportRequest('chat', [ip('3.3.3.3'), session('c')], budget);
    expect(third.allowed).toBe(false);
    // Another address is its own budget.
    expect((await admitSupportRequest('chat', [ip('4.4.4.4'), session('c')], budget)).allowed).toBe(
      true,
    );
  });

  it('keeps chat and hand-off budgets apart', async () => {
    const budget = { perMinute: 1, perDay: 1 };
    expect((await admitSupportRequest('chat', [ip('5.5.5.5')], budget)).allowed).toBe(true);
    expect((await admitSupportRequest('handoff', [ip('5.5.5.5')], budget)).allowed).toBe(true);
    expect((await admitSupportRequest('chat', [ip('5.5.5.5')], budget)).allowed).toBe(false);
  });
});
