import type { PersonalPlanCatalogue } from '@oxy.so/contracts';
import { describe, expect, it } from 'vitest';
import { oxyOneTiersOf } from '../oxy-one-plans.js';

const offer = (tier: string, interval: 'month' | 'year', extra: object = {}) => ({
  offerId: `oxy_one_personal_${tier}_${interval === 'year' ? 'annual' : 'monthly'}`,
  offerVersion: 2,
  displayName: `Oxy One ${tier}`,
  audience: 'personal' as const,
  kind: 'oxy_one' as const,
  price: {
    currency: 'USD',
    amountMinorUnits: interval === 'year' ? 14400 : 1500,
    interval,
    trial: 'none',
    taxTreatment: 'inclusive',
    merchantTotal: 'final',
  },
  benefits: [
    {
      displayName: `Oxy One ${tier}`,
      benefit: { kind: 'capability', productId: 'oxy_one', key: tier },
    },
    { displayName: `Alia ${tier}`, benefit: { kind: 'capability', productId: 'alia', key: tier } },
    {
      displayName: '4000 monthly credits',
      benefit: {
        kind: 'quota',
        productId: 'alia',
        key: 'monthly_credits',
        unit: 'alia_credit',
        included: 4000,
        combination: 'maximum',
      },
    },
  ],
  ...extra,
});

const catalogue = (plans: unknown[]) =>
  ({
    schemaVersion: 1,
    state: 'configured',
    purchase: 'available',
    plans,
  }) as PersonalPlanCatalogue;

describe('the tiers Gemies sells, from the Oxy One catalogue', () => {
  it('takes a tier’s price, cadence prices, credits and benefits from its two offers', () => {
    const tiers = oxyOneTiersOf(catalogue([offer('go', 'month'), offer('go', 'year')]));

    expect(tiers.get('go')).toMatchObject({
      planId: 'go',
      name: 'Oxy One go',
      monthlyPrice: 1500,
      annualPrice: 14400,
      currency: 'usd',
      creditsPerMonth: 4000,
      benefits: ['Oxy One go', 'Alia go', '4000 monthly credits'],
    });
  });

  it('does not offer a tier that lacks a cadence, is unpurchasable, or is not a Gemies tier', () => {
    const tiers = oxyOneTiersOf(
      catalogue([
        offer('go', 'month'),
        offer('pro', 'month', { purchasable: false }),
        offer('pro', 'year'),
        offer('free', 'month'),
      ]),
    );

    expect([...tiers.keys()]).toEqual([]);
  });
});
