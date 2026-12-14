import { Button } from '@oxy.so/bloom/button';
import { Checkbox } from '@oxy.so/bloom/checkbox';
import { Dialog } from '@oxy.so/bloom/dialog';
import {
  Select,
  SelectContent,
  SelectIcon,
  SelectItem,
  SelectItemText,
  SelectTrigger,
  SelectValue,
} from '@oxy.so/bloom/select';
import { Muted, Text } from '@oxy.so/bloom/typography';
import { randomUUID } from 'expo-crypto';
import * as Linking from 'expo-linking';
import { useMemo, useState } from 'react';
import { StyleSheet, View } from 'react-native';
import { errorMessage } from '@/shared/api/error-utils';
import { useI18nStore } from '@/shared/i18n/i18n-store';
import { useTranslation } from '@/shared/i18n/use-translation';
import { countryOptions } from '../model/countries';
import {
  type CreditPack,
  formatMoney,
  OXY_HEALTH_PRIVACY_URL,
  OXY_PRIVACY_URL,
  OXY_TERMS_URL,
} from '../model/credit-packs';
import { useBuyCredits } from '../runtime/use-credit-packs';

/** The server's refusal codes this screen words; anything else is a failed checkout. */
const REFUSAL_KEYS = new Map([
  ['purchases_unavailable', 'creditPacks.unavailable'],
  ['country_unavailable', 'creditPacks.countryUnavailable'],
  ['consent_required', 'creditPacks.consentRequired'],
  ['billing_email_required', 'creditPacks.emailRequired'],
  ['checkout_review_changed', 'creditPacks.reviewChanged'],
]);

/**
 * The review before paying: the price with VAT, the billing country, the
 * consent (unchecked until the person checks it), who sells and the terms.
 * Mounted per pack, so every field starts empty.
 */
export function CreditPurchaseDialog({ pack, onClose }: { pack: CreditPack; onClose: () => void }) {
  const { t } = useTranslation();
  const locale = useI18nStore((s) => s.locale);
  const [country, setCountry] = useState('');
  const [consented, setConsented] = useState(false);
  const buy = useBuyCredits();
  // One request id per country: pressing Pay again resumes the same order.
  const requestId = useMemo(() => `${randomUUID()}-${country}`, [country]);
  const countries = useMemo(() => countryOptions(locale), [locale]);
  const price = formatMoney(pack.amountMinorUnits, 'EUR', locale);
  const refusal = buy.isError
    ? t(REFUSAL_KEYS.get(errorMessage(buy.error, '')) ?? 'billing.failedCheckout')
    : undefined;
  const link = (label: string, url: string) => (
    <Text accessibilityRole="link" style={styles.link} onPress={() => void Linking.openURL(url)}>
      {label}
    </Text>
  );

  return (
    <Dialog
      open
      onClose={onClose}
      placement={{ base: 'bottom', md: 'center' }}
      title={t('creditPacks.reviewTitle', { count: pack.credits.toLocaleString(locale) })}
    >
      <View style={styles.body}>
        <Text variant="title-3-semibold">{t('creditPacks.priceWithVat', { price })}</Text>
        <Muted>{t('creditPacks.terms')}</Muted>
        <Select value={country} onValueChange={setCountry} disabled={buy.isPending}>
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
        <Checkbox
          label={t('creditPacks.consent')}
          checked={consented}
          disabled={buy.isPending}
          onCheckedChange={setConsented}
        />
        <Muted>{t('creditPacks.seller')}</Muted>
        <Muted>
          {t('creditPacks.acceptBeforeTerms')}
          {link(t('creditPacks.termsLink'), OXY_TERMS_URL)}
          {t('creditPacks.acceptBeforePrivacy')}
          {link(t('creditPacks.privacyLink'), OXY_PRIVACY_URL)}
          {t('creditPacks.acceptAfter')}
        </Muted>
        <Muted>{link(t('creditPacks.healthPrivacyLink'), OXY_HEALTH_PRIVACY_URL)}</Muted>
        {refusal ? <Text accessibilityRole="alert">{refusal}</Text> : null}
        <Button
          testID="credit-purchase-pay"
          disabled={!consented || !country || buy.isPending}
          loading={buy.isPending}
          onPress={() => buy.mutate({ requestId, pack, country, consented })}
        >
          {t('creditPacks.pay', { price })}
        </Button>
      </View>
    </Dialog>
  );
}

const styles = StyleSheet.create({
  body: { gap: 12 },
  link: { textDecorationLine: 'underline' },
});
