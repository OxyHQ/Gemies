import { useDisplayPrice } from '@oxy.so/services/ui/client';
import {
  useCancelSubscription,
  useCreatePortalSession,
  useSubscription,
  useSubscriptionPolling,
  useTransactions,
} from '@/features/billing/runtime/use-billing';
import { useCredits } from '@/features/billing/runtime/use-credits';
import { formatMoney } from '@/features/billing/model/credit-packs';
import { creditsSoldHere } from '@/features/billing/runtime/use-credit-packs';
import { useCreditPackSections } from '@/features/billing/ui/use-credit-pack-sections';
import { useI18nStore } from '@/shared/i18n/i18n-store';
import { useTranslation } from '@/shared/i18n/use-translation';
import { Button } from '@oxy.so/bloom/button';
import { RiExternalLinkLine } from '@oxy.so/bloom/icons/RiExternalLinkLine';
import { SettingsGeneralPage, SettingsProfilePage } from '@oxy.so/bloom/settings-modal/pages';
import { SettingsValueField } from '@oxy.so/bloom/settings-modal/rows';
import type { SettingsPageSection } from '@oxy.so/bloom/settings-modal';
import * as Skeleton from '@oxy.so/bloom/skeleton';
import { toast } from '@oxy.so/bloom/toast';
import * as Linking from 'expo-linking';
import { useRouter } from 'expo-router';
import { useEffect, useRef } from 'react';
import { View, StyleSheet } from 'react-native';
import { errorMessage as getErrorMessage } from '@/shared/api/error-utils';

interface BillingSectionProps {
  success?: boolean;
}

