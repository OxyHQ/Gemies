import { describe, expect, it } from 'vitest';
import {
  chargeEurMicros,
  checkMargin,
  lineFeeDue,
  microsPerCredit,
  netOfVat,
  periodOf,
  splitSeconds,
  takeFifo,
  totalCostUsdMicros,
} from '../domain/phone-billing.js';

describe('VAT', () => {
  it('takes VAT out of a VAT-included price', () => {
    // EUR 0.20 including 21% Spanish VAT is about EUR 0.165 net.
    expect(netOfVat(200_000, 0.21)).toBeCloseTo(165_289, 0);
    expect(netOfVat(250_000, 0.21)).toBeCloseTo(206_612, 0);
    expect(netOfVat(250_000, 0)).toBe(250_000);
  });
});

describe('the margin guard', () => {
  const cost = { platform: 4_000, voiceModel: 80_000, carrier: 12_000 };
  it('adds the cost components, in USD', () => {
    expect(totalCostUsdMicros(cost)).toBe(96_000);
  });

  it('requires the net price to be at least cost × (1 + margin), in EUR', () => {
    const base = { vatRate: 0.21, costUsdMicros: cost, fxUsdToEur: 0.95, minMargin: 1.0 };
    // 96,000 USD-micros × 0.95 = 91,200 EUR-micros; doubled: 182,400. EUR 0.25 gross is 206,612 net.
    const passes = checkMargin({ ...base, retailGrossEurMicros: 250_000 });
    expect(passes.ok).toBe(true);
    expect(passes.costEurMicros).toBeCloseTo(91_200, 6);
    expect(passes.requiredNetEurMicros).toBeCloseTo(182_400, 6);
    // EUR 0.20 gross (165,289 net) does not.
    expect(checkMargin({ ...base, retailGrossEurMicros: 200_000 }).ok).toBe(false);
  });

  it('is exact at the boundary and moves with the margin and the exchange rate', () => {
    const input = {
      retailGrossEurMicros: 242_000,
      vatRate: 0.21,
      costUsdMicros: { platform: 0, voiceModel: 100_000, carrier: 0 },
      fxUsdToEur: 1,
      minMargin: 1.0,
    };
    // Net is exactly 200,000 = 2 × 100,000.
    expect(checkMargin(input).ok).toBe(true);
    expect(checkMargin({ ...input, minMargin: 1.01 }).ok).toBe(false);
    expect(checkMargin({ ...input, fxUsdToEur: 1.01 }).ok).toBe(false);
  });
});

describe('charging', () => {
  it('prorates a per-minute rate by the second, rounding up to a micro-euro', () => {
    expect(chargeEurMicros(250_000, 60)).toBe(250_000);
    expect(chargeEurMicros(250_000, 1)).toBe(4_167);
    expect(chargeEurMicros(250_000, 0)).toBe(0);
    expect(chargeEurMicros(250_000, -5)).toBe(0);
  });

  it('prices a credit from the pack it came in', () => {
    // EUR 4.99 for 1,000 credits.
    expect(microsPerCredit(499, 1_000)).toBe(4_990);
    expect(microsPerCredit(14_999, 50_000)).toBe(3_000);
  });

  it('pays from the allowance first, and only the rest from the balance', () => {
    expect(splitSeconds({ seconds: 90, allowanceSecondsLeft: 600 })).toEqual({
      fromAllowance: 90,
      fromBalance: 0,
    });
    expect(splitSeconds({ seconds: 90, allowanceSecondsLeft: 30 })).toEqual({
      fromAllowance: 30,
      fromBalance: 60,
    });
    expect(splitSeconds({ seconds: 90, allowanceSecondsLeft: 0 })).toEqual({
      fromAllowance: 0,
      fromBalance: 90,
    });
  });

  it('skips the line fee when the plan waives it', () => {
    expect(lineFeeDue({ waived: true, feeEurMicros: 3_000_000 })).toBe(0);
    expect(lineFeeDue({ waived: false, feeEurMicros: 3_000_000 })).toBe(3_000_000);
  });
});

