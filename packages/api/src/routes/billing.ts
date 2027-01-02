import { readAccountBillingEntitlements } from '../lib/account-billing-entitlements.js';
import { readSharedOneCreditPacks, startSharedOnePackCheckout } from '../lib/shared-one-credits';
import { configuredProductCheckout } from '../lib/product-credit-contract';
import { ProductCreditAuthorityUnavailableError } from '../lib/product-credit-access';
import { Router, type Request, type Response } from 'express';
import Stripe from 'stripe';
import { authenticateToken, optionalAuth } from '../middleware/auth.js';
import { oxy } from '../lib/oxy.js';
import { getDb } from '../db/index.js';
import {
  addCredits,
  findUserCreditsByStripeCustomerId,
  setStripeCustomerId,
  type UserCreditsRow,
} from '../db/billing/userCreditsRepository.js';
import {
  findActiveSubscription,
  updateSubscriptionByStripeId,
  upsertSubscriptionByStripeId,
  type SubscriptionRow,
} from '../db/billing/subscriptionRepository.js';
import {
  countTransactionsForUser,
  insertTransaction,
  isDuplicateTransaction,
  selectTransactionsForUser,
} from '../db/billing/transactionRepository.js';
import {
  getPlans,
  getFeatures,
  getPlanFeatures,
  type PlanFeatureData,
} from '../lib/gateway-client.js';
import { ensureStripePriceId } from '../lib/stripe-prices.js';
import { getOrCreateUserCredits } from '../lib/user-credits-helpers.js';
import { invalidateEntitlementsCache } from '../lib/plan-access.js';
import { isCompedSubscriptionId } from '../lib/seed-comped-accounts.js';
import { z } from 'zod';
import { readOxyOneTiers } from '../lib/oxy-one-plans.js';
import { sharedOneCreditsEnabled } from '../lib/product-credit-contract.js';
import { log } from '../lib/logger.js';
import { getSafeErrorMessage } from '../lib/errors/sanitize.js';
import { publishCreditsChanged } from '../lib/realtime/account.js';

const router = Router();
router.get('/product-checkout', (_req: Request, res: Response) => {
  res.set('Cache-Control', 'no-store');
  try {
    return res.json(configuredProductCheckout());
  } catch {
    return res.status(503).json({ error: 'product_checkout_unconfigured' });
  }
});

/**
 * Stripe is an optional dependency of the deployment: without its key the
 * billing routes cannot do their job, and that is a statement about the
 * environment, not a server fault. It is raised as its own type so a route can
 * answer 503 `billing_unavailable` instead of a 500 that pages as a crash.
 */
class BillingNotConfiguredError extends Error {
  constructor() {
    super('STRIPE_SECRET_KEY is not defined');
    this.name = 'BillingNotConfiguredError';
  }
}

/** The failure response of a handler that needs Stripe. Returns true when it answered. */
function respondBillingUnavailable(error: unknown, res: Response): boolean {
  if (!(error instanceof BillingNotConfiguredError)) return false;
  log.credits.warn('Billing request refused: Stripe is not configured');
  res.status(503).json({ error: 'billing_unavailable' });
  return true;
}

let stripeInstance: Stripe | null = null;

function getStripe(): Stripe {
  if (!stripeInstance) {
    if (!process.env.STRIPE_SECRET_KEY) {
      throw new BillingNotConfiguredError();
    }
    stripeInstance = new Stripe(process.env.STRIPE_SECRET_KEY, {
      apiVersion: '2026-11-18.endive',
    });
  }
  return stripeInstance;
}

/**
 * How old a Stripe webhook signature may be, in seconds, before it is refused as a replay.
 *
 * Set explicitly rather than left to the SDK's default: stripe-node 23 reads an omitted
 * `tolerance` as its default but a `0` as "skip the timestamp check", so the value that
 * keeps replay protection on is written here. Always positive.
 */
export const STRIPE_WEBHOOK_TOLERANCE_SECONDS = 300;

function getWebhookSecret(): string {
  return process.env.STRIPE_WEBHOOK_SECRET || '';
}

