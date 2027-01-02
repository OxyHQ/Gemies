import { useBillingActionScope } from '@/features/billing/runtime/use-billing-action-scope';
import { useCredits } from '@/features/billing/runtime/use-credits';
import { Button } from '@oxy.so/bloom/button';
import {
  BillingToggle,
  InfoBanners,
  PageFooter,
  PlanGrid,
  SubscribeHeader,
  type BillingPeriod,
  type PricingTier,
} from '@/features/billing/ui/subscribe-shared';
import {
  Select,
  SelectContent,
  SelectIcon,
  SelectItem,
  SelectItemText,
  SelectTrigger,
  SelectValue,
} from '@oxy.so/bloom/select';
import { useCheckoutConfirmation } from '@/features/billing/runtime/use-checkout-confirmation';
import { creditsSoldHere } from '@/features/billing/runtime/use-credit-packs';
import { countryOptions } from '@/features/billing/model/countries';
import {
  useCancelSubscription,
  useChangePlan,
  useCreateSubscriptionCheckout,
  useProductCheckoutOptions,
  useSubscription,
  useSubscriptionPlans,
  type SubscriptionPlan,
} from '@/features/billing/runtime/use-billing';
import { useTranslation } from '@/shared/i18n/use-translation';
import { useI18nStore } from '@/shared/i18n/i18n-store';
import { EmptyState } from '@/shared/ui/empty-state';
import { CardsSkeleton } from '@/shared/ui/skeletons';
import { Text } from '@oxy.so/bloom/typography';
import { Screen, ScreenScrollView } from '@oxy.so/bloom/screen';
import { confirm } from '@oxy.so/bloom/surfaces';
import { toast } from '@oxy.so/bloom/toast';
import { useAuth, useOxy } from '@oxy.so/services/ui/client';
import * as Linking from 'expo-linking';
import { useLocalSearchParams, useRouter } from 'expo-router';
import { useEffect, useMemo, useState } from 'react';
import { useWindowDimensions, View, StyleSheet } from 'react-native';
import { errorMessage as getErrorMessage, errorCode } from '@/shared/api/error-utils';
import { checkoutFailureKey } from '@/features/billing/model/checkout-failure';
function buildTiers(apiPlans: SubscriptionPlan[], t: (key: string) => string): PricingTier[] {
  return apiPlans.map((plan, index) => ({
    id: plan.id,
    name: plan.name,
    subtitle: plan.subtitle ? t(plan.subtitle) : '',
    monthlyPrice: plan.monthlyPrice,
    annualPrice: plan.annualPrice,
    features: (plan.features || []).map((g) => ({
      category: g.category,
      items: g.items.map((item) => ({ label: item.label, description: item.description })),
    })),
    isFeatured: plan.isFeatured || false,
    isFree: plan.isFree || false,
    creditsLabel: plan.creditsLabel || `${plan.creditsPerMonth.toLocaleString()} credits / mo`,
    sortOrder: plan.sortOrder ?? index,
  }));
}

// ─── Main Screen ─────────────────────────────────────────────────────

