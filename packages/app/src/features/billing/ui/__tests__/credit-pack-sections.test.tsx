/**
 * Buying credits: offered on the web only, only while sales are on and this
 * build carries the published consent wording, and never payable before the
 * person ticks the box.
 */
import type { ReactNode } from 'react';
import { act, create, type ReactTestRenderer } from 'react-test-renderer';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import en from '@/shared/i18n/locales/en.json';
import es from '@/shared/i18n/locales/es.json';
import { CREDIT_CONSENT_VERSION, customCreditPack, formatMoney } from '../../model/credit-packs';

const mocks = vi.hoisted(() => ({
  platform: { OS: 'web' },
  data: undefined as unknown,
  mutate: vi.fn(),
  openURL: vi.fn(),
}));

vi.mock('react-native', () => ({
  Platform: mocks.platform,
  StyleSheet: { create: (styles: unknown) => styles },
  View: ({ children }: { children: ReactNode }) => <>{children}</>,
}));
vi.mock('@oxy.so/services/ui/client', () => ({
  useOxy: () => ({ user: { id: 'buyer' }, activeSessionId: 's', isAuthenticated: true }),
}));
vi.mock('@tanstack/react-query', () => ({
  useQuery: () => ({ data: mocks.data }),
  useMutation: () => ({ mutate: mocks.mutate, isPending: false, isError: false }),
}));
vi.mock('@/shared/api/client', () => ({ default: {} }));
vi.mock('@/shared/i18n/use-translation', () => ({
  useTranslation: () => ({ t: (key: string) => key }),
}));
vi.mock('@/shared/i18n/i18n-store', () => ({
  useI18nStore: (select: (state: { locale: string }) => unknown) => select({ locale: 'en' }),
}));
vi.mock('expo-crypto', () => ({ randomUUID: () => 'request-1' }));
vi.mock('expo-linking', () => ({ openURL: mocks.openURL }));
vi.mock('@oxy.so/bloom/button', () => ({
  Button: (props: Record<string, unknown> & { children: ReactNode }) => (
    <button {...props}>{props.children}</button>
  ),
}));
vi.mock('@oxy.so/bloom/checkbox', () => ({
  Checkbox: (props: Record<string, unknown>) => <input {...props} />,
}));
vi.mock('@oxy.so/bloom/dialog', () => ({
  Dialog: ({ children }: { children: ReactNode }) => <>{children}</>,
}));
vi.mock('@oxy.so/bloom/select', () => ({
  Select: (props: Record<string, unknown> & { children: ReactNode }) => (
    <fieldset {...props}>{props.children}</fieldset>
  ),
  SelectContent: () => null,
  SelectIcon: () => null,
  SelectItem: () => null,
  SelectItemText: () => null,
  SelectTrigger: () => null,
  SelectValue: () => null,
}));
vi.mock('@oxy.so/bloom/typography', () => ({
  Text: (props: Record<string, unknown> & { children: ReactNode }) => (
    <span {...props}>{props.children}</span>
  ),
  Muted: ({ children }: { children: ReactNode }) => <span>{children}</span>,
}));
vi.mock('@oxy.so/bloom/settings-modal', () => ({
  SettingsTextField: () => null,
  SettingsValueField: () => null,
}));

const { useCreditPackSections } = await import('../use-credit-pack-sections');
const { CreditPurchaseDialog } = await import('../credit-purchase-dialog');
Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });

const pack = { id: 'credits_1000', version: 1, credits: 1000, amountMinorUnits: 499 };
const catalogue = {
  purchasesAvailable: true,
  euPurchasesAvailable: false,
  currency: 'EUR',
  termsVersion: CREDIT_CONSENT_VERSION,
  packs: [pack],
  customAmount: null,
};

let renderer: ReactTestRenderer | null = null;
let result: ReturnType<typeof useCreditPackSections>;
function Probe() {
  result = useCreditPackSections();
  return null;
}
const render = (overrides: Record<string, unknown> = {}) => {
  mocks.data = { catalogue: { ...catalogue, ...overrides }, orders: [] };
  act(() => {
    renderer = create(<Probe />);
  });
  return result.sections[0];
};