// Helper to get or create Stripe customer
async function getOrCreateStripeCustomer(
  userId: string,
  userCredits: UserCreditsRow,
): Promise<string> {
  const existingCustomerId = userCredits.stripeCustomerId;

  if (existingCustomerId) {
    try {
      await getStripe().customers.retrieve(existingCustomerId);
      return existingCustomerId;
    } catch (err: unknown) {
      log.credits.warn(
        { err, customerId: existingCustomerId, userId },
        'Existing Stripe customer not retrievable — creating a new one',
      );
    }
  }

  // Fetch email from Oxy
  let email: string | undefined;
  try {
    const oxyUser = await oxy.users.get(userId);
    email = oxyUser?.email;
  } catch (e: unknown) {
    log.credits.error({ err: e }, 'Failed to fetch user from Oxy');
  }

  const customer = await getStripe().customers.create({
    email,
    metadata: { userId },
  });

  await setStripeCustomerId(getDb(), userId, customer.id);
  log.credits.info({ customerId: customer.id, userId }, 'Created Stripe customer');

  return customer.id;
}

/**
 * Oxy One's discounted credit packs, while that rollout is on. Gemies' own packs
 * are `/billing/credit-packs`: they are sold by Oxy, in euros, tax included.
 */
router.get('/packages', optionalAuth, async (req: Request, res: Response) => {
  try {
    if (req.user && req.accessToken && !req.serviceApp) {
      res.set('Cache-Control', 'no-store');
      const sharedPacks = await readSharedOneCreditPacks(req, req.user.id);
      if (sharedPacks) return res.json({ packages: sharedPacks, source: 'oxy_one' });
    }
    res.json({ packages: [] });
  } catch (error: unknown) {
    if (error instanceof ProductCreditAuthorityUnavailableError)
      return res.status(503).json({ error: error.code });
    log.credits.error({ err: error }, 'Error fetching packages');
    res.status(500).json({ error: getSafeErrorMessage(error, 'Failed to fetch credit packages') });
  }
});

const createCheckoutSchema = z.object({
  packageId: z.string(),
  successUrl: z.url(),
  cancelUrl: z.url(),
});

/** Checkout of an Oxy One credit pack. No other pack is sold from here. */
router.post('/checkout/credits', authenticateToken, async (req: Request, res: Response) => {
  try {
    const { packageId } = createCheckoutSchema.parse(req.body);
    const sharedPacks = await readSharedOneCreditPacks(req, req.user!.id);
    if (!sharedPacks) return res.status(503).json({ error: 'billing_unavailable' });
    if (!sharedPacks.some((pack) => pack.id === packageId))
      return res.status(400).json({ error: 'Invalid package ID' });
    return res.json(await startSharedOnePackCheckout(req, packageId));
  } catch (error: unknown) {
    if (error instanceof z.ZodError) {
      return res.status(400).json({ error: 'Invalid input', details: error.issues });
    }
    if (error instanceof ProductCreditAuthorityUnavailableError)
      return res.status(503).json({ error: error.code });
    log.credits.error({ err: error }, 'Error creating checkout session');
    res
      .status(500)
      .json({ error: getSafeErrorMessage(error, 'Failed to create checkout session') });
  }
});