describe('oldest lot first', () => {
  const lots = [
    { id: 'old', remaining: 100, microsPerCredit: 5_000 },
    { id: 'new', remaining: 1_000, microsPerCredit: 3_000 },
  ];

  it('draws from the oldest lot, at its own price', () => {
    expect(takeFifo(lots, 100_000)).toEqual({
      takes: [{ lotId: 'old', credits: 20 }],
      shortfallEurMicros: 0,
    });
  });

  it('crosses a lot boundary, charging each lot at its own price', () => {
    // 100 credits × 5,000 = 500,000 from the old lot; the remaining 300,000 at 3,000 = 100 credits.
    expect(takeFifo(lots, 800_000)).toEqual({
      takes: [
        { lotId: 'old', credits: 100 },
        { lotId: 'new', credits: 100 },
      ],
      shortfallEurMicros: 0,
    });
  });

  it('never takes more than the lots have, and says what it could not cover', () => {
    const result = takeFifo(lots, 10_000_000);
    expect(result.takes).toEqual([
      { lotId: 'old', credits: 100 },
      { lotId: 'new', credits: 1_000 },
    ]);
    expect(result.shortfallEurMicros).toBe(10_000_000 - 500_000 - 3_000_000);
  });

  it('rounds the last credit up, so a lot is never short-charged', () => {
    expect(takeFifo(lots, 1)).toEqual({
      takes: [{ lotId: 'old', credits: 1 }],
      shortfallEurMicros: 0,
    });
  });

  it('skips an empty lot, and takes nothing for nothing', () => {
    expect(takeFifo([{ id: 'x', remaining: 0, microsPerCredit: 1 }], 10).takes).toEqual([]);
    expect(takeFifo(lots, 0).takes).toEqual([]);
  });
});

describe('the monthly period', () => {
  it('is the calendar month in UTC', () => {
    const { start, end } = periodOf(new Date('2026-12-31T23:59:59Z'));
    expect(start.toISOString()).toBe('2026-12-01T00:00:00.000Z');
    expect(end.toISOString()).toBe('2027-01-01T00:00:00.000Z');
  });
});

import { rateKeyOf, takeFifoSeconds } from '../domain/phone-billing.js';

describe('oldest lot first, at the rate each lot was bought at', () => {
  // A lot of 100 credits at EUR 0.005 is EUR 0.50 of value.
  const old = {
    id: 'old',
    remaining: 100,
    microsPerCredit: 5_000,
    ratePerMinuteEurMicros: 200_000,
  };
  const fresh = {
    id: 'new',
    remaining: 1_000,
    microsPerCredit: 3_000,
    ratePerMinuteEurMicros: 250_000,
  };

  it('pays a short call from the oldest lot at its rate', () => {
    // 60 s at 0.20/min is EUR 0.20 = 40 credits of 5,000.
    expect(takeFifoSeconds([old, fresh], 60)).toEqual({
      takes: [{ lotId: 'old', credits: 40, seconds: 60, eurMicros: 200_000 }],
      shortfallSeconds: 0,
    });
  });

  it('crosses into the next lot at the next lot’s rate when the first runs out', () => {
    // The old lot is worth EUR 0.50 = 150 s at 0.20/min; the other 30 s are the new lot's at 0.25/min.
    const result = takeFifoSeconds([old, fresh], 180);
    expect(result.takes).toEqual([
      { lotId: 'old', credits: 100, seconds: 150, eurMicros: 500_000 },
      { lotId: 'new', credits: 42, seconds: 30, eurMicros: 125_000 },
    ]);
    expect(result.shortfallSeconds).toBe(0);
  });

  it('never takes more than a lot has, and reports the seconds nothing could pay', () => {
    const result = takeFifoSeconds([{ ...old, remaining: 10 }], 600);
    // 10 credits are EUR 0.05: 15 s at 0.20/min.
    expect(result.takes).toEqual([{ lotId: 'old', credits: 10, seconds: 15, eurMicros: 50_000 }]);
    expect(result.shortfallSeconds).toBe(585);
  });

  it('skips an empty lot and pays nothing for no seconds', () => {
    expect(takeFifoSeconds([{ ...old, remaining: 0 }], 60).takes).toEqual([]);
    expect(takeFifoSeconds([old], 0).takes).toEqual([]);
  });

  it('names a price by kind, provider, country and destination', () => {
    expect(
      rateKeyOf({ kind: 'usage', provider: 'livekit', country: 'es', destinationType: 'mobile' }),
    ).toBe('usage:livekit:ES:mobile');
    expect(
      rateKeyOf({ kind: 'line_fee', provider: 'livekit', country: 'US', destinationType: null }),
    ).toBe('line_fee:livekit:US:');
  });
});
