import { describe, expect, it, vi } from 'vitest';
import { canSelectAliaPower } from '../legacy-power-entitlement';

const now = Date.parse('2026-12-04T00:00Z');
const plans = [{ id: 'new-plan', product: 'alia', isFree: false }];
const readPlans = () => Promise.resolve(plans);
const response = { subjectAccountId: 'one', features: {} };
const held = {
  id: 'new-plan',
  live: true,
  status: 'active',
  currentPeriodEnd: '2026-12-31T00:00Z',
};
const grant = {
  source: 'oxy_one',
  planId: 'new-plan',
  periodStart: '2026-12-01T00:00Z',
  periodEnd: held.currentPeriodEnd,
};

describe('rolling out the authenticated power-selector entitlement', () => {
  it.each([true, false])(
    'honours explicit decision %s without a second request',
    async (enabled) => {
      const load = vi.fn(readPlans);
      const data = {
        ...response,
        entitlement: { accountId: 'one', plan: held },
        features: { 'power-selector': enabled },
      };
      expect(await canSelectAliaPower(data, 'one', load, now)).toBe(enabled);
      expect(await canSelectAliaPower(data, 'two', load, now)).toBe(false);
      expect(load).not.toHaveBeenCalled();
    },
  );

  it('requires a live subscription and an explicitly paid plan from the same product', async () => {
    const data = { ...response, entitlement: { accountId: 'one', plan: held } };
    expect(await canSelectAliaPower(data, 'one', readPlans, now)).toBe(true);
    for (const item of [
      { id: 'new-plan', product: 'codea', isFree: false },
      { id: 'new-plan', product: 'alia', isFree: true },
      { id: 'new-plan', product: 'alia' },
      { id: 'other', product: 'alia', isFree: false },
    ])
      expect(await canSelectAliaPower(data, 'one', async () => [item], now)).toBe(false);
    for (const plan of [
      { ...held, live: false },
      { ...held, status: 'past_due' },
      { ...held, currentPeriodEnd: new Date(now).toISOString() },
    ])
      expect(
        await canSelectAliaPower(
          { ...response, entitlement: { accountId: 'one', plan } },
          'one',
          readPlans,
          now,
        ),
      ).toBe(false);
    expect(
      await canSelectAliaPower(
        { ...response, entitlement: { accountId: 'other', plan: held } },
        'one',
        readPlans,
        now,
      ),
    ).toBe(false);
    expect(
      await canSelectAliaPower(
        data,
        'one',
        async () => {
          throw new Error('offline');
        },
        now,
      ),
    ).toBe(false);
  });

  it('recognizes current individual or bundle grants, including an exhausted allowance', async () => {
    for (const source of ['oxy_one', 'oxy_product']) {
      const data = { ...response, productAllowance: { ...grant, source, remaining: 0 } };
      expect(await canSelectAliaPower(data, 'one', readPlans, now)).toBe(true);
    }
    for (const invalid of [
      { ...grant, source: 'purchased_credits' },
      { ...grant, periodEnd: '2020-01-01T00:00Z' },
      { ...grant, periodStart: '2027-12-01T00:00Z' },
    ])
      expect(
        await canSelectAliaPower({ ...response, productAllowance: invalid }, 'one', readPlans, now),
      ).toBe(false);
  });

  it('keeps incomplete or free responses on Auto without a catalogue request', async () => {
    const data = { ...response, planId: 'new-plan', effectivePlanId: 'new-plan', balance: 999 };
    const load = vi.fn(readPlans);
    expect(await canSelectAliaPower(data, 'one', load, now)).toBe(false);
    expect(
      await canSelectAliaPower(
        { ...data, entitlement: { accountId: 'one', plan: { ...held, id: 'free' } } },
        'one',
        load,
        now,
      ),
    ).toBe(false);
    expect(load).not.toHaveBeenCalled();
  });
});
