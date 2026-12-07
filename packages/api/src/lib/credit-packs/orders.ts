/**
 * Buying a credit pack. Oxy sells it on its own merchant; this process keeps the
 * buyer's order and consent, and adds the credits to the balance exactly once
 * when Oxy reads the order as paid. A browser return grants nothing.
 */
import { getDb } from '../../db/index.js';
import {
  type CreditPackOrderRow,
  claimDueCreditPackOrder,
  closeCreditPackOrder,
  deletePendingCreditPackOrder,
  findCreditPackOrder,
  insertCreditPackOrder,
  markCreditPackOrderFulfilled,
  selectDueCreditPackOrders,
  selectRecentCreditPackOrders,
} from '../../db/billing/creditPackOrderRepository.js';
import { insertTransaction } from '../../db/billing/transactionRepository.js';
import { addCredits, getOrCreateUserCredits } from '../../db/billing/userCreditsRepository.js';
import { addLot } from '../../db/calls/phoneWalletRepository.js';
import { reviveFlaggedLine } from '../calls/line-fees.js';
import { ownsGemie } from '../calls/ownership.js';
import { microsPerCredit } from '../../domain/phone-billing.js';
import { snapshotRates } from '../calls/phone-rates.js';
import { log } from '../logger.js';
import { publishCreditsChanged } from '../realtime/account.js';
import type { OxyCreditOrder } from './contract.js';
import {
  oxyRefusal,
  readCreditPackPublication,
  readOxyCreditOrder,
  startOxyCreditOrder,
} from './oxy-orders.js';

/** An order Oxy has no record of after this long was never created there. */
const ABANDONED_AFTER_MS = 60 * 60 * 1000;
const FRESH_ORDER_MS = 2 * 60 * 60 * 1000;
const FRESH_RECHECK_MS = 2 * 60 * 1000;
const STALE_RECHECK_MS = 60 * 60 * 1000;

/** A refusal the buyer is told, as an HTTP status and a stable code. */
export class CreditPackRefusal extends Error {
  constructor(
    readonly status: number,
    readonly code: string,
  ) {
    super(code);
    this.name = 'CreditPackRefusal';
  }
}

const REFUSALS: Readonly<Record<string, readonly [number, string]>> = {
  PURCHASES_UNAVAILABLE: [503, 'purchases_unavailable'],
  PRODUCT_ACCESS_NOT_CONFIGURED: [503, 'purchases_unavailable'],
  PURCHASES_UNAVAILABLE_IN_COUNTRY: [403, 'country_unavailable'],
  BILLING_EMAIL_REQUIRED: [403, 'billing_email_required'],
  ACCOUNT_UNAVAILABLE: [403, 'account_unavailable'],
  CHECKOUT_REVIEW_CHANGED: [409, 'checkout_review_changed'],
  INVALID_CREDIT_AMOUNT: [422, 'invalid_credit_amount'],
};

export interface CreditPackOrderInput {
  requestId: string;
  packId: string;
  packVersion: number;
  credits: number;
  amountMinorUnits: number;
  country: string;
  consent: { accepted: boolean; textVersion: string };
  /** A gemie of the buyer's whose phone credit this order tops up, instead of the buyer's own credits. */
  gemieId?: string;
}

/** Add a paid order's credits. The status transition makes it happen once. */
async function grant(order: CreditPackOrderRow): Promise<void> {
  if (order.targetAgentId) return grantGemiePhone(order, order.targetAgentId);
  const granted = await getDb().transaction(async (tx) => {
    if (!(await markCreditPackOrderFulfilled(tx, order.id, new Date()))) return false;
    await getOrCreateUserCredits(tx, order.oxyUserId);
    await insertTransaction(tx, {
      oxyUserId: order.oxyUserId,
      type: 'credit_purchase',
      amount: order.amountMinorUnits,
      currency: order.currency,
      credits: order.credits,
      status: 'completed',
      description: `Purchased ${order.credits.toLocaleString('en-US')} credits`,
      metadata: { dedup: `credit_pack:${order.id}` },
    });
    if (!(await addCredits(tx, order.oxyUserId, order.credits, 'paid')))
      throw new Error('Credit account disappeared during a grant');
    return true;
  });
  if (!granted) return;
  void publishCreditsChanged(order.oxyUserId);
  log.credits.info(
    { orderId: order.id, userId: order.oxyUserId, credits: order.credits },
    'Credit pack granted',
  );
}

