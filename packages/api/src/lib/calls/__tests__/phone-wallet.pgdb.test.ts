/**
 * A gemie's phone credit against a real database (docs/calls-api.md, "Paying for a gemie's
 * phone"): holds, settlements, the oldest lot first at its own price, the allowance, the owner's
 * limit, the line fee, and the races a ledger must survive.
 */

import { randomUUID } from 'node:crypto';
import { eq, sql } from 'drizzle-orm';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';

vi.mock('../../logger.js', () => {
  const quiet = { info: vi.fn(), warn: vi.fn(), error: vi.fn(), debug: vi.fn() };
  return { log: new Proxy({}, { get: () => quiet }) };
});

const { closePostgres, connectPostgres, getDb } = await import('../../../db/index.js');
const T = await import('../../../db/schema/calls.js');
const W = await import('../../../db/calls/phoneWalletRepository.js');
const { chargeLineFee } = W;

const RATE = 240_000; // EUR 0.24 a minute, VAT included: 4,000 micro-euros a second.
const KEY = 'usage:livekit:US:mobile';
const OWNER = 'owner-1';
const agents: string[] = [];

/** Each gemie has an owner of its own unless a test says two share one: the allowance is the owner's. */
const owners = new Map<string, string>();
const agent = (owner = `owner-${randomUUID()}`) => {
  const id = `agent-${randomUUID()}`;
  agents.push(id);
  owners.set(id, owner);
  return id;
};
const ownerOf = (agentId: string) => owners.get(agentId) ?? OWNER;

let lotSeq = 0;
/** A lot bought at `microsPerCredit`, `daysAgo` days ago, for a rate of `rate` a minute. */
async function lot(
  agentId: string,
  credits: number,
  options: { microsPerCredit?: number; daysAgo?: number; rate?: number } = {},
) {
  const purchasedAt = new Date(Date.now() - (options.daysAgo ?? lotSeq++) * 86_400_000);
  await W.addLot(getDb(), {
    agentId,
    ownerOxyUserId: ownerOf(agentId),
    orderId: `order-${randomUUID()}`,
    credits,
    amountMinorUnits: Math.round(((options.microsPerCredit ?? 5_000) * credits) / 10_000),
    currency: 'eur',
    microsPerCredit: options.microsPerCredit ?? 5_000,
    ratesSnapshot: options.rate === undefined ? {} : { [KEY]: options.rate },
    purchasedAt,
  });
}

const now = () => new Date();
const hold = (agentId: string, callId: string, seconds = 180, allowance = 0) =>
  W.createHold(getDb(), {
    agentId,
    ownerOxyUserId: ownerOf(agentId),
    callId,
    seconds,
    rateKey: KEY,
    retailEurMicrosPerMinute: RATE,
    allowanceSecondsPerPeriod: allowance,
    now: now(),
  });
const settle = (
  holdId: string,
  seconds: number,
  allowance = 0,
  final: 'settled' | 'released' = 'settled',
) =>
  W.settleHold(getDb(), {
    holdId,
    seconds,
    rateKey: KEY,
    retailEurMicrosPerMinute: RATE,
    allowanceSecondsPerPeriod: allowance,
    final,
  });
const balance = (agentId: string) => W.readBalance(getDb(), agentId, now());
const lots = (agentId: string) =>
  getDb()
    .select()
    .from(T.gemiePhoneLots)
    .where(eq(T.gemiePhoneLots.agentId, agentId))
    .orderBy(T.gemiePhoneLots.purchasedAt);

beforeAll(() => {
  if (!connectPostgres(process.env.DATABASE_URL)) throw new Error('DATABASE_URL is not set');
});
afterAll(async () => {
  await closePostgres();
});

