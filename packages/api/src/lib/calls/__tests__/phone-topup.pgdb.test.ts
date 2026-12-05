/**
 * Topping up a gemie's phone credit through the credit-pack checkout that already exists
 * (docs/credit-purchases.md): the order names a gemie of the buyer's, and when Oxy says it is paid
 * the credits become a lot of that gemie's phone credit, not credits of the buyer's own.
 */

import { randomUUID } from 'node:crypto';
import { eq } from 'drizzle-orm';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';

vi.mock('../../logger.js', () => {
  const quiet = { info: vi.fn(), warn: vi.fn(), error: vi.fn(), debug: vi.fn() };
  return { log: new Proxy({}, { get: () => quiet }) };
});

const BUYER = `buyer-${randomUUID()}`;
const MINE = `agent-${randomUUID()}`;
const NOT_MINE = `agent-${randomUUID()}`;
vi.mock('../ownership.js', () => ({
  ownsGemie: vi.fn(async (userId: string, gemieId: string) => userId === BUYER && gemieId === MINE),
}));
vi.mock('../../realtime/account.js', () => ({
  publishCreditsChanged: vi.fn(async () => undefined),
}));
vi.mock('../../credit-packs/oxy-orders.js', () => ({
  readCreditPackPublication: vi.fn(async () => ({
    purchase: 'available',
    termsVersion: 'terms-1',
  })),
  oxyRefusal: () => undefined,
  readOxyCreditOrder: vi.fn(),
  startOxyCreditOrder: vi.fn(
    async (
      userId: string,
      input: {
        operationKey: string;
        packId: string;
        packVersion: number;
        credits: number;
        amountMinorUnits: number;
      },
    ) => ({
      state: 'fulfilled',
      operationKey: input.operationKey,
      accountId: userId,
      productId: 'gemies',
      packId: input.packId,
      packVersion: input.packVersion,
      credits: input.credits,
      amountMinorUnits: input.amountMinorUnits,
      currency: 'EUR',
    }),
  ),
}));

const { closePostgres, connectPostgres, getDb } = await import('../../../db/index.js');
const T = await import('../../../db/schema/calls.js');
const { userCredits, transactions } = await import('../../../db/schema/billing.js');
const { readBalance } = await import('../../../db/calls/phoneWalletRepository.js');
const { CreditPackRefusal, placeCreditPackOrder } = await import('../../credit-packs/orders.js');

const order = (gemieId?: string, requestId = `req-${randomUUID()}`) => ({
  requestId,
  packId: 'credits_1000',
  packVersion: 1,
  credits: 1_000,
  amountMinorUnits: 499,
  country: 'ES',
  consent: { accepted: true, textVersion: 'terms-1' },
  ...(gemieId === undefined ? {} : { gemieId }),
});

beforeAll(() => {
  if (!connectPostgres(process.env.DATABASE_URL)) throw new Error('DATABASE_URL is not set');
});
afterAll(async () => {
  await closePostgres();
});

describe('a top-up for a gemie’s phone', () => {
  it('is refused for a gemie that is not the buyer’s', async () => {
    await expect(placeCreditPackOrder(BUYER, order(NOT_MINE))).rejects.toBeInstanceOf(
      CreditPackRefusal,
    );
    await expect(placeCreditPackOrder(BUYER, order(NOT_MINE))).rejects.toMatchObject({
      status: 403,
      code: 'gemie_unavailable',
    });
  });

  it('becomes a lot of the gemie’s phone credit, once, and leaves the buyer’s own credits alone', async () => {
    const requestId = `req-${randomUUID()}`;
    const { order: placed } = await placeCreditPackOrder(BUYER, order(MINE, requestId));
    expect(placed).toMatchObject({ status: 'fulfilled', targetAgentId: MINE });
    // Asking again with the same key resumes the same order; nothing more is granted.
    await placeCreditPackOrder(BUYER, order(MINE, requestId));

    const lots = await getDb()
      .select()
      .from(T.gemiePhoneLots)
      .where(eq(T.gemiePhoneLots.agentId, MINE));
    expect(lots).toHaveLength(1);
    expect(lots[0]).toMatchObject({
      orderId: placed.id,
      credits: 1_000,
      remaining: 1_000,
      microsPerCredit: 4_990,
      ownerOxyUserId: BUYER,
    });
    // The prices as they stood when it was bought travel with it.
    expect(Object.keys(lots[0]!.ratesSnapshot as object)).toContain('usage:livekit:US:mobile');
    expect(await readBalance(getDb(), MINE, new Date())).toMatchObject({ credits: 1_000 });

    expect(await getDb().select().from(userCredits).where(eq(userCredits.id, BUYER))).toEqual([]);
    const [ledger] = await getDb()
      .select()
      .from(transactions)
      .where(eq(transactions.oxyUserId, BUYER));
    expect(ledger).toMatchObject({ type: 'credit_purchase', description: 'Gemie phone credit' });
  });

  it('does not let one request key top up two different gemies', async () => {
    const requestId = `req-${randomUUID()}`;
    await placeCreditPackOrder(BUYER, order(MINE, requestId));
    await expect(placeCreditPackOrder(BUYER, order(undefined, requestId))).rejects.toMatchObject({
      code: 'idempotency_conflict',
    });
  });
});