router.get('/plans', async (req: Request, res: Response) => {
  try {
    const product = req.query.product as string | undefined;
    const planFilter: Record<string, unknown> = { isActive: true };
    if (product) planFilter.product = product;

    const [dbPlans, rawFeatures, rawPlanFeatures] = await Promise.all([
      getPlans(planFilter),
      getFeatures(),
      getPlanFeatures(),
    ]);
    // Filter features/plan-features client-side (API may return all)
    const allFeatures = rawFeatures.filter(
      (f) => f.isActive !== false && f.isVisibleOnPricing !== false,
    );
    const allPlanFeatures = rawPlanFeatures.filter((pf) => pf.enabled !== false);

    // Build lookup: planId -> featureId -> PlanFeature mapping
    const pfMap: Record<string, Record<string, PlanFeatureData>> = {};
    for (const pf of allPlanFeatures) {
      if (!pfMap[pf.planId]) pfMap[pf.planId] = {};
      pfMap[pf.planId][pf.featureId] = pf;
    }

    // Gemies sells the Oxy One tiers (see `lib/oxy-one-plans.ts`): the price, the credits and the
    // benefits shown are the ones checkout charges and Oxy grants. Read once for the whole list; a
    // catalogue Oxy cannot answer is an outage, never a stale price.
    const oxyOne =
      sharedOneCreditsEnabled() && (product === undefined || product === 'alia')
        ? await readOxyOneTiers()
        : null;

    const plans = dbPlans.flatMap((p) => {
      const planId = p.planId;
      const sold = oxyOne?.get(planId);
      // A paid tier Oxy does not publish cannot be bought, so it is not offered.
      if (oxyOne && !p.isFree && sold === undefined) return [];
      const planMappings = pfMap[planId] || {};

      // Build feature groups from Feature + PlanFeature collections
      const groupMap = new Map<string, { label: string; description?: string }[]>();

      for (const feat of allFeatures) {
        const mapping = planMappings[feat.featureId];
        if (!mapping) continue;

        const category = feat.category;
        if (!groupMap.has(category)) groupMap.set(category, []);

        groupMap.get(category)!.push({
          label: mapping.displayLabel || feat.label,
          description: mapping.displayDescription || feat.description,
        });
      }

      // Convert to array, preserving category order from features query
      const features: { category: string; items: { label: string; description?: string }[] }[] = [];
      const seenCategories = new Set<string>();
      for (const feat of allFeatures) {
        if (seenCategories.has(feat.category)) continue;
        const items = groupMap.get(feat.category);
        if (items && items.length > 0) {
          features.push({ category: feat.category, items });
          seenCategories.add(feat.category);
        }
      }

      return [
        {
          id: planId,
          name: sold?.name ?? p.name,
          product: p.product,
          creditsPerMonth: sold?.creditsPerMonth ?? p.creditsPerMonth,
          monthlyPrice: sold?.monthlyPrice ?? p.monthlyPrice,
          annualPrice: sold?.annualPrice ?? p.annualPrice,
          currency: sold?.currency ?? p.currency,
          features: sold
            ? [
                {
                  category: 'Oxy One',
                  items: sold.benefits.map((label) => ({
                    // Oxy's catalogue still names the product "Alia"; the person buys Gemies.
                    label: label.replace(/^Alia\b/, 'Gemies'),
                  })),
                },
                ...features,
              ]
            : features,
          subtitle: p.subtitle,
          creditsLabel: sold
            ? `${sold.creditsPerMonth.toLocaleString('en-US')} credits / mo`
            : p.creditsLabel,
          isFeatured: p.isFeatured,
          isFree: p.isFree,
          sortOrder: p.sortOrder,
        },
      ];
    });
    res.json({ plans });
  } catch (error: unknown) {
    log.credits.error({ err: error }, 'Error fetching plans');
    res.status(500).json({ error: getSafeErrorMessage(error, 'Failed to fetch plans') });
  }
});

const createSubscriptionSchema = z.object({
  planId: z.string(),
  billingPeriod: z.enum(['monthly', 'annual']).default('monthly'),
  successUrl: z.url(),
  cancelUrl: z.url(),
});

