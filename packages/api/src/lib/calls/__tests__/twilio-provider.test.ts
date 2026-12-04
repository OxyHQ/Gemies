import { describe, expect, it } from 'vitest';
import { createTwilioProvider, PhoneProviderError, twilioSignature } from '../twilio/provider.js';
import { phoneCallTwiml } from '../twilio/twiml.js';

const CREDENTIALS = {
  accountSid: 'AC0123456789',
  authToken: 'token-12345',
  publicUrl: 'https://api.gemies.ai',
};

function provider(answer: () => { status?: number; body?: unknown }) {
  const requests: Array<{ url: string; method: string; form: URLSearchParams }> = [];
  const fetcher = (async (url: string, init: RequestInit) => {
    requests.push({
      url,
      method: init.method!,
      form: new URLSearchParams((init.body as string) ?? ''),
    });
    const { status = 200, body = {} } = answer();
    return new Response(status === 204 ? null : JSON.stringify(body), { status });
  }) as unknown as typeof fetch;
  return { twilio: createTwilioProvider(CREDENTIALS, fetcher), requests };
}

describe('Twilio’s webhook signature', () => {
  const url = 'https://api.gemies.ai/webhooks/twilio/status/call_abc?x=1';
  const params = {
    CallSid: 'CA123',
    CallStatus: 'completed',
    CallDuration: '61',
    From: '+34612345678',
    To: '+34911234567',
    Zeta: 'z z+&=',
    alpha: 'é',
  };

  it('matches Twilio’s library', () => {
    // The expected value is twilio@5's own `getExpectedTwilioSignature` for these inputs.
    expect(twilioSignature('token-12345', url, params)).toBe('6Idl7hHQVMVp0mbcqS+faiJsblw=');
  });

  it('refuses a changed field, URL or token', () => {
    const { twilio } = provider(() => ({}));
    const signature = twilioSignature('token-12345', url, params);
    expect(twilio.verifySignature(url, params, signature)).toBe(true);
    expect(twilio.verifySignature(url, { ...params, CallDuration: '1' }, signature)).toBe(false);
    expect(twilio.verifySignature(`${url}&y=2`, params, signature)).toBe(false);
    expect(twilio.verifySignature(url, params, twilioSignature('other', url, params))).toBe(false);
    expect(twilio.verifySignature(url, params, '')).toBe(false);
  });
});

describe('what Twilio is asked', () => {
  it('places a call from the verified number, bounded in ring and length', async () => {
    const { twilio, requests } = provider(() => ({ body: { sid: 'CA1' } }));
    await twilio.createCall({
      to: '+34911234567',
      from: '+34612345678',
      twiml: '<Response/>',
      statusCallback: 'https://api.gemies.ai/webhooks/twilio/status/call_1',
      ringSeconds: 30,
      maxSeconds: 600,
    });
    const [request] = requests;
    expect(request!.url).toBe('https://api.twilio.com/2010-04-01/Accounts/AC0123456789/Calls.json');
    expect(request!.method).toBe('POST');
    expect(Object.fromEntries(request!.form)).toMatchObject({
      To: '+34911234567',
      From: '+34612345678',
      Timeout: '30',
      TimeLimit: '600',
    });
    expect(request!.form.getAll('StatusCallbackEvent')).toEqual([
      'initiated',
      'ringing',
      'answered',
      'completed',
    ]);
  });

  it('takes the dearest rate that applies, in USD only', async () => {
    const priced = provider(() => ({
      body: {
        price_unit: 'USD',
        outbound_call_prices: [{ current_price: '0.012' }, { current_price: '0.019' }],
      },
    }));
    expect(await priced.twilio.usdPerMinute('+34911234567', '+34612345678')).toBe(0.019);
    const euros = provider(() => ({
      body: { price_unit: 'EUR', outbound_call_prices: [{ current_price: '0.01' }] },
    }));
    expect(await euros.twilio.usdPerMinute('+34911234567', '+34612345678')).toBeNull();
  });

  it('names a number already verified, and never carries the credential in an error', async () => {
    const { twilio } = provider(() => ({ status: 400, body: { code: 21450 } }));
    const refused = await twilio
      .startVerification({ phoneNumber: '+34612345678', label: 'x', statusCallback: 'y' })
      .catch((error: unknown) => error);
    expect(refused).toBeInstanceOf(PhoneProviderError);
    expect((refused as PhoneProviderError).alreadyVerified).toBe(true);
    expect(String(refused)).not.toContain('token-12345');
  });

  it('answers nothing for a caller ID that is gone', async () => {
    const { twilio } = provider(() => ({ status: 404 }));
    expect(await twilio.getCallerId('PN1')).toBeNull();
  });

  it('escapes what goes into the TwiML', () => {
    expect(
      phoneCallTwiml({ streamUrl: 'wss://a/x?a=1&b="2"', callId: '<c>', token: 't' }),
    ).toContain('url="wss://a/x?a=1&amp;b=&quot;2&quot;"');
  });
});
