import { describe, expect, it } from 'vitest';
import { createEgressLimits, type EgressUsage } from '../limits.js';

describe('what a computer carries at most', () => {
  it('caps connections at once and new ones a minute', () => {
    let at = Date.parse('2026-12-04T10:00:00Z');
    const limits = createEgressLimits({ now: () => at, maxStreams: 2, maxOpensPerMinute: 3 });
    expect([limits.open(), limits.open(), limits.open()]).toEqual([true, true, false]);
    limits.closed();
    expect(limits.open()).toBe(true);
    limits.closed();
    // Three opened within the minute: the next one waits, with a slot free.
    expect(limits.open()).toBe(false);
    at += 61_000;
    expect(limits.open()).toBe(true);
  });

  it('keeps the day’s bytes across restarts and starts again the next day', () => {
    let at = Date.parse('2026-12-04T10:00:00Z');
    let saved: EgressUsage | undefined;
    const store = {
      load: () => saved,
      save: (usage: EgressUsage) => {
        saved = usage;
      },
    };
    const first = createEgressLimits({ now: () => at, store, maxBytesPerDay: 100 });
    expect(first.spend(60)).toBe(true);
    first.flush();

    const second = createEgressLimits({ now: () => at, store, maxBytesPerDay: 100 });
    expect(second.usedToday()).toBe(60);
    expect(second.spend(41)).toBe(false);
    expect(second.open()).toBe(false);

    at = Date.parse('2026-12-05T00:00:01Z');
    expect(second.usedToday()).toBe(0);
    expect(second.open()).toBe(true);
  });
});
