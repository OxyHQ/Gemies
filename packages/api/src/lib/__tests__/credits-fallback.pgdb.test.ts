import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { and, eq } from 'drizzle-orm';
import { closePostgres, connectPostgres, getDb } from '../../db/index';
import { getOrCreateUserCredits, findUserCredits } from '../../db/billing/userCreditsRepository';
import { creditFallbackUsage } from '../../db/schema/credit-fallback';
import { userCredits } from '../../db/schema/billing';
import {
  CREDITS_FALLBACK_LIMITS,
  type CreditsFallbackLimits,
  refundFallbackCredits,
  reserveFallbackCredits,
  settleFallbackCredits,
} from '../credits-fallback.js';
import { finalizeCredits, refundReservation } from '../credits-manager.js';

vi.mock('../models/catalogue.js', () => ({ findCatalogueModel: async () => null }));

/**
 * The platform-funded fallback budget, against a REAL Postgres server: the cap is the guard of one
 * `ON CONFLICT … DO UPDATE … WHERE`, and a mocked store would accept any statement.
 *
 * Ids are namespaced `cf-` and each case uses its own day-bound subjects, because the pgdb suite
 * shares one database per run.
 */
const NOW = new Date('2026-12-03T12:00:00Z');
const config = (over: Partial<CreditsFallbackLimits> = {}): CreditsFallbackLimits => ({
  ...CREDITS_FALLBACK_LIMITS,
  accountDailyCredits: 10,
  deviceDailyCredits: 15,
  turnHoldCredits: 5,
  ...over,
});

beforeAll(() => {
  if (!connectPostgres(process.env.DATABASE_URL)) throw new Error('DATABASE_URL is not set');
});
afterAll(async () => {
  await closePostgres();
});

async function used(scope: 'account' | 'device', subject: string, day = '2026-12-03') {
  const [row] = await getDb()
    .select()
    .from(creditFallbackUsage)
    .where(
      and(
        eq(creditFallbackUsage.scope, scope),
        eq(creditFallbackUsage.subject, subject),
        eq(creditFallbackUsage.day, day),
      ),
    );
  return row?.creditsUsed ?? 0;
}