export default function SubscribeScreen() {
  const { user, activeSessionId, isAuthenticated } = useOxy();
  return <SubscribeContent key={`${user?.id}:${activeSessionId}:${isAuthenticated}`} />;
}
function SubscribeContent() {
  const captureScope = useBillingActionScope();
  const _router = useRouter();
  const { success } = useLocalSearchParams();
  const { isAuthenticated, signIn } = useAuth();
  const { width } = useWindowDimensions();
  const isWideLayout = width >= 900;
  const { t } = useTranslation();

  const checkoutOptions = useProductCheckoutOptions();
  const { data: credits } = useCredits();
  const nativePlan =
    checkoutOptions.data?.currentPlan ??
    (credits?.productAllowance?.source === 'oxy_product' &&
    Date.parse(credits.productAllowance.periodEnd) > Date.now()
      ? credits.productAllowance
      : null);
  const [billingPeriod, setBillingPeriod] = useState<BillingPeriod>('monthly');
  const [country, setCountry] = useState('');
  const [loadingPlanId, setLoadingPlanId] = useState<string>();
  const [paymentReview, setPaymentReview] = useState(false);
  const [checkoutError, setCheckoutError] = useState<string | null>(null);
  const [isMounted, setIsMounted] = useState(false);

  const locale = useI18nStore((s) => s.locale);
  const countries = useMemo(() => countryOptions(locale), [locale]);

  const {
    data: apiPlans = [],
    isLoading: plansLoading,
    isError: plansError,
  } = useSubscriptionPlans('alia');
  const { data: subscription, refetch: refetchSubscription } = useSubscription('alia');
  const checkoutMutation = useCreateSubscriptionCheckout();
  const changePlanMutation = useChangePlan();
  const cancelMutation = useCancelSubscription();

  const tiers = useMemo(
    () =>
      buildTiers(
        apiPlans.map((plan) => {
          const declared = checkoutOptions.data?.plans.find(
            (item) => item.planId === plan.id && item.billingPeriod === 'monthly',
          );
          const annual = checkoutOptions.data?.plans.find(
            (item) => item.planId === plan.id && item.billingPeriod === 'annual',
          );
          return {
            ...plan,
            ...(declared
              ? { monthlyPrice: declared.price.amountMinorUnits, currency: declared.price.currency }
              : {}),
            ...(annual
              ? { annualPrice: annual.price.amountMinorUnits, currency: annual.price.currency }
              : {}),
          };
        }),
        t,
      ),
    [apiPlans, t, checkoutOptions.data],
  );

  const isPaymentSuccess = isMounted && success === 'true';

  useEffect(() => {
    setIsMounted(true);
  }, []);

  // The return URL requests a refresh; it is not proof of payment.
  useCheckoutConfirmation({
    enabled: isPaymentSuccess,
    refetchSubscription,
  });

  const executePlanChange = async (planId: string) => {
    const isCurrent = captureScope();
    if (!isCurrent()) return;
    setLoadingPlanId(planId);
    try {
      const result = await changePlanMutation.mutateAsync({ planId, billingPeriod });
      if (!isCurrent()) return;
      await refetchSubscription();
      if (!isCurrent()) return;
      toast.success(
        t(
          result.direction === 'upgrade'
            ? 'subscribe.upgradeSuccess'
            : 'subscribe.downgradeSuccess',
        ),
      );
    } catch (error: unknown) {
      if (isCurrent()) toast.error(getErrorMessage(error) || t('subscribe.failedPlanChange'));
    } finally {
      if (isCurrent()) setLoadingPlanId(undefined);
    }
  };

  const handleSubscribe = async (planId: string) => {
    const isCurrent = captureScope();
    if (!isAuthenticated) {
      signIn().catch(() => {});
      return;
    }

    if (!isCurrent()) return;
    const targetTier = tiers.find((tier) => tier.id === planId);
    if (!targetTier || nativePlan) return;

    const hasActiveSub =
      subscription && (subscription.status === 'active' || subscription.status === 'trialing');

    // Downgrade to Free = cancel subscription
    if (targetTier.isFree && hasActiveSub) {
      const ok = await confirm({
        title: t('subscribe.downgradeToFreeTitle'),
        description: t('subscribe.downgradeToFreeDescription', {
          date: new Date(subscription.currentPeriodEnd).toLocaleDateString(),
        }),
        confirmLabel: t('subscribe.confirmDowngrade'),
        destructive: true,
      });
      if (ok && isCurrent()) {
        setLoadingPlanId(planId);
        try {
          await cancelMutation.mutateAsync();
          if (!isCurrent()) return;
          await refetchSubscription();
          if (!isCurrent()) return;
          toast.success(t('subscribe.downgradeSuccess'));
        } catch (error: unknown) {
          if (isCurrent()) toast.error(getErrorMessage(error) || t('subscribe.failedPlanChange'));
        } finally {
          if (isCurrent()) setLoadingPlanId(undefined);
        }
      }
      return;
    }

    // Has active subscription → change plan
    if (hasActiveSub) {
      const currentTier = tiers.find((tier) => tier.id === subscription.plan?.planId);
      const isDowngrade = currentTier && targetTier.sortOrder < currentTier.sortOrder;

      if (isDowngrade) {
        const ok = await confirm({
          title: t('subscribe.confirmDowngradeTitle'),
          description: t('subscribe.confirmDowngradeDescription', {
            from: currentTier?.name || subscription.plan?.name,
            to: targetTier.name,
          }),
          confirmLabel: t('subscribe.confirmDowngrade'),
        });
        if (ok && isCurrent()) await executePlanChange(planId);
      } else {
        await executePlanChange(planId);
      }
      return;
    }

    // No subscription → the declared product checkout owned by Oxy and Peable, on the web only
    if (!creditsSoldHere()) {
      toast.info(t('creditPacks.notInApp'));
      return;
    }
    setPaymentReview(false);
    setCheckoutError(null);
    setLoadingPlanId(planId);
    try {
      const { url } = await checkoutMutation.mutateAsync({
        planId,
        billingPeriod,
        country: country || undefined,
      });

      if (url && isCurrent()) {
        await Linking.openURL(url);
      }
    } catch (error: unknown) {
      if (isCurrent()) {
        const needsReview =
          error instanceof Error &&
          (error.message === 'PAYMENT_REVIEW_REQUIRED' ||
            ('code' in error && error.code === 'PAYMENT_REVIEW_REQUIRED'));
        setPaymentReview(needsReview);
        if (errorCode(error) === 'PURCHASES_UNAVAILABLE_IN_COUNTRY') {
          toast.error(t('subscribe.countryUnavailable'));
          return;
        }
        // Said twice on purpose: the toast passes, and the line under the toggle stays until the
        // next attempt, so a refused checkout is never a button that silently does nothing.
        const key = checkoutFailureKey(error);
        const failure = needsReview
          ? t('subscribe.paymentReview')
          : key === 'subscribe.failedCheckout'
            ? getErrorMessage(error) || t(key)
            : t(key);
        setCheckoutError(failure);
        toast.error(failure);
      }
    } finally {
      if (isCurrent()) setLoadingPlanId(undefined);
    }
  };

  return (
    <Screen scroll="content" header={<SubscribeHeader title={t('subscribe.title')} t={t} />}>
      <ScreenScrollView>
        <View style={styles.page}>
          <View style={styles.hero}>
            <BillingToggle value={billingPeriod} onChange={setBillingPeriod} t={t} />
            {creditsSoldHere() ? (
              <View style={styles.countryField}>
                <Text>{t('creditPacks.country')}</Text>
                <Select value={country} onValueChange={setCountry} disabled={!!loadingPlanId}>
                  <SelectTrigger label={t('creditPacks.country')}>
                    <SelectValue placeholder={t('creditPacks.country')} />
                    <SelectIcon />
                  </SelectTrigger>
                  <SelectContent
                    label={t('creditPacks.country')}
                    items={countries.map((item) => ({ ...item, id: item.value }))}
                    valueExtractor={(item) => item.id}
                    renderItem={(item) => (
                      <SelectItem value={item.id} label={item.label}>
                        <SelectItemText>{item.label}</SelectItemText>
                      </SelectItem>
                    )}
                  />
                </Select>
              </View>
            ) : null}
          </View>

          {tiers.length > 0 && (
            <View style={styles.oxyOneNotice}>
              <Text>{t('subscribe.oxyOneNotice')}</Text>
            </View>
          )}

          {checkoutError !== null && (
            <View style={styles.checkoutError} accessibilityRole="alert">
              <Text>{checkoutError}</Text>
            </View>
          )}

          {paymentReview && creditsSoldHere() && (
            <View style={styles.paymentReview}>
              <Text>{t('subscribe.paymentReview')}</Text>
              <Button onPress={() => Linking.openURL('https://peable.to')}>
                {t('subscribe.reviewPayment')}
              </Button>
            </View>
          )}
          {nativePlan && creditsSoldHere() && (
            <View style={styles.nativePlan}>
              <Button onPress={() => Linking.openURL('https://accounts.oxy.so/payments')}>
                {t('billing.manageOxySubscription')}
              </Button>
            </View>
          )}

          {plansLoading && tiers.length === 0 ? (
            <CardsSkeleton />
          ) : plansError ? (
            <EmptyState variant="compact" title={t('subscribe.loadError')} />
          ) : (
            <PlanGrid
              canCheckout={(planId) =>
                // Signed out, the press is what starts sign-in; availability is
                // only known for an account.
                !isAuthenticated ||
                Boolean(
                  // A declared Gemies offer needs the payer's country up front; an Oxy One
                  // bundle collects the address in Peable's own checkout, so none is required.
                  (country || checkoutOptions.data?.productId === null) &&
                    creditsSoldHere() &&
                    checkoutOptions.data?.available === true &&
                    checkoutOptions.data.plans.some(
                      (item) => item.planId === planId && item.billingPeriod === billingPeriod,
                    ),
                )
              }
              tiers={tiers}
              billingPeriod={billingPeriod}
              managedInOxy={!!nativePlan}
              currentPlanId={nativePlan?.planId ?? subscription?.plan?.planId}
              currentBillingPeriod={subscription?.plan?.billingPeriod}
              cancelAtPeriodEnd={subscription?.cancelAtPeriodEnd}
              isComped={subscription?.isComped}
              hasActiveSubscription={
                !!nativePlan || (!!subscription && subscription.status === 'active')
              }
              onSubscribe={handleSubscribe}
              loadingPlanId={loadingPlanId}
              isWideLayout={isWideLayout}
              t={t}
            />
          )}

          <InfoBanners t={t} />
          <PageFooter
            t={t}
            onManageBilling={
              nativePlan
                ? () => void Linking.openURL('https://accounts.oxy.so/payments')
                : undefined
            }
          />
        </View>
      </ScreenScrollView>
    </Screen>
  );
}

const styles = StyleSheet.create({
  page: { marginHorizontal: 'auto', width: '100%', maxWidth: 1200 },
  hero: { alignItems: 'center', paddingHorizontal: 24, paddingTop: 8, paddingBottom: 32 },
  paymentReview: { alignItems: 'center', gap: 8, paddingBottom: 24 },
  nativePlan: { alignItems: 'center', paddingBottom: 24 },
  checkoutError: { alignItems: 'center', paddingHorizontal: 24, paddingBottom: 16 },
  oxyOneNotice: { alignItems: 'center', paddingHorizontal: 24, paddingBottom: 24 },
  countryField: { alignItems: 'center', gap: 4, paddingTop: 16 },
});
