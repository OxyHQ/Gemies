/**
 * The price of a gemie's phone against a real database: the seeds, the margin guard (VAT-net
 * against cost in euros), the write path, the 30-day notice, the settlement check on the carrier's
 * own cost, and the monthly line.
 */

import { randomUUID } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { eq } from 'drizzle-orm';
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';

const errors: Array<Record<string, unknown>> = [];
vi.mock('../../logger.js', () => {
  const quiet = {
    info: vi.fn(),
    warn: vi.fn(),
    debug: vi.fn(),
    error: vi.fn((fields: Record<string, unknown>) => errors.push(fields)),
  };
  return { log: new Proxy({}, { get: () => quiet }) };
});

const H = vi.hoisted(() => ({
  features: {} as Record<string, boolean | number>,
  planFails: false,
  owner: 'owner-1',
}));
vi.mock('../../plan-access.js', () => ({
  getUserEntitlements: vi.fn(async () => {
    if (H.planFails) throw new Error('entitlements are down');
    return { features: H.features };
  }),
}));
const notifications: Array<{ userId: string; title: string; body: string }> = [];
vi.mock('../../notification-service.js', () => ({
  sendNotification: vi.fn(async (options: { userId: string; title: string; body: string }) => {
    notifications.push(options);
  }),
}));
vi.mock('../ownership.js', () => ({
  ownsGemie: vi.fn(async (userId: string) => userId === H.owner),
}));
vi.mock('../../../db/agents/agentRepository.js', async (original) => ({
  ...(await original<typeof import('../../../db/agents/agentRepository.js')>()),
  findAgentById: vi.fn(async (_db: unknown, id: string) => ({
    id,
    ownerOxyAccountId: H.owner,
    author: H.owner,
  })),
}));

const { closePostgres, connectPostgres, getDb } = await import('../../../db/index.js');
const T = await import('../../../db/schema/calls.js');
const W = await import('../../../db/calls/phoneWalletRepository.js');
const R = await import('../phone-rates.js');
const Admin = await import('../rates-admin.js');
const Ledger = await import('../phone-ledger.js');
const Fees = await import('../line-fees.js');
const Account = await import('../phone-account.js');

const DAY = 86_400_000;
const agents: string[] = [];
const agent = () => {
  const id = `agent-${randomUUID()}`;
  agents.push(id);
  return id;
};

async function funded(credits: number): Promise<string> {
  const a = agent();
  await W.addLot(getDb(), {
    agentId: a,
    ownerOxyUserId: H.owner,
    orderId: `order-${randomUUID()}`,
    credits,
    amountMinorUnits: Math.round(credits * 0.5),
    currency: 'eur',
    microsPerCredit: 5_000,
    ratesSnapshot: {},
    purchasedAt: new Date(Date.now() - DAY),
  });
  return a;
}

let country = 0;
/** A route nobody else uses, so a test's price is its own. */
const route = () => ({
  kind: 'usage' as const,
  provider: 'twilio' as const,
  country: `Z${String.fromCharCode(65 + (country++ % 26))}`,
  destinationType: 'mobile' as const,
});
const price = (
  key: ReturnType<typeof route>,
  overrides: Partial<Parameters<typeof Admin.writeCallRate>[0]> = {},
) => ({
  ...key,
  retailEurMicros: 250_000,
  costPlatformUsdMicros: 4_000,
  costVoiceModelUsdMicros: 80_000,
  costCarrierUsdMicros: 12_000,
  status: 'proposal' as const,
  effectiveFrom: new Date(Date.now() - DAY),
  ...overrides,
});

beforeAll(async () => {
  if (!connectPostgres(process.env.DATABASE_URL)) throw new Error('DATABASE_URL is not set');
  await getDb()
    .insert(T.callVatRates)
    .values([
      { country: 'ZA', rate: 0.21 },
      { country: 'ZB', rate: 0 },
    ])
    .onConflictDoNothing();
});
beforeEach(() => {
  errors.length = 0;
  notifications.length = 0;
  H.features = {};
});
afterAll(async () => {
  await closePostgres();
});

