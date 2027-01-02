import type { PersonalPlanCatalogue } from '@oxy.so/contracts';
import { oxy } from './oxy';

/**
 * What Gemies sells: the Oxy One bundle tiers.
 *
 * Gemies credits are Oxy One's shared credits (`sharedOneCredits`), so a Gemies plan is the Oxy One
 * tier of the same name: Oxy sets its price, its monthly credits and its benefits, Peable charges it
 * and Oxy grants it. The seeded `plans` rows (`seed-plans.ts`) keep the tier's place and its
 * feature list, but their own prices and credits are from the Stripe era and are never shown or
 * charged. The catalogue is read here, from the same public endpoint checkout prices from, so what
 * `/billing/plans` shows is what checkout charges.
 */
export const OXY_ONE_TIERS: readonly string[] = ['go', 'pro', 'max', 'ultra'];

export interface OxyOneTier {
  /** The Gemies plan id, which is the Oxy One tier's name. */
  planId: string;
  /** "Oxy One Go": the product the person is buying. */
  name: string;
  /** Minor units of the tier's currency, per month and per year. */
  monthlyPrice: number;
  annualPrice: number;
  currency: string;
  creditsPerMonth: number;
  /** What the tier includes, as Oxy words it. */
  benefits: string[];
}

/** The tiers a catalogue can sell: a tier with a monthly and an annual offer, both purchasable. */
export function oxyOneTiersOf(catalogue: PersonalPlanCatalogue): Map<string, OxyOneTier> {
  const tiers = new Map<string, Partial<OxyOneTier> & { benefits?: string[] }>();
  for (const offer of catalogue.plans) {
    if (offer.purchasable === false || offer.price === undefined) continue;
    const tier = offer.benefits.find(
      ({ benefit }) =>
        benefit.kind === 'capability' &&
        benefit.productId === 'oxy_one' &&
        OXY_ONE_TIERS.includes(benefit.key),
    )?.benefit.key;
    if (tier === undefined) continue;
    const credits = offer.benefits.find(
      ({ benefit }) =>
        benefit.kind === 'quota' &&
        benefit.productId === 'alia' &&
        benefit.key === 'monthly_credits',
    )?.benefit;
    const entry = tiers.get(tier) ?? {};
    const yearly = offer.price.interval === 'year';
    tiers.set(tier, {
      ...entry,
      planId: tier,
      name: offer.displayName,
      currency: offer.price.currency.toLowerCase(),
      [yearly ? 'annualPrice' : 'monthlyPrice']: offer.price.amountMinorUnits,
      creditsPerMonth: credits?.kind === 'quota' ? credits.included : entry.creditsPerMonth,
      benefits: offer.benefits.map(({ displayName }) => displayName),
    });
  }
  const sellable = new Map<string, OxyOneTier>();
  for (const [planId, tier] of tiers) {
    if (
      tier.monthlyPrice !== undefined &&
      tier.annualPrice !== undefined &&
      tier.creditsPerMonth !== undefined
    )
      sellable.set(planId, tier as OxyOneTier);
  }
  return sellable;
}

const TTL_MS = 60_000;
let cached: { at: number; tiers: Map<string, OxyOneTier> } | null = null;

/** The public catalogue, briefly cached. It throws when Oxy cannot answer: no stale price is shown. */
export async function readOxyOneTiers(now = Date.now()): Promise<Map<string, OxyOneTier>> {
  if (cached && now - cached.at < TTL_MS) return cached.tiers;
  const tiers = oxyOneTiersOf(await oxy.billing.personalPlans());
  cached = { at: now, tiers };
  return tiers;
}
