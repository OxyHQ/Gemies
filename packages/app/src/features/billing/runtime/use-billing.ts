import { useBillingActionScope } from './use-billing-action-scope';
import type { PersonalPlanCatalogue, ProductPlanCatalogue } from '@oxy.so/contracts';
import { oxyAccountIdCheck, parseContract } from '@oxy.so/contracts/client';
import { useQuery, useMutation, useQueryClient } from '@tanstack/react-query';
import { useOxy, useDisplayCurrency } from '@oxy.so/services/ui/client';
import { authenticatedApiCall } from '@oxy.so/core';
import {
  getProductCheckoutKey,
  clearProductCheckoutKey,
  productCheckoutStorageKey,
} from './product-checkout';
import apiClient from '@/shared/api/client';
import { queryKeys } from '@/shared/api/query-keys';
import { useAuthQuery } from '@/shared/api/create-query';

interface PlanFeatureItem {
  label: string;
  description?: string;
}

interface PlanFeatureGroup {
  category: string;
  items: PlanFeatureItem[];
}

export interface SubscriptionPlan {
  id: string;
  name: string;
  product: 'alia' | 'codea';
  creditsPerMonth: number;
  monthlyPrice: number;
  annualPrice: number;
  currency: string;
  features?: PlanFeatureGroup[];
  subtitle?: string;
  creditsLabel?: string;
  isFeatured?: boolean;
  isFree?: boolean;
  sortOrder?: number;
}

/**
 * What `GET /billing/subscription` serves — the API's `serializeSubscription`,
 * field for field.
 *
 * It used to claim the Stripe and owner ids too, which the API had already
 * stopped sending and nothing here ever read.
 */
export interface Subscription {
  status: 'active' | 'canceled' | 'past_due' | 'unpaid' | 'trialing';
  currentPeriodStart: string;
  currentPeriodEnd: string;
  cancelAtPeriodEnd: boolean;
  /** A complimentary plan: not billed, and neither changeable nor cancellable. */
  isComped: boolean;
  plan: {
    planId: string | null;
    name: string;
    product: 'alia' | 'codea';
    creditsPerMonth: number;
    price: number;
    currency: string;
    billingPeriod: 'monthly' | 'annual';
  };
  createdAt: string;
}

export interface Transaction {
  _id: string;
  userId: string;
  stripeCustomerId?: string;
  stripePaymentIntentId?: string;
  type: 'credit_purchase' | 'subscription_payment' | 'refund';
  amount: number;
  currency: string;
  credits: number;
  status: 'pending' | 'completed' | 'failed' | 'refunded';
  description?: string;
  createdAt: string;
  updatedAt: string;
}

// ======================
// Subscription Plans
// ======================

async function fetchPlans(product?: 'alia' | 'codea'): Promise<SubscriptionPlan[]> {
  const params = product ? `?product=${product}` : '';
  const response = await apiClient.get(`/billing/plans${params}`);
  return response.data.plans;
}

export function useSubscriptionPlans(product?: 'alia' | 'codea') {
  const { isAuthenticated, canUsePrivateApi } = useOxy();

  return useQuery({
    queryKey: queryKeys.billing.plans(product),
    queryFn: () => fetchPlans(product),
    staleTime: 1000 * 60 * 5, // 5 minutes
    retry: 2,
    enabled: canUsePrivateApi,
  });
}

// ======================
// Current Subscription
// ======================

async function fetchSubscription(product?: 'alia' | 'codea'): Promise<Subscription | null> {
  const params = product ? `?product=${product}` : '';
  const response = await apiClient.get(`/billing/subscription${params}`);
  return response.data.subscription;
}

export function useSubscription(product?: 'alia' | 'codea') {
  const { isAuthenticated, user, activeSessionId, canUsePrivateApi } = useOxy();

  return useQuery({
    queryKey: [...queryKeys.billing.subscription(product), user?.id, activeSessionId],
    queryFn: () => fetchSubscription(product),
    // Asked again on every mount (never shown from last week: it is not persisted), and the last
    // answer of this session is drawn meanwhile instead of a skeleton.
    staleTime: 0,
    retry: 2,
    enabled: canUsePrivateApi && !!user?.id && !!activeSessionId,
  });
}

// ======================
// Subscription Polling (after checkout redirect)
// ======================

/**
 * Polls for subscription until it exists and is active, or timeout.
 * Used after checkout redirect to wait for webhook processing.
 */
export function useSubscriptionPolling(
  product?: 'alia' | 'codea',
  options?: { enabled?: boolean; intervalMs?: number; maxAttempts?: number },
) {
  const { enabled = false, intervalMs = 2000, maxAttempts = 15 } = options || {};
  const { user, activeSessionId, isAuthenticated, canUsePrivateApi } = useOxy();

  return useQuery({
    queryKey: [...queryKeys.billing.subscriptionPoll(product), user?.id, activeSessionId],
    queryFn: () => fetchSubscription(product),
    enabled: enabled && canUsePrivateApi && !!user?.id && !!activeSessionId,
    gcTime: 0,
    refetchInterval: (query) => {
      const data = query.state.data;
      if (data && (data.status === 'active' || data.status === 'trialing')) {
        return false;
      }
      if (query.state.dataUpdateCount >= maxAttempts) {
        return false;
      }
      return intervalMs;
    },
    staleTime: 0,
    retry: 1,
  });
}