describe('the fallback budget', () => {
  it('holds a turn on the account and the device, and settles to what it cost', async () => {
    const hold = await reserveFallbackCredits('cf-settle', 'dev-settle', config(), NOW);
    expect(hold).toMatchObject({
      userId: 'cf-settle',
      creditsReserved: 5,
      grantKind: 'platform_fallback',
    });
    expect(await used('account', 'cf-settle')).toBe(5);
    expect(await used('device', 'dev-settle')).toBe(5);

    await settleFallbackCredits(hold as never, 2);

    expect(await used('account', 'cf-settle')).toBe(2);
    expect(await used('device', 'dev-settle')).toBe(2);
  });

  it('gives a whole hold back when the turn produced nothing, and never goes below zero', async () => {
    const hold = await reserveFallbackCredits('cf-refund', 'dev-refund', config(), NOW);
    await refundFallbackCredits(hold as never);
    await refundFallbackCredits(hold as never);
    expect(await used('account', 'cf-refund')).toBe(0);
    expect(await used('device', 'dev-refund')).toBe(0);
  });

  it('refuses once the account’s day is spent, and a refused take leaves both rows untouched', async () => {
    expect(await reserveFallbackCredits('cf-cap', 'dev-cap', config(), NOW)).not.toBeNull();
    expect(await reserveFallbackCredits('cf-cap', 'dev-cap', config(), NOW)).not.toBeNull();
    expect(await used('account', 'cf-cap')).toBe(10);
    expect(await used('device', 'dev-cap')).toBe(10);

    expect(await reserveFallbackCredits('cf-cap', 'dev-cap', config(), NOW)).toBeNull();

    expect(await used('account', 'cf-cap')).toBe(10);
    expect(await used('device', 'dev-cap')).toBe(10);
  });

  it('refuses a hold that no longer fits what is left of the account’s day', async () => {
    const hold = await reserveFallbackCredits('cf-left', 'dev-left', config(), NOW);
    await settleFallbackCredits(hold as never, 8);
    expect(await used('account', 'cf-left')).toBe(8);

    // 8 + 5 > 10: refused although the account has not reached the cap itself.
    expect(await reserveFallbackCredits('cf-left', 'dev-left', config(), NOW)).toBeNull();

    expect(await used('account', 'cf-left')).toBe(8);
    expect(await used('device', 'dev-left')).toBe(8);
  });

  it('shares the device cap across accounts, so another account does not open another budget', async () => {
    for (const id of ['cf-farm-1', 'cf-farm-2', 'cf-farm-3'])
      expect(await reserveFallbackCredits(id, 'dev-farm', config(), NOW)).not.toBeNull();
    expect(await used('device', 'dev-farm')).toBe(15);

    expect(await reserveFallbackCredits('cf-farm-4', 'dev-farm', config(), NOW)).toBeNull();

    // The refused account kept its own budget: the two are taken together or not at all.
    expect(await used('account', 'cf-farm-4')).toBe(0);
    expect(await used('device', 'dev-farm')).toBe(15);
  });

  it('undoes the account take when only the device is spent', async () => {
    // The account already holds 5 from another address; its own day has room.
    expect(await reserveFallbackCredits('cf-roam', 'dev-roam-home', config(), NOW)).not.toBeNull();
    for (const id of ['cf-full-1', 'cf-full-2', 'cf-full-3'])
      expect(await reserveFallbackCredits(id, 'dev-full', config(), NOW)).not.toBeNull();
    expect(await used('device', 'dev-full')).toBe(15);

    expect(await reserveFallbackCredits('cf-roam', 'dev-full', config(), NOW)).toBeNull();

    expect(await used('account', 'cf-roam')).toBe(5);
    expect(await used('device', 'dev-full')).toBe(15);
    expect(await used('device', 'dev-roam-home')).toBe(5);
  });

  it('never lets concurrent turns past the cap', async () => {
    const holds = await Promise.all(
      Array.from({ length: 6 }, () => reserveFallbackCredits('cf-race', 'dev-race', config(), NOW)),
    );
    expect(holds.filter((hold) => hold !== null)).toHaveLength(2);
    expect(await used('account', 'cf-race')).toBe(10);
    expect(await used('device', 'dev-race')).toBe(10);
  });

  it('starts a new day with a fresh budget', async () => {
    await reserveFallbackCredits('cf-day', null, config({ accountDailyCredits: 5 }), NOW);
    expect(
      await reserveFallbackCredits('cf-day', null, config({ accountDailyCredits: 5 }), NOW),
    ).toBeNull();
    const tomorrow = new Date('2026-12-04T00:00:01Z');
    expect(
      await reserveFallbackCredits('cf-day', null, config({ accountDailyCredits: 5 }), tomorrow),
    ).not.toBeNull();
  });

  it('charges what a turn cost beyond its hold, but never past the cap', async () => {
    const hold = await reserveFallbackCredits('cf-over', 'dev-over', config(), NOW);
    await settleFallbackCredits(hold as never, 40);
    expect(await used('account', 'cf-over')).toBe(10);
    expect(await used('device', 'dev-over')).toBe(15);
  });

  it('serves a caller whose address is unknown on the account budget alone', async () => {
    expect(await reserveFallbackCredits('cf-noip', null, config(), NOW)).not.toBeNull();
    expect(await used('account', 'cf-noip')).toBe(5);
  });
});

describe('a fallback reservation through the credits manager', () => {
  it('settles to the budget, charges the person nothing and leaves their balance alone', async () => {
    await getOrCreateUserCredits(getDb(), 'cf-mgr');
    await getDb()
      .update(userCredits)
      .set({ creditsFree: 0, creditsPaid: 0 })
      .where(eq(userCredits.id, 'cf-mgr'));
    const hold = await reserveFallbackCredits('cf-mgr', null, config(), new Date());
    if (hold === null) throw new Error('expected a hold');

    // 3000 tokens at the base rate is 3 credits — the system prompt included, which the platform pays.
    const settled = await finalizeCredits(hold, {
      promptTokens: 3000,
      completionTokens: 0,
      totalTokens: 3000,
      systemPromptTokens: 2000,
    });

    expect(settled).toEqual({ creditsCharged: 0, creditsRemaining: 0 });
    const today = new Date().toISOString().slice(0, 10);
    expect(await used('account', 'cf-mgr', today)).toBe(3);
    expect(await findUserCredits(getDb(), 'cf-mgr')).toMatchObject({
      creditsFree: 0,
      creditsPaid: 0,
    });
  });

  it('refunds to the budget and never credits the person’s balance', async () => {
    await getOrCreateUserCredits(getDb(), 'cf-mgr-refund');
    await getDb()
      .update(userCredits)
      .set({ creditsFree: 0, creditsPaid: 0 })
      .where(eq(userCredits.id, 'cf-mgr-refund'));
    const hold = await reserveFallbackCredits('cf-mgr-refund', null, config(), new Date());
    if (hold === null) throw new Error('expected a hold');

    await refundReservation(hold);

    const today = new Date().toISOString().slice(0, 10);
    expect(await used('account', 'cf-mgr-refund', today)).toBe(0);
    expect(await findUserCredits(getDb(), 'cf-mgr-refund')).toMatchObject({
      creditsFree: 0,
      creditsPaid: 0,
    });
  });
});