/**
 * A pack bought for a gemie's phone becomes a lot of that gemie's phone credit (`phone-ledger.ts`),
 * with the price of every route as it stood when it was bought, and not credit of the buyer's own.
 * The same status transition makes it happen once; the lot is keyed by the order, so a retry adds
 * nothing.
 */
async function grantGemiePhone(order: CreditPackOrderRow, agentId: string): Promise<void> {
  const granted = await getDb().transaction(async (tx) => {
    const purchasedAt = new Date();
    if (!(await markCreditPackOrderFulfilled(tx, order.id, purchasedAt))) return false;
    await insertTransaction(tx, {
      oxyUserId: order.oxyUserId,
      type: 'credit_purchase',
      amount: order.amountMinorUnits,
      currency: order.currency,
      credits: order.credits,
      status: 'completed',
      description: 'Gemie phone credit',
      metadata: { dedup: `credit_pack:${order.id}`, gemieId: agentId },
    });
    await addLot(tx as never, {
      agentId,
      ownerOxyUserId: order.oxyUserId,
      orderId: order.id,
      credits: order.credits,
      amountMinorUnits: order.amountMinorUnits,
      currency: order.currency,
      microsPerCredit: microsPerCredit(order.amountMinorUnits, order.credits),
      ratesSnapshot: await snapshotRates(tx, purchasedAt),
      purchasedAt,
    });
    return true;
  });
  if (!granted) return;
  log.credits.info(
    { orderId: order.id, userId: order.oxyUserId, gemieId: agentId, credits: order.credits },
    'Gemie phone credit granted',
  );
  // A line paused for want of credit comes back once there is some.
  await reviveFlaggedLine(agentId).catch((err: unknown) =>
    log.credits.warn({ err, gemieId: agentId }, 'A paused phone line was not revived'),
  );
}

/** Apply what Oxy says about an order, after matching it to what the buyer ordered. */
async function applyOxyOrder(order: CreditPackOrderRow, oxyOrder: OxyCreditOrder): Promise<void> {
  if (
    oxyOrder.accountId !== order.oxyUserId ||
    oxyOrder.operationKey !== order.id ||
    oxyOrder.packId !== order.packId ||
    oxyOrder.packVersion !== order.packVersion ||
    oxyOrder.credits !== order.credits ||
    oxyOrder.amountMinorUnits !== order.amountMinorUnits
  )
    throw new Error(`Oxy order differs from credit pack order ${order.id}`);
  if (oxyOrder.state === 'fulfilled') await grant(order);
  else if (oxyOrder.state === 'closed')
    await closeCreditPackOrder(getDb(), order.id, oxyOrder.closedReason ?? 'unpaid');
}

/** Ask Oxy about one pending order. A failure leaves it pending for the next look. */
async function reconcile(order: CreditPackOrderRow): Promise<void> {
  try {
    await applyOxyOrder(order, await readOxyCreditOrder(order.oxyUserId, order.id));
  } catch (error) {
    if (
      oxyRefusal(error)?.code === 'CHECKOUT_NOT_FOUND' &&
      Date.now() - order.createdAt.getTime() > ABANDONED_AFTER_MS
    ) {
      await closeCreditPackOrder(getDb(), order.id, 'abandoned');
      return;
    }
    log.credits.warn({ err: error, orderId: order.id }, 'Credit pack order check deferred');
  }
}

async function reload(order: CreditPackOrderRow): Promise<CreditPackOrderRow> {
  const row = await findCreditPackOrder(getDb(), order.oxyUserId, { id: order.id });
  if (!row) throw new Error(`Credit pack order ${order.id} disappeared`);
  return row;
}

/**
 * Start (or resume) a purchase. Nothing is ordered without the buyer's consent
 * to the wording Oxy currently publishes.
 */
