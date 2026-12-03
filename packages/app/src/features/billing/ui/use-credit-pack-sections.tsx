import { Button } from '@oxy.so/bloom/button';
import { SettingsTextField } from '@oxy.so/bloom/settings-modal/fields';
import { SettingsValueField } from '@oxy.so/bloom/settings-modal/rows';
import type { SettingsPageSection } from '@oxy.so/bloom/settings-modal';
import { type ReactNode, useState } from 'react';
import { useI18nStore } from '@/shared/i18n/i18n-store';
import { useTranslation } from '@/shared/i18n/use-translation';
import {
  type CreditPack,
  type CreditPackOrder,
  CREDIT_CONSENT_VERSION,
  customCreditPack,
  formatMoney,
} from '../model/credit-packs';
import { creditsSoldHere, useCreditPacks } from '../runtime/use-credit-packs';
import { CreditPurchaseDialog } from './credit-purchase-dialog';

const ORDER_STATUS_KEYS: Record<CreditPackOrder['status'], string> = {
  pending: 'creditPacks.orderPending',
  fulfilled: 'creditPacks.orderFulfilled',
  closed: 'creditPacks.orderClosed',
};

/**
 * Billing's "Buy credits" and recent purchases, plus the review dialog. In a
 * store build, and while sales are off, it says so and offers nothing to press.
 */
export function useCreditPackSections(): {
  sections: SettingsPageSection[];
  dialog: ReactNode;
} {
  const { t } = useTranslation();
  const locale = useI18nStore((s) => s.locale);
  const { data } = useCreditPacks();
  const [selected, setSelected] = useState<CreditPack | null>(null);
  const [customAmount, setCustomAmount] = useState('');
  if (!data) return { sections: [], dialog: null };
  const { catalogue, orders } = data;
  const sellsHere = creditsSoldHere();
  // A catalogue whose consent wording this build does not carry cannot be bought from it.
  const onSale =
    sellsHere && catalogue.purchasesAvailable && catalogue.termsVersion === CREDIT_CONSENT_VERSION;
  const money = (minorUnits: number) => formatMoney(minorUnits, catalogue.currency, locale);
  const notice = !sellsHere ? 'creditPacks.notInApp' : onSale ? null : 'creditPacks.unavailable';
  const buyButton = (pack: CreditPack | null, label: string, testID: string) => (
    <Button
      size="sm"
      appearance="outline"
      tone="neutral"
      testID={testID}
      disabled={!pack}
      onPress={() => pack && setSelected(pack)}
    >
      {label}
    </Button>
  );
  const custom = customCreditPack(catalogue.customAmount, Number(customAmount));

  const sections: SettingsPageSection[] = [
    {
      key: 'buy',
      label: t('creditPacks.buyTitle'),
      description: t(notice ?? 'creditPacks.buyDescription'),
      rows: onSale
        ? [
            ...catalogue.packs.map((pack) => ({
              key: pack.id,
              label: t('creditPacks.packName', { count: pack.credits.toLocaleString(locale) }),
              description: t('creditPacks.priceWithVat', { price: money(pack.amountMinorUnits) }),
              control: buyButton(pack, money(pack.amountMinorUnits), `credit-pack-${pack.id}`),
            })),
            ...(catalogue.customAmount
              ? [
                  {
                    key: 'custom',
                    label: t('creditPacks.customCredits'),
                    description: t('creditPacks.customRange', {
                      min: catalogue.customAmount.minCredits.toLocaleString(locale),
                      max: catalogue.customAmount.maxCredits.toLocaleString(locale),
                    }),
                    control: (
                      <SettingsTextField
                        label={t('creditPacks.customCredits')}
                        value={customAmount}
                        onCommit={(text) => setCustomAmount(text.replace(/[^0-9]/g, ''))}
                        keyboardType="numeric"
                        autoComplete="off"
                        showSavedToast={false}
                      />
                    ),
                  },
                  {
                    key: 'custom-buy',
                    label: custom
                      ? t('creditPacks.priceWithVat', { price: money(custom.amountMinorUnits) })
                      : t('creditPacks.customCredits'),
                    control: buyButton(custom, t('creditPacks.continue'), 'credit-pack-custom'),
                  },
                ]
              : []),
          ]
        : [],
    },
  ];

  if (orders.length > 0) {
    sections.push({
      key: 'credit-orders',
      label: t('creditPacks.recentOrders'),
      rows: orders.map((order) => ({
        key: order.id,
        label: t('creditPacks.packName', { count: order.credits.toLocaleString(locale) }),
        description: `${new Date(order.createdAt).toLocaleDateString(locale)} · ${formatMoney(order.amountMinorUnits, order.currency, locale)}`,
        control: (
          <SettingsValueField>
            {t(
              order.closedReason === 'country_unavailable'
                ? 'creditPacks.orderRefunded'
                : ORDER_STATUS_KEYS[order.status],
            )}
          </SettingsValueField>
        ),
      })),
    });
  }

  return {
    sections,
    dialog:
      onSale && selected ? (
        <CreditPurchaseDialog
          key={`${selected.id}:${selected.credits}`}
          pack={selected}
          onClose={() => setSelected(null)}
        />
      ) : null,
  };
}
