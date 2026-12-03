/**
 * A credit-pack purchase against real Postgres, with Oxy (the seller) doubled:
 * consent before any order, a clean refusal while sales are off, and credits
 * added exactly once however often a paid order is read.
 */
import { OxyApiError } from '@oxy.so/core';
import { eq } from 'drizzle-orm';
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import type { ApiDatabase } from '../../../db/index.js';
import type { CreditPackPublication, OxyCreditOrder } from '../contract.js';

const oxyState = {
  publication: null as unknown as CreditPackPublication,
  orders: new Map<string, OxyCreditOrder>(),
  refusal: null as OxyApiError | null,
};

vi.mock('../oxy-orders.js', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../oxy-orders.js')>()),
  readCreditPackPublication: vi.fn(async () => oxyState.publication),
  startOxyCreditOrder: vi.fn(async (userId: string, input: Record<string, unknown>) => {
    if (oxyState.refusal) throw oxyState.refusal;
    const key = input.operationKey as string;
    const order: OxyCreditOrder = oxyState.orders.get(key) ?? {
      state: 'pending',
      operationKey: key,
      accountId: userId,
      productId: 'gemies',
      packId: input.packId as string,
      packVersion: input.packVersion as number,
      credits: input.credits as number,
      amountMinorUnits: input.amountMinorUnits as number,
      currency: 'EUR',
      checkoutUrl: 'https://checkout.peable.to/c/cs_test#cs=cs_test_secret_x',
    };
    oxyState.orders.set(key, order);
    return order;
  }),
  readOxyCreditOrder: vi.fn(async (_userId: string, key: string) => {
    const order = oxyState.orders.get(key);
    if (!order) throw refusal(404, 'CHECKOUT_NOT_FOUND');
    return order;
  }),
}));
vi.mock('../../realtime/account.js', () => ({ publishCreditsChanged: vi.fn() }));

function refusal(status: number, code: string): OxyApiError {
  return new OxyApiError(code, {
    status,
    code: 'SERVER_ERROR',
    response: { status, statusText: '', data: { error: code } },
  });
}

const { closePostgres, connectPostgres } = await import('../../../db/index.js');
const { findUserCredits } = await import('../../../db/billing/userCreditsRepository.js');
const { transactions } = await import('../../../db/schema/billing.js');
const { creditPackOrders } = await import('../../../db/schema/credit-packs.js');
const { placeCreditPackOrder, readCreditPackOrder, recentCreditPackOrders, sweepCreditPackOrders } =
  await import('../orders.js');

let db: ApiDatabase;
beforeAll(() => {
  const connection = connectPostgres(process.env.DATABASE_URL);
  if (!connection) throw new Error('DATABASE_URL is not set; vitest.pg.globalSetup.ts must run.');
  db = connection;
});
afterAll(closePostgres);
beforeEach(() => {
  oxyState.refusal = null;
  oxyState.orders.clear();
  oxyState.publication = {
    productId: 'gemies',
    purchase: 'available',
    euPurchase: 'unavailable',
    currency: 'EUR',
    termsVersion: 'consent-v1',
    packs: [{ packId: 'credits_1000', version: 1, credits: 1000, amountMinorUnits: 499 }],
    customAmount: null,
  };
});

const buyer = () => `oxy-buyer-${Math.random().toString(36).slice(2, 10)}`;
const input = (requestId: string = crypto.randomUUID()) => ({
  requestId,
  packId: 'credits_1000',
  packVersion: 1,
  credits: 1000,
  amountMinorUnits: 499,
  country: 'US',
  consent: { accepted: true, textVersion: 'consent-v1' },
});
const orderCount = async (userId: string) =>
  (await db.select().from(creditPackOrders).where(eq(creditPackOrders.oxyUserId, userId))).length;
const pay = (id: string) => {
  const order = oxyState.orders.get(id);
  if (!order) throw new Error('no order');
  oxyState.orders.set(id, { ...order, state: 'fulfilled', checkoutUrl: undefined });
};