// ======================
// Transactions
// ======================

export function useTransactions(limit: number = 20, offset: number = 0) {
  return useAuthQuery<{ transactions: Transaction[]; total: number }>(
    queryKeys.billing.transactions(limit, offset),
    '/billing/transactions',
    { limit, offset },
    { staleTime: 60_000, retry: 1 },
  );
}

// ======================
// Checkout
// ======================

interface ProductCheckoutConfig {
  productId: string | null;
  plans: Array<{
    planId: string;
    billingPeriod: 'monthly' | 'annual';
    offerId: string;
    offerVersion: number;
  }>;
}

/** The Gemies tiers, which Oxy One sells as the bundle tier of the same name. */
const BUNDLE_TIERS: ReadonlySet<string> = new Set(['go', 'pro', 'max', 'ultra']);

/**
 * The bundle offers Gemies can sell, as the checkout bindings the screen reads.
 *
 * Gemies credits are Oxy One's shared credits (`sharedOneCredits`), so Oxy has no per-product Gemies
 * offer and `/billing/product-checkout` declares none. A Gemies tier IS the Oxy One bundle tier
 * that carries its name, in the cadence the price says: read from the public catalogue, never
 * from an offer id's spelling, so a renamed offer keeps working and an unpublished one disappears.
 */
export function bundleCheckoutBindings(catalogue: PersonalPlanCatalogue) {
  return catalogue.plans.flatMap((offer) => {
    if (offer.purchasable === false || offer.price === undefined) return [];
    const tier = offer.benefits.find(
      ({ benefit }) =>
        benefit.kind === 'capability' &&
        benefit.productId === 'oxy_one' &&
        BUNDLE_TIERS.has(benefit.key),
    )?.benefit.key;
    if (tier === undefined) return [];
    return [
      {
        planId: tier,
        billingPeriod: offer.price.interval === 'year' ? ('annual' as const) : ('monthly' as const),
        offerId: offer.offerId,
        offerVersion: offer.offerVersion,
        price: offer.price,
      },
    ];
  });
}

export function useProductCheckoutOptions() {
  const { oxyServices, isAuthenticated, user, activeSessionId, canUsePrivateApi } = useOxy();
  return useQuery({
    queryKey: ['billing', 'product-checkout', user?.id, activeSessionId],
    enabled: canUsePrivateApi && !!user?.id,
    // Refetched on every mount; this session's last answer is drawn meanwhile (memory only).
    staleTime: 0,
    queryFn: async () => {
      const { data } = await apiClient.get<ProductCheckoutConfig>('/billing/product-checkout');
      if (!data.productId) {
        const bundles = await oxyServices.billing.personalPlans();
        if (!user?.id || !activeSessionId) throw new Error('Sign in to continue');
        const subscriptions = await authenticatedApiCall(oxyServices, activeSessionId, () =>
          oxyServices.billing.productSubscriptions(user.id),
        );
        const bindings = bundleCheckoutBindings(bundles);
        const held = subscriptions
          .filter((source) =>
            ['active', 'past_due', 'unpaid', 'incomplete'].includes(source.status),
          )
          .flatMap((source) =>
            source.offers.flatMap((offer) => {
              const binding = bindings.find(
                (item) =>
                  offer.origin === 'bundle' &&
                  offer.offerId === item.offerId &&
                  offer.offerVersion === item.offerVersion,
              );
              return binding ? [{ planId: binding.planId, sourceId: source.sourceId }] : [];
            }),
          );
        return {
          available: bundles.purchase === 'available',
          plans: bindings,
          productId: null,
          currentPlan: held[0] ?? null,
        };
      }
      const catalogue = await oxyServices.billing.productPlans(data.productId);
      if (!user?.id || !activeSessionId) throw new Error('Sign in to continue');
      const subscriptions = await authenticatedApiCall(oxyServices, activeSessionId, () =>
        oxyServices.billing.productSubscriptions(user.id),
      );
      const held = subscriptions
        .filter((source) => ['active', 'past_due', 'unpaid', 'incomplete'].includes(source.status))
        .flatMap((source) =>
          source.offers.flatMap((offer) => {
            const binding = data.plans.find(
              (plan) =>
                offer.origin === 'individual' &&
                offer.offerId === plan.offerId &&
                offer.offerVersion === plan.offerVersion,
            );
            return binding ? [{ planId: binding.planId, sourceId: source.sourceId }] : [];
          }),
        );
      return {
        productId: data.productId,
        currentPlan: held[0] ?? null,
        available: catalogue.purchase === 'available',
        plans: data.plans.flatMap((binding) => {
          const offer = catalogue.plans.find(
            (offer) =>
              offer.offerId === binding.offerId &&
              offer.offerVersion === binding.offerVersion &&
              offer.price.interval === (binding.billingPeriod === 'annual' ? 'year' : 'month'),
          );
          return offer ? [{ ...binding, price: offer.price }] : [];
        }),
      };
    },
  });
}