router.post('/checkout/subscription', authenticateToken, async (req: Request, res: Response) => {
  // Once an individual offer is explicitly mapped, its financial writes belong
  // exclusively to Oxy. Keep legacy management/webhooks for existing records.
  try {
    if (configuredProductCheckout().plans.some((plan) => plan.planId === req.body?.planId))
      return res.status(409).json({ error: 'use_oxy_product_checkout' });
  } catch {
    return res.status(503).json({ error: 'product_checkout_unconfigured' });
  }

  try {
    const { planId, billingPeriod, successUrl, cancelUrl } = createSubscriptionSchema.parse(
      req.body,
    );
    const userId = req.user!.id;

    const matchingPlans = await getPlans({ planId, isActive: true, isFree: false });
    const plan = matchingPlans[0];
    if (!plan) {
      return res.status(400).json({ error: 'Invalid plan ID' });
    }

    const existingSubscription = await findActiveSubscription(getDb(), userId, {
      product: plan.product,
    });

    if (existingSubscription) {
      return res.status(409).json({
        error:
          'You already have an active subscription for this product. Please cancel it first or manage it from the billing page.',
      });
    }

    const userCredits = await getOrCreateUserCredits(userId);
    const customerId = await getOrCreateStripeCustomer(userId, userCredits);

    let stripePriceId: string;
    try {
      stripePriceId = await ensureStripePriceId(getStripe, plan.planId, billingPeriod);
    } catch (err: unknown) {
      log.credits.error(
        { err, planId: plan.planId, billingPeriod },
        'Failed to ensure Stripe price for checkout',
      );
      return res.status(500).json({ error: 'Failed to configure plan pricing' });
    }

    const lineItem = { price: stripePriceId, quantity: 1 };

    const session = await getStripe().checkout.sessions.create({
      customer: customerId,
      line_items: [lineItem],
      mode: 'subscription',
      allow_promotion_codes: true,
      success_url: successUrl,
      cancel_url: cancelUrl,
      metadata: { userId, planId: plan.planId, billingPeriod, product: plan.product },
      subscription_data: {
        metadata: { userId, planId: plan.planId, billingPeriod, product: plan.product },
      },
    });

    res.json({ sessionId: session.id, url: session.url });
  } catch (error: unknown) {
    if (error instanceof z.ZodError) {
      return res.status(400).json({ error: 'Invalid input', details: error.issues });
    }
    if (respondBillingUnavailable(error, res)) return;
    log.credits.error({ err: error }, 'Error creating subscription checkout');
    res
      .status(500)
      .json({ error: getSafeErrorMessage(error, 'Failed to create subscription checkout') });
  }
});

/**
 * The subscription as its CLIENTS read it.
 *
 * The Postgres port changed this response shape and nothing noticed, because
 * almost every account is on the free floor and gets `null` here. The row it
 * started returning is flat — `planSnapshotName`, `planSnapshotPrice` — while
 * `packages/app` (and the since-retired developer console) read `subscription.plan.name`
 * and `subscription.plan.planId`. So a paying account rendered a blank plan on
 * the settings screen, an unmarked tier on the plans screen, and a TypeError in
 * `credits-panel.tsx`, which reaches `.plan.name` without a guard.
 *
 * Serialising here rather than teaching three screens to read `planSnapshot*`:
 * the nested `plan` is what the clients were written against and what the
 * snapshot columns MEAN — the plan as sold, frozen.
 *
 * The Stripe and owner ids are deliberately NOT in it. No client reads one
 * (measured across both), a customer id is not a customer's business, and
 * shipping `stripeSubscriptionId` would invite a client to test the `comp_`
 * prefix itself instead of reading `isComped`.
 */
function serializeSubscription(row: SubscriptionRow) {
  return {
    status: row.status,
    currentPeriodStart: row.currentPeriodStart,
    currentPeriodEnd: row.currentPeriodEnd,
    cancelAtPeriodEnd: row.cancelAtPeriodEnd,
    /**
     * A comped plan is not billed and has no Stripe object, so the two
     * management actions do not apply to it — the API refuses both with a 400
     * and this is how a client knows not to offer them.
     */
    isComped: isCompedSubscriptionId(row.stripeSubscriptionId),
    plan: {
      planId: row.planSnapshotPlanId,
      name: row.planSnapshotName,
      product: row.planSnapshotProduct,
      creditsPerMonth: row.planSnapshotCreditsPerMonth,
      price: row.planSnapshotPrice,
      currency: row.planSnapshotCurrency,
      billingPeriod: row.planSnapshotBillingPeriod,
    },
    createdAt: row.createdAt,
  };
}

router.get('/subscription', optionalAuth, async (req: Request, res: Response) => {
  try {
    if (!req.user) {
      return res.json({ subscription: null });
    }
    const product = req.query.product as string | undefined;
    const subscription = await findActiveSubscription(getDb(), req.user.id, {
      ...(product ? { product } : {}),
    });
    res.json({ subscription: subscription && serializeSubscription(subscription) });
  } catch (error: unknown) {
    log.credits.error({ err: error }, 'Error fetching subscription');
    res.status(500).json({ error: getSafeErrorMessage(error, 'Failed to fetch subscription') });
  }
});