describe('placing a credit pack order', () => {
  it('refuses without consent and records nothing', async () => {
    const userId = buyer();
    await expect(
      placeCreditPackOrder(userId, {
        ...input(),
        consent: { accepted: false, textVersion: 'consent-v1' },
      }),
    ).rejects.toMatchObject({ status: 400, code: 'consent_required' });
    expect(await orderCount(userId)).toBe(0);
  });

  it('answers unavailable while sales are off, and a stale consent text as changed', async () => {
    const userId = buyer();
    oxyState.publication = { ...oxyState.publication, purchase: 'unavailable' };
    await expect(placeCreditPackOrder(userId, input())).rejects.toMatchObject({
      status: 503,
      code: 'purchases_unavailable',
    });
    oxyState.publication = { ...oxyState.publication, purchase: 'available' };
    await expect(
      placeCreditPackOrder(userId, {
        ...input(),
        consent: { accepted: true, textVersion: 'consent-v0' },
      }),
    ).rejects.toMatchObject({ status: 409, code: 'checkout_review_changed' });
    expect(await orderCount(userId)).toBe(0);
  });

  it('passes on a country refusal and keeps no order for it', async () => {
    const userId = buyer();
    oxyState.refusal = refusal(403, 'PURCHASES_UNAVAILABLE_IN_COUNTRY');
    await expect(placeCreditPackOrder(userId, { ...input(), country: 'ES' })).rejects.toMatchObject(
      {
        status: 403,
        code: 'country_unavailable',
      },
    );
    expect(await orderCount(userId)).toBe(0);
  });

  it.each([
    [503, 'CHECKOUT_PROVIDER_UNAVAILABLE'],
    [429, 'CHECKOUT_PROVIDER_RATE_LIMITED'],
  ])('keeps the order when Oxy answers %s', async (status, code) => {
    const userId = buyer();
    oxyState.refusal = refusal(status, code);
    await expect(placeCreditPackOrder(userId, input())).rejects.toMatchObject({
      status: 503,
      code: 'checkout_unavailable',
    });
    expect(await orderCount(userId)).toBe(1);
  });

  it('records the consent and answers the hosted checkout, once per request', async () => {
    const userId = buyer();
    const request = input();
    const first = await placeCreditPackOrder(userId, request);
    const again = await placeCreditPackOrder(userId, request);
    expect(first.checkoutUrl).toContain('https://checkout.peable.to/c/');
    expect(again.order.id).toBe(first.order.id);
    expect(first.order).toMatchObject({
      status: 'pending',
      consentTextVersion: 'consent-v1',
      country: 'US',
      currency: 'eur',
    });
    expect(first.order.consentedAt).toBeInstanceOf(Date);
    await expect(placeCreditPackOrder(userId, { ...request, country: 'GB' })).rejects.toMatchObject(
      {
        code: 'idempotency_conflict',
      },
    );
    expect(await findUserCredits(db, userId)).toBeNull();
  });
});

describe('granting a paid order', () => {
  it('adds the credits to the paid balance exactly once', async () => {
    const userId = buyer();
    const { order } = await placeCreditPackOrder(userId, input());
    pay(order.id);
    await Promise.all([
      readCreditPackOrder(userId, order.id),
      readCreditPackOrder(userId, order.id),
      recentCreditPackOrders(userId),
      sweepCreditPackOrders(new Date(Date.now() + 3 * 60 * 1000)),
    ]);
    expect((await readCreditPackOrder(userId, order.id))?.status).toBe('fulfilled');
    expect((await findUserCredits(db, userId))?.creditsPaid).toBe(1000);
    const rows = await db.select().from(transactions).where(eq(transactions.oxyUserId, userId));
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({
      type: 'credit_purchase',
      amount: 499,
      currency: 'eur',
      credits: 1000,
    });
  });

  it('grants nothing for an order that differs from what was bought', async () => {
    const userId = buyer();
    const { order } = await placeCreditPackOrder(userId, input());
    pay(order.id);
    const paid = oxyState.orders.get(order.id);
    if (!paid) throw new Error('no order');
    oxyState.orders.set(order.id, { ...paid, credits: 50_000 });
    expect((await readCreditPackOrder(userId, order.id))?.status).toBe('pending');
    expect(await findUserCredits(db, userId)).toBeNull();
  });

  it('closes a refunded order, and another account cannot read it', async () => {
    const userId = buyer();
    const { order } = await placeCreditPackOrder(userId, input());
    const open = oxyState.orders.get(order.id);
    if (!open) throw new Error('no order');
    oxyState.orders.set(order.id, {
      ...open,
      state: 'closed',
      closedReason: 'country_unavailable',
    });
    expect(await readCreditPackOrder(buyer(), order.id)).toBeNull();
    expect(await readCreditPackOrder(userId, order.id)).toMatchObject({
      status: 'closed',
      closedReason: 'country_unavailable',
    });
  });
});