beforeEach(() => {
  mocks.platform.OS = 'web';
  mocks.mutate.mockReset();
});
afterEach(() => {
  act(() => renderer?.unmount());
  renderer = null;
});

describe('buy credits in settings', () => {
  it('offers the packs on the web while sales are on', () => {
    expect(render().rows.map((row) => row.key)).toEqual(['credits_1000']);
  });

  it.each([
    ['sales are off', { purchasesAvailable: false }],
    ['the consent wording differs', { termsVersion: 'newer-terms' }],
  ])('offers nothing while %s', (_name, overrides) => {
    const section = render(overrides);
    expect(section.rows).toEqual([]);
    expect(section.description).toBe('creditPacks.unavailable');
  });

  it.each(['ios', 'android'])('sells nothing in the %s app', (os) => {
    mocks.platform.OS = os;
    const section = render();
    expect(section.rows).toEqual([]);
    expect(section.description).toBe('creditPacks.notInApp');
    expect(result.dialog).toBeNull();
  });
});

describe('the purchase review', () => {
  const open = () => {
    act(() => {
      renderer = create(<CreditPurchaseDialog pack={pack} onClose={() => {}} />);
    });
    const root = renderer!.root;
    return {
      box: () => root.findByType('input'),
      pay: () => root.findByType('button'),
      country: () => root.findByType('fieldset'),
    };
  };

  it('keeps the box unchecked and Pay disabled until the person consents', () => {
    const view = open();
    expect(view.box().props.checked).toBe(false);
    expect(view.pay().props.disabled).toBe(true);
    act(() => view.country().props.onValueChange('US'));
    expect(view.pay().props.disabled).toBe(true);
    act(() => view.box().props.onCheckedChange(true));
    expect(view.pay().props.disabled).toBe(false);
    act(() => view.pay().props.onPress());
    expect(mocks.mutate).toHaveBeenCalledWith({
      requestId: 'request-1-US',
      pack,
      country: 'US',
      consented: true,
    });
  });

  it('carries the approved consent and seller wording', () => {
    expect(en.creditPacks.consent).toBe(
      'I request immediate access to the credits and I acknowledge that I lose my 14-day right of withdrawal once the credits are added to my account.',
    );
    expect(es.creditPacks.consent).toBe(
      'Solicito el acceso inmediato a los créditos y reconozco que perderé mi derecho de desistimiento de 14 días en cuanto los créditos se añadan a mi cuenta',
    );
    expect(en.creditPacks.seller).toBe(
      'Sold by Oxy Platforms, Inc., 2810 N Church St, STE 91894, Wilmington, DE 19802, USA. Payment is processed by Peable, with Stripe.',
    );
    const acceptance = es.creditPacks;
    expect(
      `${acceptance.acceptBeforeTerms}${acceptance.termsLink}${acceptance.acceptBeforePrivacy}${acceptance.privacyLink}${acceptance.acceptAfter}`,
    ).toBe(
      'Al pagar, aceptas los Términos del Servicio (incluida la sección 25.4, Créditos) y la Política de privacidad.',
    );
    // The health data notice is its own link, never folded into the Privacy Policy sentence.
    expect(en.creditPacks.healthPrivacyLink).toBe('Consumer Health Data Privacy');
    expect(es.creditPacks.healthPrivacyLink).toBe('Privacidad de datos de salud del consumidor');
  });
});

describe('prices', () => {
  it('writes euros as the language does', () => {
    // A non-breaking space separates the amount from the sign.
    expect(formatMoney(499, 'eur', 'es')).toBe('4,99\u00a0€');
    expect(formatMoney(499, 'EUR', 'en')).toBe('€4.99');
  });

  it('prices a chosen amount, rounded up to the cent, within its bounds', () => {
    const custom = {
      version: 1,
      minCredits: 100,
      maxCredits: 100_000,
      amountMinorUnitsPerThousandCredits: 499,
    };
    expect(customCreditPack(custom, 100)?.amountMinorUnits).toBe(50);
    expect(customCreditPack(custom, 2500)?.amountMinorUnits).toBe(1248);
    expect(customCreditPack(custom, 99)).toBeNull();
    expect(customCreditPack(null, 100)).toBeNull();
  });
});
