import { afterEach, describe, expect, it, vi } from 'vitest';

vi.mock('../../logger.js', () => {
  const quiet = { info: vi.fn(), warn: vi.fn(), error: vi.fn(), debug: vi.fn() };
  return { log: new Proxy({}, { get: () => quiet }) };
});

const { CALL_PROVIDERS, DEFAULT_CALL_PROVIDER } = await import('../../../domain/call.js');
const { normalizeTwilioStatus, twilioCallProvider, twilioUsage } = await import(
  '../providers/twilio.js'
);
const { providerOfCall, providerOrder, selectCallProvider } = await import(
  '../providers/selection.js'
);
const { setCallProvidersForTests } = await import('../providers/registry.js');
const { createTwilioProvider, setPhoneProviderForTests } = await import('../twilio/provider.js');

import type { CallProvider } from '../providers/types.js';

function fake(id: 'livekit' | 'twilio', available: boolean): CallProvider {
  return {
    ...twilioCallProvider,
    id,
    availability: async () => (available ? 'available' : 'not_configured'),
  };
}

afterEach(() => {
  setCallProvidersForTests(undefined);
  setPhoneProviderForTests(undefined);
});

describe('which provider a call runs on', () => {
  it('makes LiveKit the default and tries every provider once', () => {
    expect(DEFAULT_CALL_PROVIDER).toBe('livekit');
    expect(providerOrder()).toEqual(['livekit', 'twilio']);
    expect(providerOrder({ preferred: [null, 'twilio', 'livekit'] })).toEqual([
      'twilio',
      'livekit',
    ]);
    expect(new Set(providerOrder())).toEqual(new Set(CALL_PROVIDERS));
  });

  it('takes the default when it is configured', async () => {
    setCallProvidersForTests({ livekit: fake('livekit', true), twilio: fake('twilio', true) });
    expect((await selectCallProvider()).id).toBe('livekit');
  });

  it('honours what a number or a country asks for', async () => {
    setCallProvidersForTests({ livekit: fake('livekit', true), twilio: fake('twilio', true) });
    expect((await selectCallProvider({ preferred: ['twilio'] })).id).toBe('twilio');
  });

  it('falls through to a configured provider, and says not_configured when there is none', async () => {
    setCallProvidersForTests({ livekit: fake('livekit', false), twilio: fake('twilio', true) });
    expect((await selectCallProvider()).id).toBe('twilio');
    setCallProvidersForTests({ livekit: fake('livekit', false), twilio: fake('twilio', false) });
    await expect(selectCallProvider()).rejects.toMatchObject({ code: 'not_configured' });
  });

  it('reads a placed call’s provider from its row, and an old row is Twilio’s', () => {
    setCallProvidersForTests({ livekit: fake('livekit', true), twilio: fake('twilio', true) });
    expect(providerOfCall({ provider: 'livekit' }).id).toBe('livekit');
    expect(providerOfCall({ provider: null }).id).toBe('twilio');
  });
});

describe('Twilio behind the interface', () => {
  it('turns a final status into an outcome with the usage it measured', () => {
    const price = { providerUsdPerMinute: 0.02 };
    expect(normalizeTwilioStatus({ status: 'completed', durationSeconds: 61 }, price)).toEqual({
      state: 'ended',
      outcome: 'completed',
      usage: { billableSeconds: 61, providerCostUsd: 0.04 },
    });
    expect(normalizeTwilioStatus({ status: 'no-answer', durationSeconds: 0 }, price)).toMatchObject(
      {
        outcome: 'no_answer',
        usage: { billableSeconds: 0, providerCostUsd: 0 },
      },
    );
    expect(normalizeTwilioStatus({ status: 'canceled', durationSeconds: 0 }, price)).toMatchObject({
      outcome: 'cancelled',
    });
    expect(normalizeTwilioStatus({ status: 'busy', durationSeconds: 0 }, price)).toMatchObject({
      outcome: 'busy',
    });
    expect(normalizeTwilioStatus({ status: 'failed', durationSeconds: 0 }, price)).toMatchObject({
      outcome: 'failed',
    });
  });

  it('treats progress as progress, and says nothing about an unknown status', () => {
    for (const status of ['queued', 'initiated', 'ringing', 'in-progress', 'something-new'])
      expect(
        normalizeTwilioStatus({ status, durationSeconds: 0 }, { providerUsdPerMinute: 1 }),
      ).toEqual({ state: 'in_progress' });
  });

  it('meters whole minutes, and states no cost it was not told', () => {
    expect(twilioUsage({ durationSeconds: 1, providerUsdPerMinute: 0.5 })).toEqual({
      billableSeconds: 1,
      providerCostUsd: 0.5,
    });
    expect(twilioUsage({ durationSeconds: 120, providerUsdPerMinute: 0.5 }).providerCostUsd).toBe(
      1,
    );
    expect(twilioUsage({ durationSeconds: 90, providerUsdPerMinute: null })).toEqual({
      billableSeconds: 90,
      providerCostUsd: null,
    });
  });

  it('is available only with its credentials, and refuses to provision a number', async () => {
    setPhoneProviderForTests(null);
    expect(await twilioCallProvider.availability()).toBe('not_configured');
    setPhoneProviderForTests(
      createTwilioProvider({ accountSid: 'AC1', authToken: 't', publicUrl: 'https://x.test' }),
    );
    expect(await twilioCallProvider.availability()).toBe('available');
    await expect(
      twilioCallProvider.provisioning.request({ agentId: 'a', country: 'US' }),
    ).rejects.toMatchObject({ code: 'not_enabled' });
    await expect(
      twilioCallProvider.provisioning.release({ agentId: 'a', phoneNumber: '+1' }),
    ).rejects.toMatchObject({ code: 'not_enabled' });
  });

  it('places a call by asking Twilio for a media stream to the gemie, and returns its sid', async () => {
    const createCall = vi.fn(async () => ({ sid: 'CA9' }));
    const provider = createTwilioProvider({
      accountSid: 'AC1',
      authToken: 't',
      publicUrl: 'https://api.gemies.test',
    });
    setPhoneProviderForTests({ ...provider, createCall });
    const placed = await twilioCallProvider.placeOutbound({
      callId: 'call_1',
      to: '+34911000001',
      from: '+34600000000',
      ringSeconds: 30,
      maxSeconds: 600,
    });
    expect(placed).toEqual({ providerCallId: 'CA9' });
    expect(createCall).toHaveBeenCalledWith(
      expect.objectContaining({
        to: '+34911000001',
        from: '+34600000000',
        statusCallback: 'https://api.gemies.test/webhooks/twilio/status/call_1',
        twiml: expect.stringContaining('wss://api.gemies.test/webhooks/twilio/media'),
      }),
    );
  });
});
