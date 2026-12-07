import type { ReactNode } from 'react';
import { act, create, type ReactTestRenderer } from 'react-test-renderer';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => ({
  session: { user: { id: 'payer-one' }, activeSessionId: 'session-one', isAuthenticated: true },
  checkout: vi.fn(),
  openURL: vi.fn(),
  error: vi.fn(),
  info: vi.fn(),
  platform: { OS: 'web' },
}));

vi.mock('@oxy.so/services/ui/client', () => ({
  useOxy: () => mocks.session,
  useAuth: () => ({
    ...mocks.session,
    signIn: vi.fn(() => Promise.resolve()),
  }),
}));

vi.mock('react-native', async () => ({
  ...(await import('@/shared/testing/style-stubs')).reactNativeStyles,
  View: ({ children }: { children: ReactNode }) => <>{children}</>,
  useWindowDimensions: () => ({ width: 390 }),
  Platform: mocks.platform,
}));

vi.mock('expo-linking', () => ({ openURL: (...args: unknown[]) => mocks.openURL(...args) }));
vi.mock('expo-router', () => ({ useRouter: () => ({}), useLocalSearchParams: () => ({}) }));
vi.mock('@/features/billing/runtime/use-credits', () => ({ useCredits: () => ({}) }));
vi.mock('@/features/billing/runtime/use-checkout-confirmation', () => ({
  useCheckoutConfirmation: () => {},
}));
vi.mock('@/shared/i18n/use-translation', () => ({
  useTranslation: () => ({ t: (key: string) => key }),
}));
vi.mock('@oxy.so/bloom/button', () => ({
  Button: ({ children, onPress }: { children: ReactNode; onPress(): void }) => (
    <button type="button" onClick={onPress}>
      {children}
    </button>
  ),
}));
vi.mock('@oxy.so/bloom/typography', () => ({
  Text: ({ children }: { children: ReactNode }) => <span>{children}</span>,
}));
vi.mock('@/shared/ui/empty-state', () => ({ EmptyState: () => null }));
vi.mock('@/shared/ui/skeletons', () => ({ CardsSkeleton: () => null }));
vi.mock('@oxy.so/bloom/screen', () => ({
  Screen: ({ children }: { children: ReactNode }) => <>{children}</>,
  ScreenScrollView: ({ children }: { children: ReactNode }) => <>{children}</>,
}));
vi.mock('@oxy.so/bloom/surfaces', () => ({ confirm: vi.fn() }));
vi.mock('@oxy.so/bloom/toast', () => ({
  toast: {
    error: (...args: unknown[]) => mocks.error(...args),
    info: (...args: unknown[]) => mocks.info(...args),
    success: vi.fn(),
  },
}));
vi.mock('@/features/billing/model/countries', () => ({
  countryOptions: () => [
    { value: 'US', label: 'United States' },
    { value: 'JE', label: 'Jersey' },
    { value: 'GB', label: 'United Kingdom' },
    { value: 'GG', label: 'Guernsey' },
    { value: 'IM', label: 'Isle of Man' },
  ],
}));
vi.mock('@oxy.so/bloom/select', () => ({
  Select: ({
    value,
    onValueChange,
    children,
    disabled,
  }: {
    value: string;
    onValueChange(v: string): void;
    children: ReactNode;
    disabled?: boolean;
  }) => (
    <div data-testid="country-select" data-value={value} data-disabled={disabled ?? false}>
      <button type="button" data-select-open onClick={() => onValueChange('JE')} />
      {children}
    </div>
  ),
  SelectTrigger: ({ children }: { children: ReactNode }) => <div>{children}</div>,
  SelectValue: ({ placeholder }: { placeholder: string }) => <span>{placeholder}</span>,
  SelectIcon: () => <span />,
  SelectContent: ({ children }: { children: ReactNode }) => <div>{children}</div>,
  SelectItem: ({ value, children }: { value: string; label: string; children: ReactNode }) => (
    <button type="button" data-country={value} onClick={() => {}}>
      {children}
    </button>
  ),
  SelectItemText: ({ children }: { children: ReactNode }) => <span>{children}</span>,
}));
vi.mock('@/features/billing/ui/subscribe-shared', () => ({
  BillingToggle: () => null,
  InfoBanners: () => null,
  SubscribeFooter: () => null,
  SubscribeTopToolbar: () => null,
  PlanGrid: ({
    onSubscribe,
    canCheckout,
  }: {
    onSubscribe(id: string): void;
    canCheckout(id: string): boolean;
  }) => (
    <button
      type="button"
      data-testid="subscribe-button"
      data-disabled={!canCheckout('pro')}
      onClick={() => onSubscribe('pro')}
    >
      Subscribe
    </button>
  ),
}));
vi.mock('../use-billing', () => ({
  useProductCheckoutOptions: () => ({
    data: {
      available: true,
      plans: [
        {
          planId: 'pro',
          billingPeriod: 'monthly',
          price: { amountMinorUnits: 999, currency: 'USD' },
        },
      ],
    },
  }),
  useSubscriptionPlans: () => ({
    data: [
      {
        id: 'pro',
        name: 'Pro',
        monthlyPrice: 999,
        annualPrice: 9590,
        creditsPerMonth: 100,
      },
    ],
  }),
  useSubscription: () => ({}),
  useCreateSubscriptionCheckout: () => ({
    mutateAsync: (...args: unknown[]) => mocks.checkout(...args),
  }),
  useChangePlan: () => ({}),
  useCancelSubscription: () => ({}),
}));
const { default: SubscribeScreen } = await import('../../../../../app/(biglayout)/subscribe');
Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });
let renderer: ReactTestRenderer | null = null;