router.post('/subscription/cancel', authenticateToken, async (req: Request, res: Response) => {
  try {
    const subscription = await findActiveSubscription(getDb(), req.user!.id);

    if (!subscription) {
      return res.status(404).json({ error: 'No active subscription found' });
    }

    // A comped subscription has no Stripe object behind it
    // (`lib/seed-comped-accounts.ts`), so handing its synthetic id to Stripe would be
    // a `resource_missing` surfacing as a 500 on a request that is simply not
    // applicable. There is nothing to cancel: the grant is re-asserted on the
    // account's next request either way.
    if (isCompedSubscriptionId(subscription.stripeSubscriptionId)) {
      return res.status(400).json({
        error: 'This plan is complimentary and is not billed, so there is nothing to cancel.',
      });
    }

    await getStripe().subscriptions.update(subscription.stripeSubscriptionId, {
      cancel_at_period_end: true,
    });

    const canceled = await updateSubscriptionByStripeId(
      getDb(),
      subscription.stripeSubscriptionId,
      { cancelAtPeriodEnd: true },
    );

    res.json({
      message: 'Subscription will be canceled at end of billing period',
      subscription: canceled && serializeSubscription(canceled),
    });
  } catch (error: unknown) {
    if (respondBillingUnavailable(error, res)) return;
    log.credits.error({ err: error }, 'Error canceling subscription');
    res.status(500).json({ error: getSafeErrorMessage(error, 'Failed to cancel subscription') });
  }
});

const changePlanSchema = z.object({
  planId: z.string(),
  billingPeriod: z.enum(['monthly', 'annual']).default('monthly'),
});

router.post('/subscription/change-plan', authenticateToken, async (req: Request, res: Response) => {
  try {
    if (configuredProductCheckout().plans.some((plan) => plan.planId === req.body?.planId))
      return res.status(409).json({ error: 'use_oxy_product_checkout' });
    const { planId, billingPeriod } = changePlanSchema.parse(req.body);
    const userId = req.user!.id;

    // Find existing active subscription
    const subscription = await findActiveSubscription(getDb(), userId);

    if (!subscription) {
      return res.status(404).json({ error: 'No active subscription found' });
    }

    // Same refusal as `/subscription/cancel`, and for the same reason: this
    // subscription is a comp, not a Stripe mirror, and it already holds the most
    // expensive plan its product sells.
    if (isCompedSubscriptionId(subscription.stripeSubscriptionId)) {
      return res
        .status(400)
        .json({ error: 'This plan is complimentary and is not billed, so it cannot be changed.' });
    }

    // Find target plan
    const targetPlans = await getPlans({ planId, isActive: true, isFree: false });
    const targetPlan = targetPlans[0];
    if (!targetPlan) {
      return res.status(400).json({ error: 'Invalid plan ID' });
    }

    // Guard: same plan + same billing period
    if (subscription.planId === planId && subscription.billingPeriod === billingPeriod) {
      return res.status(400).json({ error: 'You are already on this plan' });
    }

    // Look up current plan for sortOrder comparison
    // `plan_id` is nullable on the row: a subscription created before the
    // column existed has none, and `getPlans({ planId: undefined })` would then
    // return the WHOLE catalogue rather than nothing.
    if (!subscription.planId) {
      return res.status(500).json({ error: 'Current plan not found' });
    }
    const currentPlans = await getPlans({ planId: subscription.planId });
    const currentPlan = currentPlans[0];
    if (!currentPlan) {
      return res.status(500).json({ error: 'Current plan not found' });
    }

    const isUpgrade = targetPlan.sortOrder > currentPlan.sortOrder;
    const isAnnual = billingPeriod === 'annual';

    let targetPriceId: string;
    try {
      targetPriceId = await ensureStripePriceId(getStripe, targetPlan.planId, billingPeriod);
    } catch (err: unknown) {
      log.credits.error(
        { err, planId: targetPlan.planId, billingPeriod },
        'Failed to ensure Stripe price',
      );
      return res.status(500).json({ error: 'Failed to configure plan pricing' });
    }

    // Retrieve Stripe subscription to get item ID
    const stripeSubscription = await getStripe().subscriptions.retrieve(
      subscription.stripeSubscriptionId,
    );
    const itemId = stripeSubscription.items.data[0]?.id;
    if (!itemId) {
      return res.status(500).json({ error: 'Could not find subscription item' });
    }

    // If pending cancellation, undo it first
    if (stripeSubscription.cancel_at_period_end) {
      await getStripe().subscriptions.update(subscription.stripeSubscriptionId, {
        cancel_at_period_end: false,
      });
    }

    // Update the Stripe subscription
    await getStripe().subscriptions.update(subscription.stripeSubscriptionId, {
      items: [{ id: itemId, price: targetPriceId }],
      proration_behavior: isUpgrade ? 'always_invoice' : 'none',
      metadata: {
        ...stripeSubscription.metadata,
        planId: targetPlan.planId,
        billingPeriod,
        product: targetPlan.product,
      },
    });

    /**
     * The local mirror follows Stripe. The `plan_snapshot_*` fields move too:
     * a plan CHANGE is the customer agreeing to something different, so the
     * frozen record of what they bought is now the new plan. (What it must never
     * follow is an admin editing the catalogue — nothing here does that.)
     */
    const price = isAnnual ? targetPlan.annualPrice : targetPlan.monthlyPrice;
    await updateSubscriptionByStripeId(getDb(), subscription.stripeSubscriptionId, {
      planId: targetPlan.planId,
      billingPeriod,
      cancelAtPeriodEnd: false,
      stripePriceId: targetPriceId,
      planSnapshotPlanId: targetPlan.planId,
      planSnapshotName: targetPlan.name,
      planSnapshotProduct: targetPlan.product,
      planSnapshotCreditsPerMonth: targetPlan.creditsPerMonth,
      planSnapshotPrice: price,
      planSnapshotCurrency: targetPlan.currency,
      planSnapshotBillingPeriod: billingPeriod,
    });

    invalidateEntitlementsCache(userId);

    const direction = isUpgrade ? 'upgrade' : 'downgrade';
    log.credits.info(
      { userId, from: currentPlan.planId, to: targetPlan.planId, direction, billingPeriod },
      'Plan changed',
    );
    res.json({
      message: 'Plan changed successfully',
      subscription: serializeSubscription(subscription),
      direction,
    });
  } catch (error: unknown) {
    if (error instanceof z.ZodError) {
      return res.status(400).json({ error: 'Invalid input', details: error.issues });
    }
    if (respondBillingUnavailable(error, res)) return;
    log.credits.error({ err: error }, 'Error changing plan');
    res.status(500).json({ error: getSafeErrorMessage(error, 'Failed to change plan') });
  }
});