describe('the seeded prices', () => {
  it('are placeholders marked as such, all disabled countries, and every one clears the 100% margin guard', async () => {
    const db = getDb();
    const context = await R.marginContext(db);
    expect(context.minMargin).toBe(1);
    expect(context.fxUsdToEur).toBe(0.95);
    // The migration's rows: other files add routes of their own to the shared table.
    const seeded = (await db.select().from(T.callRates)).filter(
      (row) => row.provider === 'livekit' && ['US', 'ES', 'MX'].includes(row.country),
    );
    expect(seeded.length).toBeGreaterThanOrEqual(12);
    for (const row of seeded) {
      expect(row.status).toBe('proposal');
      expect(row.notes).toMatch(/PROPOSAL pending Nate/);
      const verdict = R.judgeRate(row, context)!;
      expect(verdict.ok, `${row.kind} ${row.country} ${row.destinationType}`).toBe(true);
    }
    const retail = (country: string, type: string) =>
      seeded.find(
        (row) => row.kind === 'usage' && row.country === country && row.destinationType === type,
      )!;
    // EUR 0.25 a minute, VAT included: about EUR 0.207 net at Spain's 21%.
    expect(retail('ES', 'mobile').retailEurMicros).toBe(250_000);
    expect(R.judgeRate(retail('ES', 'mobile'), context)!.netEurMicros).toBeCloseTo(206_612, 0);
    expect(
      seeded.find((row) => row.kind === 'line_fee' && row.country === 'ES')!.retailEurMicros,
    ).toBe(3_000_000);
    // Every country starts off: nothing is switched on by data that ships (other files switch
    // countries on and off in the shared database, so this reads what the migration seeds).
    const migration = readFileSync(
      fileURLToPath(new URL('../../../../drizzle/0205_gemie_phone_billing.sql', import.meta.url)),
      'utf8',
    );
    const seededCountries = [...migration.matchAll(/\('(US|ES|MX)', (true|false),/g)];
    expect(seededCountries.map((match) => match[1])).toEqual(['US', 'ES', 'MX']);
    for (const match of seededCountries) expect(match[2]).toBe('false');
  });

  it('holds only while costs stay in the range given: at USD 0.12 a minute the Spanish price would not', () => {
    const context = {
      fxUsdToEur: 0.95,
      minMargin: 1,
      vatOf: () => 0.21,
    };
    const row = {
      retailEurMicros: 250_000,
      country: 'ES',
      costPlatformUsdMicros: 4_000,
      costVoiceModelUsdMicros: 80_000,
      costCarrierUsdMicros: 36_000,
    } as never;
    expect(R.judgeRate(row, context)!.ok).toBe(false);
  });
});

describe('selling a price', () => {
  it('refuses a call with no price, and never guesses one', async () => {
    await expect(R.sellableRate(route(), { where: 'test' })).rejects.toMatchObject({
      code: 'rate_not_available',
    });
  });

  it('refuses a price that does not cover its cost, and raises calls.margin_breach', async () => {
    const key = route();
    await getDb()
      .insert(T.callRates)
      .values({
        ...key,
        retailEurMicros: 150_000,
        costPlatformUsdMicros: 4_000,
        costVoiceModelUsdMicros: 80_000,
        costCarrierUsdMicros: 12_000,
        status: 'proposal',
        effectiveFrom: new Date(Date.now() - DAY),
      });
    await expect(R.sellableRate(key, { where: 'apply' })).rejects.toMatchObject({
      code: 'rate_not_available',
    });
    expect(errors).toContainEqual(
      expect.objectContaining({
        event: 'calls.margin_breach',
        where: 'apply',
        country: key.country,
        netRetailEurMicros: expect.any(Number),
        costEurMicros: expect.any(Number),
      }),
    );
  });

  it('sells one that does, at the version in force, never a future one', async () => {
    const key = route();
    const base = price(key);
    await getDb().insert(T.callRates).values(base);
    await getDb()
      .insert(T.callRates)
      .values({
        ...base,
        retailEurMicros: 300_000,
        effectiveFrom: new Date(Date.now() + 40 * DAY),
      });
    expect((await R.sellableRate(key, { where: 'test' })).retailEurMicros).toBe(250_000);
    expect(
      (await R.sellableRate(key, { where: 'test', at: new Date(Date.now() + 41 * DAY) }))
        .retailEurMicros,
    ).toBe(300_000);
  });

  it('judges the net of VAT: EUR 0.20 gross is EUR 0.165 net at 21% and does not cover this cost', async () => {
    const context = await R.marginContext();
    const gross = {
      ...price(route()),
      id: 'x',
      carrier: null,
      notes: null,
      createdAt: new Date(),
      retailEurMicros: 200_000,
    } as never;
    expect(R.judgeRate(gross, context)!.ok).toBe(false);
    expect(
      R.judgeRate({ ...(gross as object), retailEurMicros: 250_000 } as never, context)!.ok,
    ).toBe(true);
  });
});

describe('writing a price', () => {
  it('refuses one that breaks the guard, with the numbers', async () => {
    const key = route();
    await expect(
      Admin.writeCallRate(price(key, { retailEurMicros: 100_000 })),
    ).rejects.toMatchObject({
      reason: 'margin',
      message: expect.stringContaining('needs at least EUR'),
    });
  });

  it('refuses a change to a price people pay that begins in under 30 days, and accepts 30', async () => {
    const key = route();
    await Admin.writeCallRate(price(key));
    await expect(
      Admin.writeCallRate(
        price(key, { retailEurMicros: 300_000, effectiveFrom: new Date(Date.now() + 10 * DAY) }),
      ),
    ).rejects.toMatchObject({ reason: 'notice' });
    const row = await Admin.writeCallRate(
      price(key, { retailEurMicros: 300_000, effectiveFrom: new Date(Date.now() + 31 * DAY) }),
      { announce: false },
    );
    // The old version is still there: nothing was overwritten.
    const versions = await getDb()
      .select()
      .from(T.callRates)
      .where(eq(T.callRates.country, key.country));
    expect(versions.map((version) => version.retailEurMicros).sort()).toEqual([250_000, 300_000]);
    expect(row.retailEurMicros).toBe(300_000);
  });

  it('takes a first price, and a change of cost alone, at once', async () => {
    const key = route();
    await Admin.writeCallRate(price(key));
    await expect(
      Admin.writeCallRate(price(key, { costCarrierUsdMicros: 14_000, effectiveFrom: new Date() })),
    ).resolves.toMatchObject({ costCarrierUsdMicros: 14_000 });
  });

  it('tells the people who pay it, in good time', async () => {
    const key = route();
    await Admin.writeCallRate(price(key));
    await funded(1_000);
    await Admin.writeCallRate(
      price(key, { retailEurMicros: 300_000, effectiveFrom: new Date(Date.now() + 31 * DAY) }),
    );
    expect(notifications.length).toBeGreaterThan(0);
    expect(notifications[0]).toMatchObject({
      title: 'Gemie phone: a price is changing',
      body: expect.stringContaining('You can cancel the line at any time at no cost'),
    });
  });

  it('cannot judge a price without an exchange rate, and so does not write it', () => {
    // (The write path turns this into `no_fx`; the table is shared, so it is not emptied here.)
    expect(
      R.judgeRate({ retailEurMicros: 1, country: 'US' } as never, {
        fxUsdToEur: null,
        minMargin: 1,
        vatOf: () => 0,
      }),
    ).toBeNull();
  });
});

describe('what a call actually cost', () => {
  const rate = (overrides = {}) =>
    ({
      id: 'r1',
      kind: 'usage',
      provider: 'livekit',
      country: 'US',
      destinationType: 'mobile',
      retailEurMicros: 250_000,
      costPlatformUsdMicros: 4_000,
      costVoiceModelUsdMicros: 80_000,
      costCarrierUsdMicros: 12_000,
      ...overrides,
    }) as never;

  it('is judged on the carrier’s own report when there is one: a dearer carrier raises the breach', async () => {
    const settlement = { balanceSeconds: 60, chargedEurMicros: 250_000 };
    const normal = await Ledger.checkSettlementMargin(
      { id: 'c1', billableSeconds: 60, providerCostUsd: 0.012 },
      rate(),
      settlement,
    );
    expect(normal).toMatchObject({ ok: true });
    expect(errors).toEqual([]);
    // The carrier's record says the minute cost USD 0.09, not the 0.012 it was costed with.
    const dearer = await Ledger.checkSettlementMargin(
      { id: 'c2', billableSeconds: 60, providerCostUsd: 0.09 },
      rate(),
      settlement,
    );
    expect(dearer).toMatchObject({ ok: false });
    expect(errors).toContainEqual(
      expect.objectContaining({ event: 'calls.margin_breach', where: 'settlement of c2' }),
    );
  });

  it('falls back to the stored cost when the carrier has reported none yet', async () => {
    const check = await Ledger.checkSettlementMargin(
      { id: 'c3', billableSeconds: null, providerCostUsd: null },
      rate(),
      {
        balanceSeconds: 60,
        chargedEurMicros: 250_000,
      },
    );
    expect(check).toMatchObject({ ok: true });
  });

  it('judges only the seconds paid from credit, never the allowance', async () => {
    expect(
      await Ledger.checkSettlementMargin(
        { id: 'c4', billableSeconds: 60, providerCostUsd: 5 },
        rate(),
        {
          balanceSeconds: 0,
          chargedEurMicros: 0,
        },
      ),
    ).toBeNull();
  });
});

describe('the plan’s allowance and line fee', () => {
  it('is nothing without the plan’s features, and a fixed number of minutes with them', async () => {
    expect(await Ledger.planTerms('o')).toEqual({
      included: false,
      lineFeeWaived: false,
      allowanceSecondsPerPeriod: 0,
    });
    H.features = {
      'gemie-phone-included': true,
      'gemie-phone-line-fee-waived': true,
      'gemie-phone-monthly-minutes': 90,
    };
    expect(await Ledger.planTerms('o')).toEqual({
      included: true,
      lineFeeWaived: true,
      allowanceSecondsPerPeriod: 5_400,
    });
    // A plan that only lists the allowance, or says 0 minutes, includes nothing.
    H.features = { 'gemie-phone-monthly-minutes': 90 };
    expect((await Ledger.planTerms('o')).allowanceSecondsPerPeriod).toBe(0);
    H.features = { 'gemie-phone-included': true, 'gemie-phone-monthly-minutes': 0 };
    expect((await Ledger.planTerms('o')).allowanceSecondsPerPeriod).toBe(0);
  });
});

describe('when the plan cannot be read', () => {
  it('guesses nothing: a call is not held and a line is not charged on a guess of “no plan”', async () => {
    H.planFails = true;
    try {
      await expect(Ledger.planTerms('o')).rejects.toThrow('entitlements are down');
      await expect(
        Ledger.holdForCall({
          agentId: 'a',
          ownerOxyUserId: 'o',
          callId: 'plan-down',
          provider: 'livekit',
          country: 'US',
          destinationType: 'mobile',
        }),
      ).rejects.toMatchObject({ code: 'provider_error' });
    } finally {
      H.planFails = false;
    }
  });

  it('judges every price at the highest VAT, because the buyer’s country is not known on a route', async () => {
    const context = await R.marginContext();
    expect(context.vatOf('US')).toBeGreaterThanOrEqual(0.21);
    expect(context.vatOf('XX')).toBe(context.vatOf('ES'));
  });
});

describe('the monthly line', () => {
  async function line(agentId: string, status: 'active' | 'fee_failed' | 'cancelled' = 'active') {
    const phoneNumber = `+3531${String(Math.floor(1_000_000 + Math.random() * 8_000_000))}`;
    await getDb()
      .insert(T.callCountries)
      .values({ country: 'IE', pstnEnabled: true })
      .onConflictDoUpdate({ target: T.callCountries.country, set: { pstnEnabled: true } });
    await getDb()
      .insert(T.callRates)
      .values({
        kind: 'line_fee',
        provider: 'livekit',
        country: 'IE',
        destinationType: null,
        retailEurMicros: 3_000_000,
        costCarrierUsdMicros: 1_000_000,
        status: 'proposal',
        effectiveFrom: new Date('2026-01-01T00:00:00Z'),
      })
      .onConflictDoNothing();
    await getDb()
      .insert(T.gemieCallNumbers)
      .values({ agentId, phoneNumber, providerSid: 'sid', lineStatus: status });
    const [row] = await getDb()
      .select()
      .from(T.gemieCallNumbers)
      .where(eq(T.gemieCallNumbers.agentId, agentId));
    return row!;
  }
  const NOW = new Date('2026-12-10T12:00:00Z');

  it('takes EUR 3 from the credit once a month, and is paid until the month ends', async () => {
    const a = await funded(2_000); // EUR 10
    const row = await line(a);
    expect(await Fees.renewLine(row, NOW)).toBe('paid');
    expect((await W.readBalance(getDb(), a, NOW)).credits).toBe(2_000 - 600);
    const [after] = await getDb()
      .select()
      .from(T.gemieCallNumbers)
      .where(eq(T.gemieCallNumbers.agentId, a));
    expect(after!.linePaidThrough!.toISOString()).toBe('2027-01-01T00:00:00.000Z');
    // The same month twice: nothing more.
    await Fees.renewLine(row, NOW);
    expect((await W.readBalance(getDb(), a, NOW)).credits).toBe(2_000 - 600);
  });

  it('takes nothing when the plan waives it', async () => {
    H.features = { 'gemie-phone-included': true, 'gemie-phone-line-fee-waived': true };
    const a = await funded(2_000);
    expect(await Fees.renewLine(await line(a), NOW)).toBe('waived');
    expect((await W.readBalance(getDb(), a, NOW)).credits).toBe(2_000);
  });

  it('flags the line when the credit does not cover it, tells the owner, and brings it back on a top-up', async () => {
    const a = await funded(100);
    const row = await line(a);
    expect(await Fees.renewLine(row, NOW)).toBe('flagged');
    const [flagged] = await getDb()
      .select()
      .from(T.gemieCallNumbers)
      .where(eq(T.gemieCallNumbers.agentId, a));
    expect(flagged!.lineStatus).toBe('fee_failed');
    expect(Fees.lineUsable(flagged!, NOW)).toBe(false);
    expect(notifications).toMatchObject([{ title: 'Gemie phone line paused' }]);
    expect((await W.readBalance(getDb(), a, NOW)).credits).toBe(100);
    // Topped up: the line comes back and the month is paid.
    await W.addLot(getDb(), {
      agentId: a,
      ownerOxyUserId: H.owner,
      orderId: `order-${randomUUID()}`,
      credits: 2_000,
      amountMinorUnits: 1_000,
      currency: 'eur',
      microsPerCredit: 5_000,
      ratesSnapshot: {},
      purchasedAt: new Date(),
    });
    expect(await Fees.reviveFlaggedLine(a, NOW)).toBe(true);
    const [revived] = await getDb()
      .select()
      .from(T.gemieCallNumbers)
      .where(eq(T.gemieCallNumbers.agentId, a));
    expect(revived!.lineStatus).toBe('active');
  });

  it('is not charged in a country that is off, and not at all without a price that may be charged', async () => {
    const a = await funded(2_000);
    const row = await line(a);
    await getDb()
      .update(T.callCountries)
      .set({ pstnEnabled: false })
      .where(eq(T.callCountries.country, 'IE'));
    expect(await Fees.renewLine(row, NOW)).toBe('skipped');
    expect((await W.readBalance(getDb(), a, NOW)).credits).toBe(2_000);
  });

  it('is cancelled at no cost: it stops renewing, and the month paid stays usable', async () => {
    const a = await funded(2_000);
    await line(a);
    expect(await Fees.cancelLine(a)).toBe(true);
    const [cancelled] = await getDb()
      .select()
      .from(T.gemieCallNumbers)
      .where(eq(T.gemieCallNumbers.agentId, a));
    expect(cancelled!.lineStatus).toBe('cancelled');
    expect((await W.readBalance(getDb(), a, NOW)).credits).toBe(2_000);
    expect(
      Fees.lineUsable({ lineStatus: 'cancelled', linePaidThrough: new Date('2027-01-01') }, NOW),
    ).toBe(true);
    expect(
      Fees.lineUsable({ lineStatus: 'cancelled', linePaidThrough: new Date('2026-12-01') }, NOW),
    ).toBe(false);
    expect(await Fees.cancelLine(a)).toBe(false);
  });
});

describe('a gemie’s phone as its owner reads it', () => {
  it('shows the credit, the allowance, the limit and the emergency notice, and only to the owner', async () => {
    H.features = { 'gemie-phone-included': true, 'gemie-phone-monthly-minutes': 30 };
    const a = await funded(1_000);
    await W.setSpendCap(getDb(), { agentId: a, ownerOxyUserId: H.owner, capCredits: 500 });
    const state = await Account.gemiePhoneState(H.owner, a);
    expect(state).toMatchObject({
      gemieId: a,
      line: { status: 'none', phoneNumber: null },
      credit: { credits: 1_000, held: 0 },
      allowance: { includedMinutes: 30, usedMinutes: 0, remainingMinutes: 30 },
      spendCap: { monthlyCapCredits: 500, spentCredits: 0 },
      emergencyCalls: {
        supported: false,
        notice: expect.stringContaining('does not support emergency calls'),
      },
    });
    expect(state.rates.length).toBeGreaterThan(0);
    await expect(Account.gemiePhoneState('somebody-else', a)).rejects.toMatchObject({
      code: 'not_found',
    });
    await expect(Account.setGemiePhoneSpendCap('somebody-else', a, null)).rejects.toMatchObject({
      code: 'not_found',
    });
  });
});