function must<T>(value: T | null | undefined, what: string): T {
  if (value == null) throw new Error(`Expected to find ${what}`);
  return value;
}

beforeEach(() => {
  mocks.session.user = { id: 'payer-one' };
  mocks.session.activeSessionId = 'session-one';
  mocks.session.isAuthenticated = true;
  mocks.checkout.mockReset();
  mocks.openURL.mockReset();
  mocks.error.mockReset();
  mocks.info.mockReset();
  mocks.platform.OS = 'web';
});
afterEach(() => {
  if (renderer) act(() => renderer?.unmount());
  renderer = null;
});

it.each(['switch', 'unmount'])('does not open the old checkout after %s', async (mode) => {
  let resolve!: (value: { url: string }) => void;
  mocks.checkout.mockReturnValue(
    new Promise((done) => {
      resolve = done;
    }),
  );
  act(() => {
    renderer = create(<SubscribeScreen />);
  });
  let action!: Promise<void>;
  act(() => {
    action = findSubscribeButton().props.onClick();
  });
  if (mode === 'switch') {
    mocks.session.user = { id: 'payer-two' };
    mocks.session.activeSessionId = 'session-two';
    act(() => renderer?.update(<SubscribeScreen />));
  } else {
    act(() => renderer?.unmount());
    renderer = null;
  }
  await act(async () => {
    resolve({ url: 'https://checkout.peable.to/c/old' });
    await action;
  });
  expect(mocks.openURL).not.toHaveBeenCalled();
  expect(mocks.error).not.toHaveBeenCalled();
});

it('retains a safe review link and never opens a payment when reconciliation is required', async () => {
  mocks.checkout.mockRejectedValue(new Error('PAYMENT_REVIEW_REQUIRED'));
  act(() => {
    renderer = create(<SubscribeScreen />);
  });
  await act(async () => {
    findSubscribeButton().props.onClick();
  });
  expect(mocks.error).toHaveBeenCalledWith('subscribe.paymentReview');
  expect(mocks.openURL).not.toHaveBeenCalled();
  const review = must(
    must(renderer, 'renderer')
      .root.findAllByType('button')
      .find((button) => button.props.children === 'subscribe.reviewPayment'),
    'review button',
  );
  act(() => review.props.onClick());
  expect(mocks.openURL).toHaveBeenCalledWith('https://peable.to');
});

it.each(['ios', 'android'])('a %s store build starts no checkout and says why', async (os) => {
  mocks.platform.OS = os;
  act(() => {
    renderer = create(<SubscribeScreen />);
  });
  await act(async () => {
    findSubscribeButton().props.onClick();
  });
  expect(mocks.checkout).not.toHaveBeenCalled();
  expect(mocks.openURL).not.toHaveBeenCalled();
  expect(mocks.info).toHaveBeenCalledWith('creditPacks.notInApp');
});

