import { execFileSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import http from 'node:http';
import type { AddressInfo } from 'node:net';
import { fileURLToPath } from 'node:url';
import express from 'express';
import { afterAll, describe, expect, it, vi } from 'vitest';

vi.mock('../../logger.js', () => {
  const quiet = { info: vi.fn(), warn: vi.fn(), error: vi.fn(), debug: vi.fn() };
  return { log: new Proxy({}, { get: () => quiet }) };
});

const { OWN_NUMBER_ENABLED, ownNumberChannel } = await import('../own-number-channel.js');
const { placeCall } = await import('../service.js');
const { createTwilioProvider, setPhoneProviderForTests, twilioSignature } = await import(
  '../twilio/provider.js'
);
const webhooks = (await import('../../../routes/twilio-webhooks.js')).default;

/**
 * A gemie's own number is scaffolding behind a gate (docs/calls-api.md): nothing places or answers
 * a call with one, and nothing anywhere can spend money on one.
 */

const PUBLIC_URL = 'https://api.gemies.test';

const app = express();
app.use('/webhooks/twilio', webhooks);
const server = http.createServer(app);
await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
const base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;

afterAll(async () => {
  setPhoneProviderForTests(undefined);
  await new Promise((resolve) => server.close(resolve));
});

async function callback(path: string, signature?: string) {
  const params = { From: '+34600000000', To: '+34911000001', CallSid: 'CA_1' };
  const response = await fetch(`${base}${path}`, {
    method: 'POST',
    headers: {
      'content-type': 'application/x-www-form-urlencoded',
      'x-twilio-signature': signature ?? twilioSignature('secret', `${PUBLIC_URL}${path}`, params),
    },
    body: new URLSearchParams(params).toString(),
  });
  return { status: response.status, body: await response.text() };
}

describe('the gate', () => {
  it('is closed, in code', () => {
    expect(OWN_NUMBER_ENABLED).toBe(false);
  });

  it('refuses every way into the channel as not_enabled', async () => {
    await expect(ownNumberChannel.place({} as never)).rejects.toMatchObject({
      code: 'not_enabled',
    });
    await expect(ownNumberChannel.hangUp({} as never, 'gemie')).rejects.toMatchObject({
      code: 'not_enabled',
    });
    await expect(
      placeCall({ oxyUserId: 'u', agent: {} as never, channel: 'own_number', purpose: 'x' }),
    ).rejects.toMatchObject({ code: 'not_enabled' });
  });
});

describe.each(['/webhooks/twilio/own-number/voice', '/webhooks/twilio/own-number/status'])(
  '%s',
  (path) => {
    const provider = createTwilioProvider({
      accountSid: 'AC_test',
      authToken: 'secret',
      publicUrl: PUBLIC_URL,
    });

    it('answers a signed request not_enabled', async () => {
      setPhoneProviderForTests(provider);
      const answer = await callback(path);
      expect(answer.status).toBe(403);
      expect(JSON.parse(answer.body)).toMatchObject({ error: { code: 'not_enabled' } });
    });

    it('refuses an unsigned one, and everything without Twilio', async () => {
      setPhoneProviderForTests(provider);
      expect((await callback(path, 'forged')).body).not.toContain('not_enabled');
      setPhoneProviderForTests(null);
      expect((await callback(path)).status).toBe(503);
    });
  },
);

describe('no code path buys a number', () => {
  it('names neither of Twilio’s number search or purchase resources anywhere in the API', () => {
    const source = fileURLToPath(new URL('../../../', import.meta.url));
    const self = 'own-number.test.ts';
    const files = execFileSync('git', ['ls-files', '--', '.'], { cwd: source, encoding: 'utf8' })
      .split('\n')
      .filter((file) => file.endsWith('.ts') && !file.endsWith(self));
    expect(files.length).toBeGreaterThan(400);
    expect(files).toContain('lib/calls/twilio/provider.ts');
    const offenders = files.filter((file) =>
      /AvailablePhoneNumbers|IncomingPhoneNumbers|availablePhoneNumbers|incomingPhoneNumbers/.test(
        readFileSync(`${source}${file}`, 'utf8'),
      ),
    );
    expect(offenders).toEqual([]);
  });
});