export function useCreateSubscriptionCheckout() {
  const captureScope = useBillingActionScope();
  const { oxyServices, user, activeSessionId, canUsePrivateApi } = useOxy();
  const { currency } = useDisplayCurrency();
  return useMutation({
    mutationFn: async ({
      planId,
      billingPeriod,
      country,
    }: {
      planId: string;
      billingPeriod: 'monthly' | 'annual';
      country?: string;
    }) => {
      const isCurrent = captureScope();
      const assertCurrent = () => {
        if (!isCurrent()) throw new Error('Account changed');
      };
      assertCurrent();
      if (!user?.id || !activeSessionId) throw new Error('Sign in to continue');
      const { data } = await apiClient.get<ProductCheckoutConfig>('/billing/product-checkout');
      assertCurrent();
      // No per-product offer declared: the tier is sold as the Oxy One bundle of the same name.
      const bundle = data.productId
        ? undefined
        : bundleCheckoutBindings(await oxyServices.billing.personalPlans()).find(
            (item) => item.planId === planId && item.billingPeriod === billingPeriod,
          );
      assertCurrent();
      const binding =
        bundle ??
        data.plans.find((item) => item.planId === planId && item.billingPeriod === billingPeriod);
      if (!binding) throw new Error('This subscription is unavailable');
      const productId = data.productId ?? 'oxy_one';
      const key = productCheckoutStorageKey(
        user.id,
        productId,
        binding.offerId,
        binding.offerVersion,
      );
      const idempotencyKey = await getProductCheckoutKey(key);
      assertCurrent();
      const request = {
        expectedSubjectAccountId: parseContract(oxyAccountIdCheck, user.id),
        offerId: binding.offerId,
        offerVersion: binding.offerVersion,
        idempotencyKey,
        ...(country ? { country } : {}),
      };
      const result = await authenticatedApiCall(oxyServices, activeSessionId, () => {
        assertCurrent();
        return bundle
          ? oxyServices.billing.startPersonalPlanCheckout(request)
          : oxyServices.billing.startProductPlanCheckout({ ...request, productId });
      });
      assertCurrent();
      if (result.state === 'closed' || result.state === 'fulfilled')
        await clearProductCheckoutKey(key);
      assertCurrent();
      if (result.state === 'unconfigured') throw new Error('This subscription is unavailable');
      if (result.state === 'closed')
        throw new Error(
          'Checkout is closed. If funds were sent, check its status in Peable before paying again.',
        );
      if (result.state === 'fulfilled') return { state: result.state };
      if (!result.checkoutUrl)
        throw new Error('Checkout is pending. Retry to continue the same payment.');
      const url = new URL(result.checkoutUrl);
      url.searchParams.set('displayCurrency', currency);
      return { state: result.state, url: url.toString() };
    },
  });
}

export function useChangePlan() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: async ({
      planId,
      billingPeriod,
    }: {
      planId: string;
      billingPeriod: 'monthly' | 'annual';
    }) => {
      const response = await apiClient.post('/billing/subscription/change-plan', {
        planId,
        billingPeriod,
      });
      return response.data as { subscription: Subscription; direction: 'upgrade' | 'downgrade' };
    },
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: queryKeys.billing.entitlements });
      void queryClient.invalidateQueries({ queryKey: queryKeys.billing.subscription() });
    },
  });
}

export function useCancelSubscription() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: async () => {
      const response = await apiClient.post('/billing/subscription/cancel');
      return response.data;
    },
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: queryKeys.billing.entitlements });
      void queryClient.invalidateQueries({ queryKey: queryKeys.billing.subscription() });
    },
  });
}

export function useCreatePortalSession() {
  return useMutation({
    mutationFn: async (returnUrl: string) => {
      const response = await apiClient.post('/billing/portal', { returnUrl });
      return response.data.url;
    },
  });
}

// ======================
// Entitlements
// ======================

export interface Entitlements {
  subjectAccountId?: string;
  effectivePlanId?: string | null;
  features: Record<string, boolean | number>;
  planId: string | null;
}

const FREE_ENTITLEMENTS: Entitlements = {
  features: {},
  planId: 'free',
};

export function useEntitlements() {
  const { user, activeSessionId, isAuthenticated, canUsePrivateApi } = useOxy();
  return useAuthQuery<Entitlements>(
    [...queryKeys.billing.entitlements, user?.id, activeSessionId],
    '/billing/entitlements',
    undefined,
    {
      enabled: canUsePrivateApi && !!user?.id && !!activeSessionId,
      // Refetched on every mount; this session's last answer gates the composer meanwhile, so a
      // paid plan is not shown as free for a moment on every chat (memory only, never persisted).
      staleTime: 0,
      placeholderData: FREE_ENTITLEMENTS,
      queryFn: async () => {
        const { data } = await apiClient.get('/billing/entitlements');
        if (data.subjectAccountId !== user?.id) throw new Error('Entitlement account changed');
        return data;
      },
    },
  );
}
