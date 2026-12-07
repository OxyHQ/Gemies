/**
 * `/billing/credit-packs`: the packs on sale, starting a purchase and reading
 * orders. Only a person's own session buys; nothing here grants a credit on the
 * client's word.
 */
import { Router, type Request, type Response } from 'express';
import { z } from 'zod';
import { authenticateToken, optionalAuth } from '../middleware/auth.js';
import type { CreditPackOrderRow } from '../db/billing/creditPackOrderRepository.js';
import type { CreditPackPublication } from '../lib/credit-packs/contract.js';
import {
  CreditPackRefusal,
  placeCreditPackOrder,
  readCreditPackOrder,
  recentCreditPackOrders,
} from '../lib/credit-packs/orders.js';
import { readCreditPackPublication } from '../lib/credit-packs/oxy-orders.js';
import { log } from '../lib/logger.js';

const router = Router();

const checkoutSchema = z.object({
  requestId: z.string().regex(/^[A-Za-z0-9_-]{8,80}$/),
  packId: z.string().min(1).max(64),
  packVersion: z.number().int().positive(),
  credits: z.number().int().positive(),
  amountMinorUnits: z.number().int().positive(),
  country: z.string().regex(/^[A-Z]{2}$/),
  consent: z.object({ accepted: z.boolean(), textVersion: z.string().min(1).max(80) }),
  /** A gemie of the buyer's whose phone credit this tops up (docs/calls-api.md). */
  gemieId: z.string().min(1).max(80).optional(),
});

function serializeCatalogue(publication: CreditPackPublication) {
  return {
    purchasesAvailable: publication.purchase === 'available',
    euPurchasesAvailable: publication.euPurchase === 'available',
    currency: publication.currency,
    termsVersion: publication.termsVersion,
    packs: publication.packs.map((pack) => ({
      id: pack.packId,
      version: pack.version,
      credits: pack.credits,
      amountMinorUnits: pack.amountMinorUnits,
    })),
    customAmount: publication.customAmount,
  };
}

function serializeOrder(order: CreditPackOrderRow) {
  return {
    id: order.id,
    status: order.status,
    closedReason: order.closedReason,
    credits: order.credits,
    amountMinorUnits: order.amountMinorUnits,
    currency: order.currency,
    gemieId: order.targetAgentId,
    createdAt: order.createdAt,
  };
}

/** The signed-in person, never a service or a machine key acting for one. */
function buyerId(req: Request): string | null {
  return req.user && !req.serviceApp && !req.machineCredential ? req.user.id : null;
}

function respondFailure(error: unknown, res: Response) {
  if (error instanceof CreditPackRefusal)
    return res.status(error.status).json({ error: error.code });
  log.credits.error({ err: error }, 'Credit pack request failed');
  return res.status(503).json({ error: 'checkout_unavailable' });
}

router.get('/', optionalAuth, async (req: Request, res: Response) => {
  res.set('Cache-Control', 'no-store');
  try {
    const userId = buyerId(req);
    const [publication, orders] = await Promise.all([
      readCreditPackPublication(),
      userId ? recentCreditPackOrders(userId) : [],
    ]);
    return res.json({
      subjectAccountId: userId,
      catalogue: serializeCatalogue(publication),
      orders: orders.map(serializeOrder),
    });
  } catch (error: unknown) {
    return respondFailure(error, res);
  }
});

router.post('/checkout', authenticateToken, async (req: Request, res: Response) => {
  res.set('Cache-Control', 'no-store');
  const userId = buyerId(req);
  if (!userId) return res.status(403).json({ error: 'account_unavailable' });
  const input = checkoutSchema.safeParse(req.body);
  if (!input.success) return res.status(400).json({ error: 'invalid_input' });
  try {
    const { order, checkoutUrl } = await placeCreditPackOrder(userId, input.data);
    return res.json({ order: serializeOrder(order), ...(checkoutUrl ? { checkoutUrl } : {}) });
  } catch (error: unknown) {
    return respondFailure(error, res);
  }
});

router.get('/orders/:id', authenticateToken, async (req: Request, res: Response) => {
  res.set('Cache-Control', 'no-store');
  const userId = buyerId(req);
  if (!userId) return res.status(403).json({ error: 'account_unavailable' });
  try {
    const order = await readCreditPackOrder(userId, String(req.params.id));
    if (!order) return res.status(404).json({ error: 'order_not_found' });
    return res.json({ order: serializeOrder(order) });
  } catch (error: unknown) {
    return respondFailure(error, res);
  }
});

export default router;