export function BillingSection({ success }: BillingSectionProps) {
  const display = useDisplayPrice();
  const router = useRouter();
  const { data: creditsInfo, isLoading, refetch } = useCredits();
  const { data: subscription, refetch: refetchSubscription } = useSubscription();
  const { data: transactionsData, refetch: refetchTransactions } = useTransactions(10, 0);
  const creditPacks = useCreditPackSections();
  const locale = useI18nStore((s) => s.locale);
  const cancelSubscriptionMutation = useCancelSubscription();
  const createPortalMutation = useCreatePortalSession();
  const { t } = useTranslation();

  const toastShown = useRef(false);

  const { data: polledSubscription } = useSubscriptionPolling(undefined, {
    enabled: !!success,
  });

  // Show success toast once subscription is confirmed via polling
  useEffect(() => {
    if (!success || toastShown.current) return;

    if (
      polledSubscription &&
      (polledSubscription.status === 'active' || polledSubscription.status === 'trialing')
    ) {
      toastShown.current = true;
      refetch();
      refetchSubscription();
      refetchTransactions();
      // Existing access may predate this return; it proves no new payment.
      toast.info(t('billing.paymentPending'));
    }
  }, [success, polledSubscription, refetch, refetchTransactions, refetchSubscription, t]);

  // Timeout fallback
  useEffect(() => {
    if (!success || toastShown.current) return;

    const timeout = setTimeout(() => {
      if (!toastShown.current) {
        toastShown.current = true;
        refetch();
        refetchSubscription();
        refetchTransactions();
        // A redirect or timeout is not payment evidence. Keep the page pending.
        toast.info(t('billing.paymentPending'));
      }
    }, 32000);
    return () => clearTimeout(timeout);
  }, [success, t, refetchSubscription, refetchTransactions, refetch]);

  const handleCancelSubscription = async () => {
    try {
      await cancelSubscriptionMutation.mutateAsync();
      toast.success(t('billing.cancelSubscriptionSuccess'));
    } catch (error: unknown) {
      toast.error(getErrorMessage(error) || t('billing.failedCancelSubscription'));
    }
  };

  const handleManagePayment = async () => {
    try {
      const url = await createPortalMutation.mutateAsync(Linking.createURL('/settings/usage'));
      if (url) {
        await Linking.openURL(url);
      }
    } catch (error: unknown) {
      toast.error(getErrorMessage(error) || t('billing.failedPortal'));
    }
  };

  const isSubscribed = subscription && subscription.status === 'active';
  const freeCredits = creditsInfo ? creditsInfo.freeCredits : 0;

  if (isLoading) {
    // The page's own geometry, shimmering: the plan card, then a card of rows.
    return (
      <View style={styles.container}>
        <Skeleton.Box width="100%" height={132} borderRadius={16} />
        <Skeleton.Box width="100%" height={156} borderRadius={16} />
      </View>
    );
  }

  if (!creditsInfo) {
    return (
      <SettingsProfilePage
        sections={[
          {
            key: 'error',
            rows: [{ key: 'error', label: t('billing.failedToLoad') }],
          },
        ]}
      />
    );
  }

  const renewal = isSubscribed
    ? subscription.cancelAtPeriodEnd
      ? t('billing.cancelsOn', {
          date: new Date(subscription.currentPeriodEnd).toLocaleDateString(),
        })
      : t('billing.renewsOn', {
          date: new Date(subscription.currentPeriodEnd).toLocaleDateString(),
        })
    : undefined;

  const bundle = creditsInfo.productAllowance;
  const activeBundle =
    bundle &&
    Date.parse(bundle.periodStart) <= Date.now() &&
    Date.parse(bundle.periodEnd) > Date.now();
  const plan = isSubscribed
    ? {
        badge: t('settings.account.currentPlan'),
        title: `${subscription.plan.name} ${display.formatUsd(subscription.plan.price)}${t('credits.perMonth')}`,
        description: `${t('billing.creditsPerMonth', {
          count: subscription.plan.creditsPerMonth.toLocaleString(),
        })} · ${renewal}`,
        /*
         * A complimentary plan is not billed and has no Stripe object behind
         * it, so both management actions are refused by the API with a 400.
         * They are not offered rather than offered-and-failing.
         */
        action: subscription.isComped ? undefined : (
          <Button
            size="sm"
            appearance="outline"
            tone="neutral"
            onPress={() => router.push('/(biglayout)/subscribe')}
          >
            {t('billing.changePlan')}
          </Button>
        ),
      }
    : activeBundle
      ? {
          badge: t('settings.account.currentPlan'),
          title: bundle.source === 'oxy_one' ? 'Oxy One' : `Gemies ${bundle.planId}`,
          description: `${bundle.included.toLocaleString()} ${t('credits.credits')} · ${t('billing.creditsEvery24h', { count: creditsInfo.dailyRefresh })}`,
        }
      : {
          badge: t('settings.account.currentPlan'),
          title: t('settings.account.billing.freePlan'),
          description:
            creditsInfo.dailyRefresh > 0
              ? t('billing.creditsEvery24h', { count: creditsInfo.dailyRefresh })
              : t('settings.account.billing.freePlanDescription'),
          action: (
            <Button
              size="sm"
              appearance="outline"
              tone="neutral"
              onPress={() => router.push('/(biglayout)/subscribe')}
            >
              {t('credits.upgrade')}
            </Button>
          ),
        };

  const sections: SettingsPageSection[] = [
    {
      key: 'credits',
      label: t('credits.credits'),
      rows: [
        {
          key: 'free',
          label: t('credits.freeCredits'),
          control: (
            <SettingsValueField>{`${freeCredits.toLocaleString()} / ${creditsInfo.freeLimit.toLocaleString()}`}</SettingsValueField>
          ),
        },
        ...(creditsInfo.paidCredits > 0
          ? [
              {
                key: 'paid',
                label: t('credits.paidCredits'),
                control: (
                  <SettingsValueField>
                    {creditsInfo.paidCredits.toLocaleString()}
                  </SettingsValueField>
                ),
              },
            ]
          : []),
        ...(creditsInfo.dailyRefresh > 0
          ? [
              {
                key: 'refresh',
                label: t('credits.dailyRefresh'),
                control: <SettingsValueField>{`+${creditsInfo.dailyRefresh}`}</SettingsValueField>,
              },
            ]
          : []),
      ],
    },
  ];

  if (bundle && activeBundle) {
    sections.unshift({
      key: 'oxy-one',
      label: bundle.source === 'oxy_one' ? 'Oxy One' : `Gemies ${bundle.planId}`,
      description: `${bundle.included.toLocaleString()} ${t('credits.credits')} · ${new Date(bundle.periodEnd).toLocaleDateString()}`,
      rows: [
        {
          key: 'allowance',
          label: t('credits.credits'),
          control: (
            <SettingsValueField>{`${bundle.remaining.toLocaleString()} / ${bundle.included.toLocaleString()}`}</SettingsValueField>
          ),
        },
        {
          key: 'manage',
          label: t('credits.manageBilling'),
          control: (
            <Button
              size="sm"
              appearance="outline"
              tone="neutral"
              onPress={() => Linking.openURL('https://accounts.oxy.so/payments')}
            >
              {t('settings.account.manage')}
            </Button>
          ),
        },
      ],
    });
  }

  if (isSubscribed && !subscription.isComped && !subscription.cancelAtPeriodEnd) {
    sections.push({
      key: 'subscription',
      label: t('settings.account.billing.subscription'),
      rows: [
        {
          key: 'cancel',
          label: t('billing.cancelSubscription'),
          description: renewal,
          control: (
            <Button
              size="sm"
              appearance="outline"
              tone="neutral"
              disabled={cancelSubscriptionMutation.isPending}
              loading={cancelSubscriptionMutation.isPending}
              onPress={handleCancelSubscription}
            >
              {cancelSubscriptionMutation.isPending
                ? t('billing.canceling')
                : t('billing.cancelSubscription')}
            </Button>
          ),
        },
      ],
    });
  }

  sections.push(...creditPacks.sections);

  if (creditsSoldHere()) {
    sections.push({
      key: 'payment',
      label: t('billing.paymentMethods'),
      rows: [
        {
          key: 'portal',
          label: t('billing.managePaymentMethods'),
          control: (
            <Button
              size="sm"
              leadingIcon={RiExternalLinkLine}
              appearance="outline"
              tone="neutral"
              disabled={createPortalMutation.isPending}
              loading={createPortalMutation.isPending}
              onPress={handleManagePayment}
            >
              {t('settings.account.manage')}
            </Button>
          ),
        },
      ],
    });
  }

  if (transactionsData && transactionsData.transactions.length > 0) {
    sections.push({
      key: 'transactions',
      label: t('billing.recentTransactions'),
      rows: transactionsData.transactions.map((transaction) => ({
        key: transaction._id,
        label: transaction.description || transaction.type,
        description: `${new Date(transaction.createdAt).toLocaleDateString(locale)} · ${formatMoney(transaction.amount, transaction.currency, locale)}`,
        control: (
          <SettingsValueField>{`+${transaction.credits.toLocaleString()}`}</SettingsValueField>
        ),
      })),
    });
  }

  return (
    <>
      <SettingsGeneralPage plan={plan} sections={sections} />
      {creditPacks.dialog}
    </>
  );
}

const styles = StyleSheet.create({
  container: { flexGrow: 1, flexShrink: 1, flexBasis: '0%', gap: 24 },
});
