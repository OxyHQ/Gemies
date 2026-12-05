/**
 * The two ways a call to a gemie's number announces itself: Twilio's voice webhook and LiveKit's
 * participant event. Both must be signed by their provider; both lead to the same admission.
 */

import { createHash, randomUUID } from 'node:crypto';
import http from 'node:http';
import type { AddressInfo } from 'node:net';
import { eq } from 'drizzle-orm';
import express from 'express';
import { AccessToken } from 'livekit-server-sdk';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';

vi.mock('../../logger.js', () => {
  const quiet = { info: vi.fn(), warn: vi.fn(), error: vi.fn(), debug: vi.fn() };
  return { log: new Proxy({}, { get: () => quiet }) };
});
const OWNER = `owner-${randomUUID()}`;
const AGENT = `agent-${randomUUID()}`;
vi.mock('../../../db/agents/agentRepository.js', async (original) => ({
  ...(await original<typeof import('../../../db/agents/agentRepository.js')>()),
  findAgentById: vi.fn(async (_db: unknown, id: string) =>
    id === AGENT ? { id: AGENT, ownerOxyAccountId: OWNER, author: OWNER } : null,
  ),
}));
vi.mock('../../agent-identity.js', async (original) => ({
  ...(await original<typeof import('../../agent-identity.js')>()),
  attachAgentIdentity: vi.fn(async (record: { id: string }) => ({ _id: record.id, name: 'Pepe' })),
}));
vi.mock('../conversation.js', () => ({ callConversation: vi.fn(async () => 'conv-1') }));
vi.mock('../events.js', async (original) => ({
  ...(await original<typeof import('../events.js')>()),
  publishCall: vi.fn(async () => undefined),
}));

const { closePostgres, connectPostgres, getDb } = await import('../../../db/index.js');
const { calls, callCountries, gemieCallNumbers, sipDispatchRules } = await import(
  '../../../db/schema/calls.js'
);
const { createTwilioProvider, setPhoneProviderForTests, twilioSignature } = await import(
  '../twilio/provider.js'
);
const { setLiveKitDepsForTests } = await import('../providers/livekit/deps.js');
const twilioWebhooks = (await import('../../../routes/twilio-webhooks.js')).default;
const livekitWebhooks = (await import('../../../routes/livekit-webhooks.js')).default;

const PUBLIC_URL = 'https://api.gemies.test';
const NUMBER = `+1415556${String(1000 + Math.floor(Math.random() * 8000))}`;
const KEY = 'lk-key';
const SECRET = 'lk-secret-lk-secret-lk-secret-lk-secret';

let server: http.Server;
let base: string;
const deleted: string[] = [];
const connected: string[] = [];

beforeAll(async () => {
  if (!connectPostgres(process.env.DATABASE_URL)) throw new Error('DATABASE_URL is not set');
  await getDb()
    .insert(callCountries)
    .values({ country: 'US', pstnEnabled: true })
    .onConflictDoUpdate({ target: callCountries.country, set: { pstnEnabled: true } });
  await getDb()
    .insert(gemieCallNumbers)
    .values({ agentId: AGENT, phoneNumber: NUMBER, providerSid: 'sid' });
  await getDb()
    .insert(sipDispatchRules)
    .values({ livekitDispatchRuleId: `SDR_${randomUUID()}`, roomPrefix: 'wh-in-', enabled: true });
  setPhoneProviderForTests(
    createTwilioProvider({ accountSid: 'AC_t', authToken: 'secret', publicUrl: PUBLIC_URL }),
  );
  setLiveKitDepsForTests({
    config: () => ({ httpUrl: 'https://lk', wsUrl: 'wss://lk', apiKey: KEY, apiSecret: SECRET }),
    rooms: () => ({
      createRoom: async () => undefined,
      deleteRoom: async (name) => void deleted.push(name),
      removeParticipant: async () => undefined,
      listRooms: async () => [],
      listParticipants: async () => [],
    }),
    connect: async ({ roomName }) => {
      connected.push(roomName);
      throw new Error('no LiveKit in this test');
    },
  });
  const app = express();
  app.use('/webhooks/twilio', twilioWebhooks);
  app.use('/webhooks/livekit', livekitWebhooks);
  server = http.createServer(app);
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
});