router.get('/transactions', authenticateToken, async (req: Request, res: Response) => {
  try {
    const { limit = 20, offset = 0 } = req.query;
    const db = getDb();
    const transactions = await selectTransactionsForUser(db, req.user!.id, {
      limit: Number(limit),
      offset: Number(offset),
    });
    const total = await countTransactionsForUser(db, req.user!.id);
    res.json({ transactions, total });
  } catch (error: unknown) {
    log.credits.error({ err: error }, 'Error fetching transactions');
    res.status(500).json({ error: getSafeErrorMessage(error, 'Failed to fetch transactions') });
  }
});

router.post('/portal', authenticateToken, async (req: Request, res: Response) => {
  try {
    const { returnUrl } = req.body;
    const userId = req.user!.id;

    const userCredits = await getOrCreateUserCredits(userId);
    const customerId = await getOrCreateStripeCustomer(userId, userCredits);

    const session = await getStripe().billingPortal.sessions.create({
      customer: customerId,
      return_url: returnUrl,
    });

    res.json({ url: session.url });
  } catch (error: unknown) {
    if (respondBillingUnavailable(error, res)) return;
    log.credits.error({ err: error }, 'Error creating portal session');
    res
      .status(500)
      .json({ error: getSafeErrorMessage(error, 'Failed to create billing portal session') });
  }
});

// Entitlements: returns allowed models + feature flags for the current user
router.get('/entitlements', authenticateToken, async (req: Request, res: Response) => {
  try {
    const entitlements = await readAccountBillingEntitlements(req.user!.id, req.accessToken);
    res.set('Cache-Control', 'no-store');
    res.json(entitlements);
  } catch (error: unknown) {
    if (error instanceof ProductCreditAuthorityUnavailableError) {
      res.status(503).json({ error: { code: error.code, message: error.message } });
      return;
    }
    log.credits.error({ err: error }, 'Error fetching entitlements');
    res.status(500).json({ error: getSafeErrorMessage(error, 'Failed to fetch entitlements') });
  }
});