describe('paying for a call', () => {
  it('holds the first minutes, then charges the seconds the line was up, prorated, and gives the rest back', async () => {
    const a = agent();
    await lot(a, 10_000); // EUR 50
    const held = await hold(a, 'c1', 180);
    expect(held).toMatchObject({ ok: true });
    if (!held.ok) return;
    // 180 s at 4,000 a second is 720,000 micro-euros: 144 credits of 5,000.
    expect(held.creditsHeld).toBe(144);
    expect(await balance(a)).toMatchObject({ credits: 10_000 - 144, held: 144 });

    const settled = await settle(held.holdId, 61);
    // 61 s = 244,000: 49 credits (rounded up).
    expect(settled).toMatchObject({ settled: true, creditsCharged: 49, chargedEurMicros: 244_000 });
    expect(await balance(a)).toMatchObject({ credits: 10_000 - 49, held: 0 });
  });

  it('charges nothing for a call that never connected', async () => {
    const a = agent();
    await lot(a, 1_000);
    const held = await hold(a, 'c2');
    if (!held.ok) throw new Error('not held');
    expect(await settle(held.holdId, 0)).toMatchObject({ settled: true, creditsCharged: 0 });
    expect(await balance(a)).toMatchObject({ credits: 1_000, held: 0 });
    const ledger = await W.listLedger(getDb(), a);
    expect(ledger.filter((entry) => entry.kind === 'usage')).toEqual([]);
  });

  it('refuses a call the credit does not cover, and leaves the credit alone', async () => {
    const a = agent();
    await lot(a, 100);
    expect(await hold(a, 'c3')).toEqual({ ok: false, reason: 'insufficient' });
    expect(await balance(a)).toMatchObject({ credits: 100, held: 0 });
    expect(await hold(agent(), 'c3b')).toEqual({ ok: false, reason: 'insufficient' });
  });

  it('is settled once however many say the call is over', async () => {
    const a = agent();
    await lot(a, 10_000);
    const held = await hold(a, 'c4');
    if (!held.ok) throw new Error('not held');
    const results = await Promise.all([
      settle(held.holdId, 60),
      settle(held.holdId, 60),
      settle(held.holdId, 60),
    ]);
    expect(results.filter((result) => result.settled)).toHaveLength(1);
    expect(await balance(a)).toMatchObject({ credits: 10_000 - 48, held: 0 });
    // A replayed webhook, much later, changes nothing.
    expect((await settle(held.holdId, 600)).settled).toBe(false);
    expect(await balance(a)).toMatchObject({ credits: 10_000 - 48 });
    const usage = (await W.listLedger(getDb(), a)).filter((entry) => entry.kind === 'usage');
    expect(usage).toHaveLength(1);
  });

  it('holds once for one call, however many times it is asked', async () => {
    const a = agent();
    await lot(a, 10_000);
    const [first, second] = await Promise.all([hold(a, 'c5'), hold(a, 'c5')]);
    expect(first).toMatchObject({ ok: true });
    expect(second).toMatchObject({ ok: true });
    expect((await balance(a)).held).toBe(144);
  });

  it('cannot spend what is not there: two calls that together exceed the credit, one wins', async () => {
    const a = agent();
    await lot(a, 200); // one 3-minute hold needs 144
    const results = await Promise.all([hold(a, 'r1'), hold(a, 'r2'), hold(a, 'r3')]);
    expect(results.filter((result) => result.ok)).toHaveLength(1);
    const { credits, held } = await balance(a);
    expect(credits).toBeGreaterThanOrEqual(0);
    expect(credits + held).toBe(200);
  });

  it('records what no lot could cover when a call outruns its hold, and never goes below zero', async () => {
    const a = agent();
    await lot(a, 160);
    const held = await hold(a, 'c6', 180);
    if (!held.ok) throw new Error('not held');
    // A ten-minute call on 160 credits (EUR 0.80 = 200 s).
    const settled = await settle(held.holdId, 600);
    expect(settled.creditsCharged).toBe(160);
    expect(settled.uncollectedEurMicros).toBeGreaterThan(0);
    expect(await balance(a)).toMatchObject({ credits: 0, held: 0 });
  });

  it('extends a hold for a call that runs long, and says when it cannot', async () => {
    const a = agent();
    await lot(a, 300);
    const held = await hold(a, 'c7', 180);
    if (!held.ok) throw new Error('not held');
    const base = {
      holdId: held.holdId,
      agentId: a,
      ownerOxyUserId: ownerOf(a),
      seconds: 120,
      rateKey: KEY,
      retailEurMicrosPerMinute: RATE,
      allowanceSecondsPerPeriod: 0,
    };
    expect(await W.extendHold(getDb(), base)).toMatchObject({ ok: true });
    expect((await balance(a)).held).toBe(144 + 96);
    // 300 - 240 = 60 credits left: not another two minutes (96).
    expect(await W.extendHold(getDb(), base)).toEqual({ ok: false, reason: 'insufficient' });
  });
});

