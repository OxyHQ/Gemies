import { describe, expect, it } from 'vitest';
import {
  boundFallbackHistory,
  creditsFallbackConfig,
  deviceHashOf,
  fallbackDay,
  fallbackUsageField,
} from '../credits-fallback.js';

describe('creditsFallbackConfig', () => {
  it('is on by default with a $0.05 day, three times that per device', () => {
    expect(creditsFallbackConfig({})).toMatchObject({
      enabled: true,
      accountDailyCredits: 50,
      deviceDailyCredits: 150,
    });
  });

  it('is switched off only by an explicit false, and follows the account budget', () => {
    expect(creditsFallbackConfig({ CREDITS_FALLBACK_ENABLED: 'false' }).enabled).toBe(false);
    expect(creditsFallbackConfig({ CREDITS_FALLBACK_DAILY_CREDITS: '20' })).toMatchObject({
      accountDailyCredits: 20,
      deviceDailyCredits: 60,
    });
  });

  it('ignores a budget that is not a positive whole number', () => {
    expect(
      creditsFallbackConfig({ CREDITS_FALLBACK_DAILY_CREDITS: '-3' }).accountDailyCredits,
    ).toBe(50);
    expect(
      creditsFallbackConfig({ CREDITS_FALLBACK_DAILY_CREDITS: 'lots' }).accountDailyCredits,
    ).toBe(50);
  });
});

describe('deviceHashOf', () => {
  it('never contains the address, is stable within a day and differs between days', () => {
    const today = deviceHashOf({ ip: '203.0.113.7' }, '2026-12-03');
    expect(today).not.toContain('203.0.113.7');
    expect(deviceHashOf({ ip: '203.0.113.7' }, '2026-12-03')).toBe(today);
    expect(deviceHashOf({ ip: '203.0.113.7' }, '2026-12-04')).not.toBe(today);
    expect(deviceHashOf({ ip: '203.0.113.8' }, '2026-12-03')).not.toBe(today);
  });

  it('is null when the address is unknown', () => {
    expect(deviceHashOf({ ip: undefined }, '2026-12-03')).toBeNull();
  });
});

describe('fallbackDay', () => {
  it('is the UTC day', () => {
    expect(fallbackDay(new Date('2026-12-03T23:59:59-05:00'))).toBe('2026-12-04');
  });
});

describe('fallbackUsageField', () => {
  it('names the fallback only for a fallback reservation', () => {
    expect(fallbackUsageField(null)).toEqual({});
    expect(fallbackUsageField({ fallback: { day: 'd' } } as never)).toEqual({
      fallback: { reason: 'credits', tools: 'paused' },
    });
  });
});

describe('boundFallbackHistory', () => {
  const msg = (role: string, content = role) => ({ role, content });

  it('keeps the system message and the latest messages, starting on a person’s message', () => {
    const history = [
      msg('system'),
      msg('user', 'a'),
      msg('assistant', 'b'),
      msg('tool', 'orphan result'),
      msg('assistant', 'c'),
      msg('user', 'd'),
    ];
    expect(boundFallbackHistory(history, 3).map((m) => m.content)).toEqual(['system', 'd']);
    expect(boundFallbackHistory(history, 5).map((m) => m.content)).toEqual([
      'system',
      'a',
      'b',
      'orphan result',
      'c',
      'd',
    ]);
  });

  it('bounds a history that has no system message', () => {
    expect(
      boundFallbackHistory([msg('user', 'a'), msg('assistant', 'b'), msg('user', 'c')], 1),
    ).toEqual([msg('user', 'c')]);
  });
});