export async function placeCreditPackOrder(
  userId: string,
  input: CreditPackOrderInput,
): Promise<{ order: CreditPackOrderRow; checkoutUrl?: string }> {
  if (!input.consent.accepted) throw new CreditPackRefusal(400, 'consent_required');
  const db = getDb();
  if (input.gemieId !== undefined && !(await ownsGemie(userId, input.gemieId)))
    throw new CreditPackRefusal(403, 'gemie_unavailable');
  let order = await findCreditPackOrder(db, userId, { requestId: input.requestId });
  let created = false;
  if (!order) {
    const publication = await readCreditPackPublication();
    if (publication.purchase !== 'available')
      throw new CreditPackRefusal(503, 'purchases_unavailable');
    if (input.consent.textVersion !== publication.termsVersion)
      throw new CreditPackRefusal(409, 'checkout_review_changed');
    const now = new Date();
    const inserted = await insertCreditPackOrder(db, {
      oxyUserId: userId,
      requestId: input.requestId,
      packId: input.packId,
      packVersion: input.packVersion,
      credits: input.credits,
      amountMinorUnits: input.amountMinorUnits,
      country: input.country,
      targetAgentId: input.gemieId ?? null,
      consentTextVersion: input.consent.textVersion,
      consentedAt: now,
      nextCheckAt: new Date(now.getTime() + FRESH_RECHECK_MS),
    });
    created = inserted !== null;
    order = inserted ?? (await findCreditPackOrder(db, userId, { requestId: input.requestId }));
  }
  if (!order) throw new Error('Credit pack order was not recorded');
  if (
    order.packId !== input.packId ||
    order.packVersion !== input.packVersion ||
    order.credits !== input.credits ||
    order.amountMinorUnits !== input.amountMinorUnits ||
    order.country !== input.country ||
    order.targetAgentId !== (input.gemieId ?? null) ||
    order.consentTextVersion !== input.consent.textVersion
  )
    throw new CreditPackRefusal(409, 'idempotency_conflict');
  if (order.status !== 'pending') return { order };
  let oxyOrder: OxyCreditOrder;
  try {
    oxyOrder = await startOxyCreditOrder(userId, {
      operationKey: order.id,
      packId: order.packId,
      packVersion: order.packVersion,
      credits: order.credits,
      amountMinorUnits: order.amountMinorUnits,
      country: order.country,
      termsVersion: order.consentTextVersion,
    });
  } catch (error) {
    const refusal = oxyRefusal(error);
    const known =
      refusal && Object.hasOwn(REFUSALS, refusal.code) ? REFUSALS[refusal.code] : undefined;
    // A refusal means Oxy holds no order, so the row goes. An outage or a rate limit can
    // arrive after Oxy recorded one, so that row stays for the sweep to settle.
    const refused =
      known !== undefined ||
      (refusal !== undefined &&
        refusal.status >= 400 &&
        refusal.status < 500 &&
        refusal.status !== 429);
    if (created && refused) await deletePendingCreditPackOrder(db, order.id);
    log.credits.warn({ err: error, orderId: order.id }, 'Credit pack checkout refused');
    throw new CreditPackRefusal(known?.[0] ?? 503, known?.[1] ?? 'checkout_unavailable');
  }
  await applyOxyOrder(order, oxyOrder);
  return {
    order: await reload(order),
    ...(oxyOrder.checkoutUrl ? { checkoutUrl: oxyOrder.checkoutUrl } : {}),
  };
}

/** One order, checked with Oxy first while it is still pending. */
export async function readCreditPackOrder(
  userId: string,
  orderId: string,
): Promise<CreditPackOrderRow | null> {
  const order = await findCreditPackOrder(getDb(), userId, { id: orderId });
  if (order?.status !== 'pending') return order;
  await reconcile(order);
  return reload(order);
}

/** The buyer's latest orders; the newest pending ones are checked first. */
export async function recentCreditPackOrders(userId: string): Promise<CreditPackOrderRow[]> {
  const db = getDb();
  const orders = await selectRecentCreditPackOrders(db, userId, 10);
  const pending = orders.filter((order) => order.status === 'pending').slice(0, 3);
  if (!pending.length) return orders;
  await Promise.all(pending.map(reconcile));
  return selectRecentCreditPackOrders(db, userId, 10);
}

/** Orders whose buyer never came back: check the due ones. */
export async function sweepCreditPackOrders(now: Date = new Date()): Promise<void> {
  const db = getDb();
  for (const order of await selectDueCreditPackOrders(db, now, 20)) {
    const delay =
      now.getTime() - order.createdAt.getTime() < FRESH_ORDER_MS
        ? FRESH_RECHECK_MS
        : STALE_RECHECK_MS;
    if (await claimDueCreditPackOrder(db, order.id, now, new Date(now.getTime() + delay)))
      await reconcile(order);
  }
}