describe('the oldest lot first, at its own price', () => {
  it('pays from the oldest lot, then crosses into the next at the next one’s price', async () => {
    const a = agent();
    await lot(a, 50, { daysAgo: 10, microsPerCredit: 4_000 }); // EUR 0.20 of value: 50 seconds
    await lot(a, 1_000, { daysAgo: 1, microsPerCredit: 3_000 });
    const held = await hold(a, 'f1', 180);
    if (!held.ok) throw new Error('not held');
    // 50 s from the old lot (200,000 = 50 credits); 130 s = 520,000 from the new one at 3,000: 174.
    const [old, fresh] = await lots(a);
    expect(old!.remaining).toBe(0);
    expect(fresh!.remaining).toBe(1_000 - 174);
    const settled = await settle(held.holdId, 100);
    // 100 s: all of the old lot (50 s), 50 s of the new (200,000 = 67 credits).
    expect(settled.creditsCharged).toBe(50 + 67);
    const [, after] = await lots(a);
    expect(after!.remaining).toBe(1_000 - 67);
  });

  it('charges a lot at the price it was bought at, whatever the price is now', async () => {
    const a = agent();
    // Bought when a minute was EUR 0.12 (2,000 a second), 1,000 credits of 5,000.
    await lot(a, 1_000, { rate: 120_000 });
    const held = await hold(a, 'f2', 60);
    if (!held.ok) throw new Error('not held');
    // 60 s at 0.12 is 120,000: 24 credits, not the 48 the current 0.24 would take.
    expect(held.creditsHeld).toBe(24);
    expect((await settle(held.holdId, 60)).creditsCharged).toBe(24);
  });
});

describe('the plan’s monthly allowance', () => {
  it('is drawn first, then the credit', async () => {
    const a = agent();
    await lot(a, 10_000);
    const held = await hold(a, 'p1', 180, 120); // 2 minutes included
    if (!held.ok) throw new Error('not held');
    // 120 s from the allowance; 60 s from credit: 240,000 = 48 credits.
    expect(held.creditsHeld).toBe(48);
    const settled = await settle(held.holdId, 150, 120);
    expect(settled).toMatchObject({ allowanceSecondsUsed: 120, balanceSeconds: 30 });
    expect(await balance(a)).toMatchObject({ credits: 10_000 - 24, allowanceSecondsUsed: 120 });
  });

  it('lets a gemie with no credit at all call within its allowance', async () => {
    const a = agent();
    const held = await hold(a, 'p2', 180, 600);
    expect(held).toMatchObject({ ok: true, creditsHeld: 0 });
    if (!held.ok) return;
    const settled = await settle(held.holdId, 90, 600);
    expect(settled).toMatchObject({ allowanceSecondsUsed: 90, creditsCharged: 0 });
    expect(await balance(a)).toMatchObject({ credits: 0, allowanceSecondsUsed: 90 });
  });

  it('is a fixed amount: past it a gemie with no credit is refused', async () => {
    const a = agent();
    const first = await hold(a, 'p3', 180, 200);
    if (!first.ok) throw new Error('not held');
    await settle(first.holdId, 180, 200);
    expect(await hold(a, 'p4', 180, 200)).toEqual({ ok: false, reason: 'insufficient' });
  });

  it('starts over each calendar month', async () => {
    const a = agent();
    const lastMonth = new Date(Date.UTC(2026, 10, 15));
    const first = await W.createHold(getDb(), {
      agentId: a,
      ownerOxyUserId: ownerOf(a),
      callId: 'p5',
      seconds: 180,
      rateKey: KEY,
      retailEurMicrosPerMinute: RATE,
      allowanceSecondsPerPeriod: 180,
      now: lastMonth,
    });
    if (!first.ok) throw new Error('not held');
    await settle(first.holdId, 180, 180);
    // November's allowance is spent; today's month has all of its own.
    expect(await hold(a, 'p6', 180, 180)).toMatchObject({ ok: true, creditsHeld: 0 });
  });
});