it('plan button is disabled with no country, enabled after selection or if signed out', async () => {
  // No country, authenticated → disabled
  act(() => {
    renderer = create(<SubscribeScreen />);
  });
  const btnNoCountry = must(findSubscribeButton(), 'Subscribe button');
  expect((btnNoCountry.props as Record<string, unknown>)['data-disabled']).toBe(true);

  // Select a country → enabled
  await act(async () => {
    findOpenSelectButton().props.onClick();
  });
  const btnWithCountry = must(findSubscribeButton(), 'Subscribe button after country');
  expect((btnWithCountry.props as Record<string, unknown>)['data-disabled']).toBe(false);

  // Unmount, signed-out user → enabled (no country needed)
  act(() => {
    renderer?.unmount();
    renderer = null;
  });
  delete (mocks.session as Record<string, unknown>).user;
  mocks.session.isAuthenticated = false;
  act(() => {
    renderer = create(<SubscribeScreen />);
  });
  const btnSignedOut = must(findSubscribeButton(), 'Subscribe button signed out');
  expect((btnSignedOut.props as Record<string, unknown>)['data-disabled']).toBe(false);
});

it('enables checkout and passes country after selection', async () => {
  mocks.checkout.mockResolvedValue({ url: 'https://checkout.peable.to/c/ok' });
  act(() => {
    renderer = create(<SubscribeScreen />);
  });
  // Select a country by clicking the select open button
  await act(async () => {
    findOpenSelectButton().props.onClick();
  });
  await act(async () => {
    findSubscribeButton().props.onClick();
  });
  expect(mocks.checkout).toHaveBeenCalledTimes(1);
  expect(mocks.checkout).toHaveBeenCalledWith(expect.objectContaining({ country: 'JE' }));
});

it('shows countryUnavailable for PURCHASES_UNAVAILABLE_IN_COUNTRY code', async () => {
  const err = new Error('unavailable');
  Object.assign(err, { code: 'PURCHASES_UNAVAILABLE_IN_COUNTRY' });
  mocks.checkout.mockRejectedValue(err);
  act(() => {
    renderer = create(<SubscribeScreen />);
  });
  await act(async () => {
    findOpenSelectButton().props.onClick();
  });
  await act(async () => {
    findSubscribeButton().props.onClick();
  });
  expect(mocks.error).toHaveBeenCalledWith('subscribe.countryUnavailable');
});

it('shows paymentReview for PAYMENT_REVIEW_REQUIRED', async () => {
  const err = new Error('PAYMENT_REVIEW_REQUIRED');
  Object.assign(err, { code: 'PAYMENT_REVIEW_REQUIRED' });
  mocks.checkout.mockRejectedValue(err);
  act(() => {
    renderer = create(<SubscribeScreen />);
  });
  await act(async () => {
    findOpenSelectButton().props.onClick();
  });
  await act(async () => {
    findSubscribeButton().props.onClick();
  });
  expect(mocks.error).toHaveBeenCalledWith('subscribe.paymentReview');
});

it('shows generic error for other failures', async () => {
  mocks.checkout.mockRejectedValue(new Error('something broke'));
  act(() => {
    renderer = create(<SubscribeScreen />);
  });
  await act(async () => {
    findOpenSelectButton().props.onClick();
  });
  await act(async () => {
    findSubscribeButton().props.onClick();
  });
  expect(mocks.error).toHaveBeenCalledWith('something broke');
});

it('countryOptions contains JE, GG, IM and GB', async () => {
  const real = await vi.importActual<typeof import('@/features/billing/model/countries')>(
    '@/features/billing/model/countries',
  );
  const options = real.countryOptions('en');
  const values = options.map((o) => o.value);
  expect(values).toContain('JE');
  expect(values).toContain('GG');
  expect(values).toContain('IM');
  expect(values).toContain('GB');
});

function findSubscribeButton() {
  return must(
    must(renderer, 'renderer')
      .root.findAllByType('button')
      .find((b) => (b.props.children as string) === 'Subscribe'),
    'Subscribe button',
  );
}

function findOpenSelectButton() {
  return must(
    must(renderer, 'renderer')
      .root.findAllByType('button')
      .find((b) => Object.hasOwn(b.props as Record<string, unknown>, 'data-select-open')),
    'select open button',
  );
}