afterAll(async () => {
  setPhoneProviderForTests(undefined);
  setLiveKitDepsForTests(undefined);
  await new Promise((resolve) => server.close(resolve));
  await getDb().delete(calls).where(eq(calls.agentId, AGENT));
  await getDb().delete(gemieCallNumbers).where(eq(gemieCallNumbers.agentId, AGENT));
  await closePostgres();
});

async function twilio(path: string, params: Record<string, string>, signed = true) {
  const response = await fetch(`${base}${path}`, {
    method: 'POST',
    headers: {
      'content-type': 'application/x-www-form-urlencoded',
      'x-twilio-signature': signed
        ? twilioSignature('secret', `${PUBLIC_URL}${path}`, params)
        : 'forged',
    },
    body: new URLSearchParams(params).toString(),
  });
  return { status: response.status, body: await response.text() };
}

describe('Twilio’s voice webhook for a gemie’s number', () => {
  const path = '/webhooks/twilio/own-number/voice';

  it('refuses a forged request', async () => {
    expect(
      (await twilio(path, { CallSid: 'CA1', To: NUMBER, From: '+14155550123' }, false)).status,
    ).toBe(403);
  });

  it('answers a call to a gemie with the media stream to the gemie, and nothing else', async () => {
    const answer = await twilio(path, {
      CallSid: `CA_${randomUUID()}`,
      To: NUMBER,
      From: '+14155550123',
    });
    expect(answer.status).toBe(200);
    expect(answer.body).toContain(
      '<Connect><Stream url="wss://api.gemies.test/webhooks/twilio/media">',
    );
    expect(answer.body).toContain('<Hangup/>');
    expect(answer.body).not.toMatch(/<Dial|<Conference|<Refer|<Sms/);
    const [row] = await getDb().select().from(calls).where(eq(calls.agentId, AGENT));
    expect(row).toMatchObject({ channel: 'own_number', direction: 'inbound', provider: 'twilio' });
  });

  it('turns away a call to a number that is no gemie’s', async () => {
    const answer = await twilio(path, {
      CallSid: `CA_${randomUUID()}`,
      To: '+14155550000',
      From: '+14155550123',
    });
    expect(answer.body).toBe('<Response><Reject reason="busy"/></Response>');
  });
});

describe('LiveKit’s webhook', () => {
  async function post(event: object, authorised = true) {
    const body = JSON.stringify(event);
    const token = new AccessToken(KEY, SECRET);
    token.sha256 = createHash('sha256').update(body).digest('base64');
    const response = await fetch(`${base}/webhooks/livekit`, {
      method: 'POST',
      headers: {
        'content-type': 'application/webhook+json',
        ...(authorised ? { authorization: await token.toJwt() } : {}),
      },
      body,
    });
    return response.status;
  }

  it('refuses an unsigned event', async () => {
    expect(await post({ event: 'room_finished', room: { name: 'x' } }, false)).toBe(403);
  });

  it('admits a telephone participant joining a dispatch room, and ignores any other room', async () => {
    const sip = (room: string) => ({
      event: 'participant_joined',
      room: { name: room },
      participant: {
        identity: 'sip_1',
        kind: 3,
        attributes: { 'sip.phoneNumber': '+14155550123', 'sip.trunkPhoneNumber': NUMBER },
      },
    });
    expect(await post(sip('mention-room'))).toBe(200);
    expect(await post(sip('wh-in-abc'))).toBe(200);
    for (let i = 0; i < 100 && connected.length === 0; i++)
      await new Promise((resolve) => setTimeout(resolve, 10));
    // Admitted (a row exists) and the gemie went to join the room; the other room was never touched.
    expect(connected).toEqual(['wh-in-abc']);
    const rows = await getDb().select().from(calls).where(eq(calls.providerCallSid, 'wh-in-abc'));
    expect(rows).toHaveLength(1);
    expect(deleted).not.toContain('mention-room');
  });

  it('is not accepted by a deployment without the project’s credentials', async () => {
    setLiveKitDepsForTests({ config: () => null });
    expect(await post({ event: 'room_finished', room: { name: 'x' } })).toBe(503);
  });
});