router.post('/webhook', async (req: Request, res: Response) => {
  const sig = req.headers['stripe-signature'] as string;
  if (!sig) return res.status(400).send('Missing stripe-signature');

  const webhookSecret = getWebhookSecret();
  if (!webhookSecret) return res.status(500).send('Webhook secret not configured');

  let event: Stripe.Event;
  try {
    event = getStripe().webhooks.constructEvent(
      req.body,
      sig,
      webhookSecret,
      STRIPE_WEBHOOK_TOLERANCE_SECONDS,
    );
  } catch (err: unknown) {
    log.credits.error({ err }, 'Webhook verification failed');
    return res
      .status(400)
      .send(`Webhook Error: ${getSafeErrorMessage(err, 'Invalid webhook payload')}`);
  }

  try {
    switch (event.type) {
      case 'checkout.session.completed':
        await handleCheckoutCompleted(event.data.object as Stripe.Checkout.Session);
        break;
      case 'customer.subscription.created':
      case 'customer.subscription.updated':
        await handleSubscriptionUpdate(event.data.object as Stripe.Subscription);
        break;
      case 'customer.subscription.deleted':
        await handleSubscriptionDeleted(event.data.object as Stripe.Subscription);
        break;
      case 'invoice.payment_succeeded':
        await handleInvoicePaymentSucceeded(event.data.object as Stripe.Invoice);
        break;
      case 'invoice.payment_failed':
        await handleInvoicePaymentFailed(event.data.object as Stripe.Invoice);
        break;
    }
    res.json({ received: true });
  } catch (error: unknown) {
    log.credits.error({ err: error }, 'Error handling webhook');
    res.status(500).json({ error: getSafeErrorMessage(error, 'Failed to process webhook') });
  }
});

async function handleCheckoutCompleted(session: Stripe.Checkout.Session) {
  // Handle subscription checkouts as fallback (in case customer.subscription.created is delayed)
  if (session.mode === 'subscription' && session.subscription) {
    log.credits.info(
      { subscriptionId: session.subscription },
      'checkout.session.completed, fetching and syncing',
    );
    const stripeSubscription = await getStripe().subscriptions.retrieve(
      session.subscription as string,
    );
    await handleSubscriptionUpdate(stripeSubscription);
  }
}

