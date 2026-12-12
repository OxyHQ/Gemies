/** Credit packs as the app shows them: euro prices, tax included, and the legal links. */

/** The Oxy Terms of Service (section 25.4, Credits, covers Gemies credits) and privacy policy. */
export const OXY_TERMS_URL = 'https://oxy.so/transparency/legal/terms/';
export const OXY_PRIVACY_URL = 'https://oxy.so/transparency/legal/privacy/';

/**
 * Names the consent wording in `creditPacks.consent` (en and es). Change it with
 * that wording, together with the `termsVersion` Oxy's billing catalogue
 * publishes: an order whose version differs is refused.
 */
export const CREDIT_CONSENT_VERSION = 'gemies-credits-2026-12-03';

export interface CreditPack {
  id: string;
  version: number;
  credits: number;
  amountMinorUnits: number;
}

export interface CustomCreditAmount {
  version: number;
  minCredits: number;
  maxCredits: number;
  amountMinorUnitsPerThousandCredits: number;
}

export interface CreditPackCatalogue {
  purchasesAvailable: boolean;
  euPurchasesAvailable: boolean;
  currency: 'EUR';
  termsVersion: string | null;
  packs: CreditPack[];
  customAmount: CustomCreditAmount | null;
}

export interface CreditPackOrder {
  id: string;
  status: 'pending' | 'fulfilled' | 'closed';
  closedReason: 'unpaid' | 'country_unavailable' | 'country_manual_refund' | 'abandoned' | null;
  credits: number;
  amountMinorUnits: number;
  currency: string;
  createdAt: string;
}

/** `4,99 €` or `€4.99`, as the person's language writes it. */
export function formatMoney(minorUnits: number, currency: string, locale: string): string {
  return new Intl.NumberFormat(locale, {
    style: 'currency',
    currency: currency.toUpperCase(),
  }).format(minorUnits / 100);
}

/** The pack a chosen amount makes, priced as Oxy prices it; `null` outside the bounds. */
export function customCreditPack(
  custom: CustomCreditAmount | null,
  credits: number,
): CreditPack | null {
  if (!custom || !Number.isInteger(credits)) return null;
  if (credits < custom.minCredits || credits > custom.maxCredits) return null;
  return {
    id: 'custom',
    version: custom.version,
    credits,
    amountMinorUnits: Math.ceil((credits * custom.amountMinorUnitsPerThousandCredits) / 1000),
  };
}
