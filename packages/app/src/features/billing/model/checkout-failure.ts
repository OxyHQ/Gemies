/**
 * Which words a refused checkout gets.
 *
 * Oxy answers a checkout it cannot start with a code (`CHECKOUT_NOT_CONFIGURED`,
 * `CHECKOUT_PROVIDER_UNAVAILABLE`, `CHECKOUT_PROVIDER_RATE_LIMITED`) and a status, and the SDK's error
 * carries them in its message, its `code` or the parsed body depending on the transport. Every one of
 * them means "nothing was charged and it is worth trying again", so the person is told exactly that
 * instead of the raw code or nothing.
 */
export type CheckoutFailureKey =
  'subscribe.checkoutBusy' | 'subscribe.checkoutUnavailable' | 'subscribe.failedCheckout';

interface Loose {
  message?: unknown;
  code?: unknown;
  status?: unknown;
  statusCode?: unknown;
  response?: { status?: unknown; data?: { error?: unknown } };
}

export function checkoutFailureKey(error: unknown): CheckoutFailureKey {
  const e = (typeof error === 'object' && error !== null ? error : {}) as Loose;
  const status = Number(e.status ?? e.statusCode ?? e.response?.status);
  const text = [e.message, e.code, e.response?.data?.error]
    .filter((part): part is string => typeof part === 'string')
    .join(' ');
  if (status === 429 || text.includes('CHECKOUT_PROVIDER_RATE_LIMITED'))
    return 'subscribe.checkoutBusy';
  if (
    text.includes('CHECKOUT_NOT_CONFIGURED') ||
    text.includes('CHECKOUT_PROVIDER_UNAVAILABLE') ||
    status >= 500
  )
    return 'subscribe.checkoutUnavailable';
  return 'subscribe.failedCheckout';
}