describe('what failed can be tried again, and what is shared is shared', () => {
  it('lets a call whose first approval was refused be held again', async () => {
    const a = agent();
    await lot(a, 10_000);
    const first = await hold(a, 'again');
    if (!first.ok) throw new Error('not held');
    await settle(first.holdId, 0, 0, 'released');
    expect((await balance(a)).credits).toBe(10_000);
    // Released, not settled: the same call may be held once more.
    expect(await hold(a, 'again')).toMatchObject({ ok: true });
    expect((await balance(a)).held).toBe(144);
    // A call that was settled is over: never held again.
    const done = await hold(agent(), 'never');
    void done;
    const b = agent();
    await lot(b, 10_000);
    const second = await hold(b, 'done');
    if (!second.ok) throw new Error('not held');
    await settle(second.holdId, 30);
    expect(await hold(b, 'done')).toEqual({ ok: false, reason: 'insufficient' });
  });

  it('shares the plan’s allowance among all of an owner’s gemies', async () => {
    const shared = `owner-${randomUUID()}`;
    const one = agent(shared);
    const two = agent(shared);
    const first = await hold(one, 'sh1', 120, 120);
    expect(first).toMatchObject({ ok: true, creditsHeld: 0 });
    if (!first.ok) return;
    await settle(first.holdId, 120, 120);
    // The owner's 120 seconds are spent: the second gemie has none left of its own.
    expect(await hold(two, 'sh2', 180, 120)).toEqual({ ok: false, reason: 'insufficient' });
  });
});

describe('the owner’s monthly limit', () => {
  it('refuses a call that would pass it, and counts what calls spend', async () => {
    const a = agent();
    await lot(a, 10_000);
    await W.setSpendCap(getDb(), { agentId: a, ownerOxyUserId: ownerOf(a), capCredits: 200 });
    const first = await hold(a, 'k1', 180); // 144
    expect(first).toMatchObject({ ok: true });
    if (!first.ok) return;
    expect(await hold(a, 'k2', 180)).toEqual({ ok: false, reason: 'cap' });
    // Settled for less than held: the room comes back.
    await settle(first.holdId, 60);
    expect(await balance(a)).toMatchObject({ creditsSpent: 48, spendCapCredits: 200 });
    expect(await hold(a, 'k3', 180)).toMatchObject({ ok: true });
  });

  it('stops a call in progress from being extended past it', async () => {
    const a = agent();
    await lot(a, 10_000);
    await W.setSpendCap(getDb(), { agentId: a, ownerOxyUserId: ownerOf(a), capCredits: 150 });
    const held = await hold(a, 'k4', 180);
    if (!held.ok) throw new Error('not held');
    expect(
      await W.extendHold(getDb(), {
        holdId: held.holdId,
        agentId: a,
        ownerOxyUserId: ownerOf(a),
        seconds: 120,
        rateKey: KEY,
        retailEurMicrosPerMinute: RATE,
        allowanceSecondsPerPeriod: 0,
      }),
    ).toEqual({ ok: false, reason: 'cap' });
  });

  it('is no limit when it is null, and 0 refuses every paid call', async () => {
    const a = agent();
    await lot(a, 10_000);
    expect(await hold(a, 'k5')).toMatchObject({ ok: true });
    await W.setSpendCap(getDb(), { agentId: a, ownerOxyUserId: ownerOf(a), capCredits: 0 });
    expect(await hold(a, 'k6')).toEqual({ ok: false, reason: 'cap' });
    await W.setSpendCap(getDb(), { agentId: a, ownerOxyUserId: ownerOf(a), capCredits: null });
    expect(await hold(a, 'k7')).toMatchObject({ ok: true });
  });
});