async function handleSubscriptionUpdate(stripeSubscription: Stripe.Subscription) {
  const customerId = stripeSubscription.customer as string;
  const metadata = stripeSubscription.metadata;

  // Find UserCredits by Stripe customer ID, fall back to userId from metadata
  let userCredits = await findUserCreditsByStripeCustomerId(getDb(), customerId);
  if (!userCredits) {
    if (metadata?.userId) {
      log.credits.warn(
        { customerId, userId: metadata.userId },
        'No UserCredits for stripeCustomerId, falling back to userId',
      );
      userCredits = await getOrCreateUserCredits(metadata.userId);
      if (!userCredits.stripeCustomerId) {
        userCredits =
          (await setStripeCustomerId(getDb(), userCredits.id, customerId)) ?? userCredits;
      }
    } else {
      throw new Error(
        `No UserCredits found for stripeCustomerId ${customerId} and no userId in metadata`,
      );
    }
  }

  // Match plan by metadata (set via subscription_data.metadata in checkout)
  const planId = metadata?.planId;
  const resolvedPlans = await getPlans({ planId });
  const plan = resolvedPlans[0];
  if (!plan) {
    throw new Error(`Plan not found for subscription ${stripeSubscription.id}, planId: ${planId}`);
  }

  const isAnnual = metadata?.billingPeriod === 'annual';
  const price = isAnnual ? plan.annualPrice : plan.monthlyPrice;

  // Stripe API 2025+: period fields are on subscription items
  const item = stripeSubscription.items.data[0];
  const periodStart = item?.current_period_start;
  const periodEnd = item?.current_period_end;

  await upsertSubscriptionByStripeId(getDb(), {
    oxyUserId: userCredits.id,
    stripeCustomerId: customerId,
    stripeSubscriptionId: stripeSubscription.id,
    stripePriceId: stripeSubscription.items.data[0].price.id,
    status: stripeSubscription.status,
    currentPeriodStart: periodStart ? new Date(periodStart * 1000) : new Date(),
    currentPeriodEnd: periodEnd
      ? new Date(periodEnd * 1000)
      : new Date(Date.now() + 30 * 24 * 60 * 60 * 1000),
    cancelAtPeriodEnd: stripeSubscription.cancel_at_period_end,
    planId: plan.planId,
    billingPeriod: isAnnual ? 'annual' : 'monthly',
    planSnapshotPlanId: plan.planId,
    planSnapshotName: plan.name,
    planSnapshotProduct: plan.product,
    planSnapshotCreditsPerMonth: plan.creditsPerMonth,
    planSnapshotPrice: price,
    planSnapshotCurrency: plan.currency,
    planSnapshotBillingPeriod: isAnnual ? 'annual' : 'monthly',
  });

  // Add subscription credits with dedup protection (no time window — dedup key prevents duplicates)
  if (stripeSubscription.status === 'active') {
    const dedupKey = `${stripeSubscription.id}_${periodStart || Date.now()}`;
    try {
      /**
       * The double-credit guard, and the single most dangerous line in this
       * port. The transaction is written FIRST as a lock — `dedup_key` is a
       * STORED GENERATED column over `metadata ->> 'dedup'` with a unique index,
       * so there is no way to write the metadata without the constraint seeing
       * it — and only then are the credits added.
       *
       * `isDuplicateTransaction` tests the CONSTRAINT NAME. A mechanically
       * ported `err.code === 11000` (or `=== '23505'`) matches nothing, because
       * a drizzle error's SQLSTATE lives on `cause`; the branch would collapse
       * silently and every webhook redelivery would credit the customer again.
       */
      await insertTransaction(getDb(), {
        oxyUserId: userCredits.id,
        stripeCustomerId: customerId,
        type: 'subscription_payment',
        amount: price,
        currency: plan.currency,
        credits: plan.creditsPerMonth,
        status: 'completed',
        description: `${plan.name} subscription credits (${isAnnual ? 'annual' : 'monthly'})`,
        metadata: { dedup: dedupKey },
      });
      await addCredits(getDb(), userCredits.id, plan.creditsPerMonth, 'paid');
      void publishCreditsChanged(userCredits.id);
      log.credits.info(
        { credits: plan.creditsPerMonth, subscriptionId: stripeSubscription.id, periodStart },
        'Added subscription credits',
      );
    } catch (err: unknown) {
      if (isDuplicateTransaction(err)) {
        log.credits.warn({ dedupKey }, 'Duplicate subscription credit event, skipping');
        return;
      }
      throw err;
    }
  }

  invalidateEntitlementsCache(userCredits.id);
}

async function handleSubscriptionDeleted(stripeSubscription: Stripe.Subscription) {
  const sub = await updateSubscriptionByStripeId(getDb(), stripeSubscription.id, {
    status: 'canceled',
  });
  if (sub?.oxyUserId) invalidateEntitlementsCache(sub.oxyUserId);
}

function getSubscriptionIdFromInvoice(invoice: Stripe.Invoice): string | null {
  const subDetails = invoice.parent?.subscription_details;
  if (!subDetails?.subscription) return null;
  return typeof subDetails.subscription === 'string'
    ? subDetails.subscription
    : subDetails.subscription.id;
}

async function handleInvoicePaymentSucceeded(invoice: Stripe.Invoice) {
  const subscriptionId = getSubscriptionIdFromInvoice(invoice);
  if (!subscriptionId) return;

  log.credits.info({ subscriptionId }, 'Invoice payment succeeded');
  const stripeSubscription = await getStripe().subscriptions.retrieve(subscriptionId);
  await handleSubscriptionUpdate(stripeSubscription);
}

async function handleInvoicePaymentFailed(invoice: Stripe.Invoice) {
  const subscriptionId = getSubscriptionIdFromInvoice(invoice);
  if (!subscriptionId) return;

  log.credits.error({ subscriptionId, invoiceId: invoice.id }, 'Invoice payment failed');
  await updateSubscriptionByStripeId(getDb(), subscriptionId, { status: 'past_due' });
}

export default router;
