import { randomUUID } from 'node:crypto';
import { eq } from 'drizzle-orm';
import { afterAll, afterEach, beforeAll, expect, it, vi } from 'vitest';
import { getOrCreateUserCredits } from '../../db/billing/userCreditsRepository';
import { closePostgres, connectPostgres, getDb } from '../../db';
import { userCredits } from '../../db/schema/billing';
import { creditOperations } from '../../db/schema/credit-operations';
import { createCreditPriceBook } from '../credit-price-snapshot';
import { productCreditSettings } from '../product-credit-contract';
import {
  finalizeFixedCredits,
  refundReservation,
  reserveCredits,
  restoreCreditReservation,
} from '../credits-manager';

const authority = vi.hoisted(() => ({ actingFor: vi.fn(), request: vi.fn(), dispose: vi.fn() }));
vi.mock('../oxy', () => ({ oxy: { actingFor: authority.actingFor } }));
vi.mock('../models/catalogue', () => ({ findCatalogueModel: async () => null }));

beforeAll(() => {
  if (!connectPostgres(process.env.DATABASE_URL)) throw new Error('Test DB required');
});
afterAll(closePostgres);
afterEach(() => {
  productCreditSettings.sharedOneCredits = false;
  vi.resetAllMocks();
});

async function fixture() {
  productCreditSettings.sharedOneCredits = true;
  authority.actingFor.mockReturnValue({ request: authority.request, dispose: authority.dispose });
  const userId = `one-fixture-${randomUUID()}`;
  await getOrCreateUserCredits(getDb(), userId);
  await getDb()
    .update(userCredits)
    .set({ creditsFree: 100, creditsPaid: 50 })
    .where(eq(userCredits.id, userId));
  return { userId, terms: { priceBook: createCreditPriceBook([]), requestedModel: 'fixed' } };
}

it('reserves the Oxy pool before legacy funds, and recovers the same Oxy operation for settlement and refund', async () => {
  const { userId, terms } = await fixture();
  authority.request.mockImplementation(async (method, _url, input) => {
    if (method === 'GET')
      return { subjectAccountId: userId, productAllowance: null, topUpCredits: 9 };
    return input.action === 'reserve' ? { status: 'reserved' } : { charged: input.credits };
  });
  const reservation = await reserveCredits(userId, 8, terms);
  expect(reservation).toMatchObject({
    grantKind: 'shared_product_allowance',
    initialFreeCredits: 100,
    initialPaidCredits: 50,
  });
  const restored = await restoreCreditReservation(userId, reservation?.operationId ?? '');
  expect(await finalizeFixedCredits(restored, 7, 'fixture')).toEqual({
    creditsCharged: 7,
    creditsRemaining: 9,
  });
  expect(await finalizeFixedCredits(restored, 7, 'fixture')).toEqual({
    creditsCharged: 7,
    creditsRemaining: 9,
  });
  expect(authority.request.mock.calls.filter(([, , body]) => body?.action === 'settle')).toEqual([
    [
      'POST',
      '/credits/product-operations',
      { action: 'settle', operationId: restored.operationId, credits: 7 },
      { cache: false, retry: true },
    ],
  ]);
  const aborted = await reserveCredits(userId, 8, terms);
  if (!aborted) throw new Error('Reservation missing');
  await refundReservation(aborted);
  await refundReservation(aborted);
  expect(
    authority.request.mock.calls.filter(
      ([, , body]) => body?.action === 'settle' && body.credits === 0,
    ),
  ).toHaveLength(1);
  expect(
    await getDb()
      .select()
      .from(creditOperations)
      .where(eq(creditOperations.id, aborted.operationId ?? '')),
  ).toMatchObject([{ status: 'refunded' }]);
  expect(await getDb().select().from(userCredits).where(eq(userCredits.id, userId))).toMatchObject([
    { creditsFree: 100, creditsPaid: 50 },
  ]);
  expect(authority.actingFor).toHaveBeenCalledWith({ accountId: userId });
});

it('uses standalone credits when the shared ledger reports no available allowance', async () => {
  const { userId, terms } = await fixture();
  authority.request.mockResolvedValue({ status: 'unavailable' });

  const reservation = await reserveCredits(userId, 8, terms);

  expect(reservation).toMatchObject({ grantKind: 'free_allowance' });
  expect(await getDb().select().from(userCredits).where(eq(userCredits.id, userId))).toMatchObject([
    { creditsFree: 92, creditsPaid: 50 },
  ]);
});

it('preserves local balances when Oxy cannot answer whether it reserved credits', async () => {
  const { userId, terms } = await fixture();
  authority.request.mockRejectedValue(new Error('timeout'));
  await expect(reserveCredits(userId, 8, terms)).rejects.toMatchObject({
    code: 'product_credit_authority_unavailable',
  });
  expect(await getDb().select().from(userCredits).where(eq(userCredits.id, userId))).toMatchObject([
    { creditsFree: 100, creditsPaid: 50 },
  ]);
});
