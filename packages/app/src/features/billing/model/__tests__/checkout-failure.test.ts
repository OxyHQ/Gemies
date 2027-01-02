import { describe, expect, it } from 'vitest';
import { checkoutFailureKey } from '../checkout-failure';

describe('the words of a refused checkout', () => {
  it('says unavailable for Oxy’s own refusals and any 5xx, in every shape the error arrives in', () => {
    for (const error of [
      new Error('CHECKOUT_NOT_CONFIGURED'),
      { code: 'CHECKOUT_PROVIDER_UNAVAILABLE' },
      { response: { status: 503, data: { error: 'CHECKOUT_NOT_CONFIGURED' } } },
      { status: 502 },
    ])
      expect(checkoutFailureKey(error)).toBe('subscribe.checkoutUnavailable');
  });

  it('says busy for a rate limit', () => {
    expect(checkoutFailureKey({ status: 429 })).toBe('subscribe.checkoutBusy');
    expect(checkoutFailureKey(new Error('CHECKOUT_PROVIDER_RATE_LIMITED'))).toBe(
      'subscribe.checkoutBusy',
    );
  });

  it('keeps the generic failure for anything else', () => {
    expect(checkoutFailureKey(new Error('Account changed'))).toBe('subscribe.failedCheckout');
    expect(checkoutFailureKey(undefined)).toBe('subscribe.failedCheckout');
  });
});