describe('a top-up', () => {
  it('is one lot per order, however often it is granted', async () => {
    const a = agent();
    const input = {
      agentId: a,
      ownerOxyUserId: ownerOf(a),
      orderId: `order-${randomUUID()}`,
      credits: 1_000,
      amountMinorUnits: 499,
      currency: 'eur',
      microsPerCredit: 4_990,
      ratesSnapshot: { [KEY]: RATE },
      purchasedAt: now(),
    };
    const granted = await Promise.all([
      W.addLot(getDb(), input),
      W.addLot(getDb(), input),
      W.addLot(getDb(), input),
    ]);
    expect(granted.filter(Boolean)).toHaveLength(1);
    expect(await balance(a)).toMatchObject({ credits: 1_000 });
    const ledger = await W.listLedger(getDb(), a);
    expect(ledger).toMatchObject([
      { kind: 'top_up', credits: 1_000, description: 'Gemie phone credit' },
    ]);
  });
});

describe('the monthly line fee', () => {
  const fee = (agentId: string, key: string, eurMicros = 3_000_000) =>
    chargeLineFee(getDb(), { agentId, ownerOxyUserId: ownerOf(agentId), eurMicros, dedupKey: key });

  it('is taken from the credit once a month, and a retry adds nothing', async () => {
    const a = agent();
    await lot(a, 1_000, { microsPerCredit: 5_000 }); // EUR 5
    expect(await fee(a, `line:${a}:2026-12`)).toBe('charged'); // EUR 3 = 600 credits
    expect(await fee(a, `line:${a}:2026-12`)).toBe('already');
    expect(await balance(a)).toMatchObject({ credits: 400 });
    const ledger = await W.listLedger(getDb(), a);
    expect(ledger.find((entry) => entry.kind === 'line_fee')).toMatchObject({
      credits: -600,
      description: 'Gemie phone line (monthly)',
    });
  });

  it('takes nothing, and says so, when the credit does not cover it', async () => {
    const a = agent();
    await lot(a, 100);
    expect(await fee(a, `line:${a}:2026-12`)).toBe('insufficient');
    expect(await balance(a)).toMatchObject({ credits: 100 });
  });
});

describe('nothing is left held', () => {
  it('a stale hold is listed, and releasing it gives everything back', async () => {
    const a = agent();
    await lot(a, 1_000);
    const held = await hold(a, 'h1');
    if (!held.ok) throw new Error('not held');
    await getDb()
      .update(T.gemiePhoneHolds)
      .set({ createdAt: sql`now() - interval '2 hours'` })
      .where(eq(T.gemiePhoneHolds.id, held.holdId));
    expect((await W.listStaleHolds(getDb(), 60 * 60_000)).map((row) => row.id)).toContain(
      held.holdId,
    );
    expect(await settle(held.holdId, 0, 0, 'released')).toMatchObject({
      settled: true,
      creditsCharged: 0,
    });
    expect(await balance(a)).toMatchObject({ credits: 1_000, held: 0 });
    expect((await W.listStaleHolds(getDb(), 60 * 60_000)).map((row) => row.id)).not.toContain(
      held.holdId,
    );
  });
});
