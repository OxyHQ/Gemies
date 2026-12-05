/**
 * Phone calls against a real database (docs/calls-api.md), with Twilio replaced by an in-memory
 * provider: verifying a number, proposing, the person's approval, placing, Twilio's signed
 * callbacks, limits, credits and the audit trail.
 */

import { randomUUID } from 'node:crypto';
import http from 'node:http';
import type { AddressInfo } from 'node:net';
import { eq, sql } from 'drizzle-orm';
import express from 'express';
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { aliaGemie } from '../../__tests__/support/gemies.js';
import type { PhoneProvider } from '../../lib/calls/twilio/provider.js';

const H = vi.hoisted(() => ({ voiceMode: true, balance: true }));

// Stands in for the session check: the `x-person` header names who the session is.
vi.mock('../../middleware/auth.js', () => ({
  authenticateToken: (req: any, res: any, next: () => void) => {
    const user = req.header('x-person');
    if (!user) return res.status(401).json({ error: 'Unauthorized' });
    req.user = { id: user };
    if (req.header('x-service')) req.serviceApp = { appId: 'an-app' };
    next();
  },
}));

vi.mock('../../lib/plan-access.js', async (original) => ({
  ...(await original<typeof import('../../lib/plan-access.js')>()),
  getUserEntitlements: vi.fn(async () => ({ features: { 'voice-mode': H.voiceMode } })),
}));

const { closePostgres, connectPostgres, getDb } = await import('../../db/index.js');
const {
  calls,
  callCallerIds,
  callAuditEvents,
  callCountries,
  callRates,
  callConsents,
  gemiePhoneHoldLots,
  gemiePhoneHolds,
  gemiePhoneLedger,
  gemiePhoneLots,
  gemiePhonePeriods,
} = await import('../../db/schema/calls.js');
const { addLot, readBalance } = await import('../../db/calls/phoneWalletRepository.js');
const { listCallAuditEvents } = await import('../../db/calls/callAuditRepository.js');
const service = await import('../../lib/calls/service.js');
const { sweepCalls } = await import('../../lib/calls/sweep.js');
const { setPhoneProviderForTests, twilioSignature, createTwilioProvider } = await import(
  '../../lib/calls/twilio/provider.js'
);
const callsRouter = (await import('../calls.js')).default;
const webhooks = (await import('../twilio-webhooks.js')).default;

const PUBLIC_URL = 'https://api.gemies.test';
const TOKEN = 'test-auth-token';

/** Twilio's side: the numbers it holds as verified and the calls it was asked for. */
function fakeTwilio() {
  const real = createTwilioProvider({
    accountSid: 'AC_test',
    authToken: TOKEN,
    publicUrl: PUBLIC_URL,
  });
  const callerIds = new Map<string, string>();
  /** The label each caller ID was verified under, when it came from a verification of ours. */
  const labels = new Map<string, string>();
  const placed: Array<{ to: string; from: string; twiml: string; sid: string }> = [];
  const hungUp: string[] = [];
  const verifications: Array<{ phoneNumber: string; label: string; statusCallback: string }> = [];
  const state = { price: 0.02 as number | null, refuseCalls: false, duration: 0 };
  const provider: PhoneProvider = {
    ...real,
    async startVerification({ phoneNumber, label, statusCallback }) {
      verifications.push({ phoneNumber, label, statusCallback });
      return { validationCode: '123456' };
    },
    async findCallerId(phoneNumber) {
      for (const [sid, number] of callerIds)
        if (number === phoneNumber) return { sid, phoneNumber, label: labels.get(sid) ?? '' };
      return null;
    },
    async getCallerId(sid) {
      const phoneNumber = callerIds.get(sid);
      return phoneNumber ? { sid, phoneNumber, label: labels.get(sid) ?? '' } : null;
    },
    async deleteCallerId(sid) {
      callerIds.delete(sid);
    },
    async usdPerMinute() {
      return state.price;
    },
    async createCall({ to, from, twiml }) {
      if (state.refuseCalls) throw new Error('refused');
      const sid = `CA_${randomUUID()}`;
      placed.push({ to, from, twiml, sid });
      return { sid };
    },
    async hangUp(sid) {
      hungUp.push(sid);
    },
    async getCall() {
      return { status: 'completed', durationSeconds: state.duration };
    },
  };
  return { provider, callerIds, labels, placed, hungUp, verifications, state };
}

let twilio: ReturnType<typeof fakeTwilio>;
let server: http.Server;
let base: string;

beforeAll(async () => {
  if (!connectPostgres(process.env.DATABASE_URL)) throw new Error('DATABASE_URL is not set');
  const app = express();
  app.use(express.json());
  app.use('/calls', callsRouter);
  app.use('/webhooks/twilio', webhooks);
  server = http.createServer(app);
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  // Phone calls are off for every country until its row says so (`lib/calls/gate.ts`).
  await getDb()
    .insert(callCountries)
    .values(
      ['ES', 'US'].map((country) => ({ country, pstnEnabled: true, provider: 'twilio' as const })),
    )
    .onConflictDoUpdate({
      target: callCountries.country,
      set: { pstnEnabled: true, provider: 'twilio' },
    });
  // A price for Twilio's routes, costed like the seeded LiveKit ones.
  for (const country of ['ES', 'US'])
    for (const destinationType of ['landline', 'mobile'] as const)
      await getDb()
        .insert(callRates)
        .values({
          kind: 'usage',
          provider: 'twilio',
          country,
          destinationType,
          retailEurMicros: 250_000,
          costVoiceModelUsdMicros: 80_000,
          costCarrierUsdMicros: 12_000,
          status: 'proposal',
          effectiveFrom: new Date('2026-01-01T00:00:00Z'),
        })
        .onConflictDoNothing();
});

afterAll(async () => {
  setPhoneProviderForTests(undefined);
  await new Promise((resolve) => server.close(resolve));
  await closePostgres();
});

beforeEach(async () => {
  H.voiceMode = true;
  H.balance = true;
  twilio = fakeTwilio();
  setPhoneProviderForTests(twilio.provider);
  await fund(H.balance);
});

const AGENT = aliaGemie()._id;
const FUNDED = 100_000;

/** The gemie's phone credit: one lot of 100,000 credits at EUR 4.99 per 1,000, or none. */
async function fund(funded: boolean): Promise<void> {
  const db = getDb();
  for (const table of [
    gemiePhoneHoldLots,
    gemiePhoneHolds,
    gemiePhoneLedger,
    gemiePhonePeriods,
    gemiePhoneLots,
  ])
    await db
      .delete(table)
      .where(
        table === gemiePhoneHoldLots
          ? sql`true`
          : eq((table as typeof gemiePhoneLots).agentId, AGENT),
      );
  if (funded)
    await addLot(db, {
      agentId: AGENT,
      ownerOxyUserId: 'owner',
      orderId: `order-${randomUUID()}`,
      credits: FUNDED,
      amountMinorUnits: 49_900,
      currency: 'eur',
      microsPerCredit: 4_990,
      ratesSnapshot: {},
      purchasedAt: new Date('2026-12-01T00:00:00Z'),
    });
}

const wallet = () => readBalance(getDb(), AGENT, new Date());

const person = () => `phone-person-${randomUUID()}`;
let next = 0;
/** A fresh Spanish mobile, so the per-number limits of one test never reach another. */
const mobile = () =>
  `+3461${String(1_000_000 + next++ + Math.floor(Math.random() * 8_000_000)).slice(-7)}`;

async function request(
  who: string | null,
  method: 'GET' | 'POST' | 'DELETE',
  path: string,
  body?: unknown,
  headers: Record<string, string> = {},
) {
  const response = await fetch(`${base}/calls${path}`, {
    method,
    headers: {
      ...(who ? { 'x-person': who } : {}),
      ...(body ? { 'content-type': 'application/json' } : {}),
      ...headers,
    },
    ...(body ? { body: JSON.stringify(body) } : {}),
  });
  return {
    status: response.status,
    body: (response.status === 204 ? null : await response.json()) as any,
  };
}

/** A callback as Twilio sends it, signed over the public URL. */
async function callback(path: string, params: Record<string, string>, signature?: string) {
  const response = await fetch(`${base}${path}`, {
    method: 'POST',
    headers: {
      'content-type': 'application/x-www-form-urlencoded',
      'x-twilio-signature': signature ?? twilioSignature(TOKEN, `${PUBLIC_URL}${path}`, params),
    },
    body: new URLSearchParams(params).toString(),
  });
  return response.status;
}

/** The person verifies a number, end to end. */
async function verify(user: string, phoneNumber = mobile()) {
  const started = await request(user, 'POST', '/caller-id', { phoneNumber });
  expect(started.status).toBe(201);
  const sid = `PN_${randomUUID()}`;
  twilio.callerIds.set(sid, phoneNumber);
  const path = new URL(twilio.verifications.at(-1)!.statusCallback).pathname;
  expect(await callback(path, { VerificationStatus: 'success', OutgoingCallerIdSid: sid })).toBe(
    204,
  );
  return { phoneNumber, sid };
}

const propose = (oxyUserId: string, to = mobile()) =>
  service.placeCall({
    oxyUserId,
    agent: aliaGemie(),
    channel: 'phone',
    purpose: 'Move the dinner booking to 9',
    to,
    language: 'es-ES',
  });

const approve = (user: string, id: string) => request(user, 'POST', `/${id}/approve`, {});

const stored = (id: string) =>
  getDb()
    .select()
    .from(calls)
    .where(eq(calls.id, id))
    .then((rows) => rows[0]!);

describe('verifying the number to call from', () => {
  it('shows the code, and the number counts only once Twilio says so', async () => {
    const user = person();
    const phoneNumber = mobile();
    expect((await request(user, 'GET', '/channels')).body.phone.status).toBe('caller_id_required');
    const started = await request(user, 'POST', '/caller-id', { phoneNumber });
    expect(started.body).toMatchObject({ validationCode: '123456', phoneNumber });
    expect((await request(user, 'GET', '/caller-id')).body.callerId).toMatchObject({
      phoneNumber: null,
      pendingPhoneNumber: phoneNumber,
    });
    await expect(propose(user)).rejects.toMatchObject({ code: 'caller_id_required' });
  });

  it('accepts only Twilio’s signature', async () => {
    const user = person();
    const phoneNumber = mobile();
    await request(user, 'POST', '/caller-id', { phoneNumber });
    const path = new URL(twilio.verifications.at(-1)!.statusCallback).pathname;
    const params = { VerificationStatus: 'failed' };
    expect(await callback(path, params, 'forged')).toBe(403);
    expect((await request(user, 'GET', '/caller-id')).body.callerId.pendingPhoneNumber).toBe(
      phoneNumber,
    );
    expect(await callback(path, params)).toBe(204);
    expect((await request(user, 'GET', '/caller-id')).body.callerId).toMatchObject({
      phoneNumber: null,
      pendingPhoneNumber: null,
    });
  });

  it('adopts a verification whose callback never came', async () => {
    const user = person();
    const phoneNumber = mobile();
    await request(user, 'POST', '/caller-id', { phoneNumber });
    twilio.callerIds.set('PN_late', phoneNumber);
    twilio.labels.set('PN_late', twilio.verifications.at(-1)!.label);
    expect((await request(user, 'GET', '/caller-id')).body.callerId.phoneNumber).toBe(phoneNumber);
  });

  it('never adopts a number verified any other way than by this attempt', async () => {
    const user = person();
    const phoneNumber = mobile();
    await request(user, 'POST', '/caller-id', { phoneNumber });
    // Added to the account by hand while this person's attempt was waiting.
    twilio.callerIds.set('PN_console', phoneNumber);
    expect((await request(user, 'GET', '/caller-id')).body.callerId.phoneNumber).toBeNull();
  });

  it('keeps a number to one person', async () => {
    const owner = person();
    const { phoneNumber } = await verify(owner);
    const other = await request(person(), 'POST', '/caller-id', { phoneNumber });
    expect([other.status, other.body.error.code]).toEqual([409, 'number_unavailable']);
    // One Twilio holds that nobody here verified is nobody's to take either.
    const orphan = mobile();
    twilio.callerIds.set('PN_manual', orphan);
    const taken = await request(person(), 'POST', '/caller-id', { phoneNumber: orphan });
    expect(taken.body.error.code).toBe('number_unavailable');
  });

  it('refuses numbers it would never ring, and limits how many it rings', async () => {
    const user = person();
    const premium = await request(user, 'POST', '/caller-id', { phoneNumber: '+34803123456' });
    expect([premium.status, premium.body.error.code]).toEqual([422, 'number_not_allowed']);
    for (let index = 0; index < 3; index++)
      expect((await request(user, 'POST', '/caller-id', { phoneNumber: mobile() })).status).toBe(
        201,
      );
    const fourth = await request(user, 'POST', '/caller-id', { phoneNumber: mobile() });
    expect([fourth.status, fourth.body.error.code]).toEqual([429, 'rate_limited']);
    expect(twilio.verifications).toHaveLength(3);
  });

  it('removes it from Twilio too, and nothing can be called from it afterwards', async () => {
    const user = person();
    const { sid } = await verify(user);
    const waiting = await propose(user);
    expect((await request(user, 'DELETE', '/caller-id')).status).toBe(204);
    expect(twilio.callerIds.has(sid)).toBe(false);
    expect((await approve(user, waiting.id)).body.error.code).toBe('caller_id_required');
    expect(
      await getDb().select().from(callCallerIds).where(eq(callCallerIds.oxyUserId, user)),
    ).toEqual([]);
  });
});

describe('a phone call is only ever a proposal until the person approves it', () => {
  it('writes a proposal and places nothing', async () => {
    const user = person();
    const { phoneNumber } = await verify(user);
    const call = await propose(user, '+34911234567');
    expect(call).toMatchObject({
      status: 'proposed',
      channel: 'phone',
      toNumber: '+34911234567',
      fromNumber: phoneNumber,
    });
    expect(twilio.placed).toEqual([]);
    expect((await wallet()).held).toBe(0);
  });

  it.each([
    ['+34803123456', 'number_not_allowed'],
    ['112', 'emergency_number_not_supported'],
    ['+34 061', 'emergency_number_not_supported'],
    ['911', 'emergency_number_not_supported'],
  ])('refuses to propose %s, and records the refusal', async (to, code) => {
    const user = person();
    await verify(user);
    await expect(propose(user, to)).rejects.toMatchObject({ code });
    const events = await getDb()
      .select()
      .from(callAuditEvents)
      .where(eq(callAuditEvents.oxyUserId, user));
    expect(events.at(-1)).toMatchObject({ event: 'call.refused', detail: code, toNumber: to });
  });

  it('is approved only by its person’s own session', async () => {
    const user = person();
    await verify(user);
    const call = await propose(user);
    expect((await approve(person(), call.id)).status).toBe(404);
    const service_ = await request(user, 'POST', `/${call.id}/approve`, {}, { 'x-service': '1' });
    expect(service_.status).toBe(403);
    expect(twilio.placed).toEqual([]);
  });

  it('places it from the verified number once, holding the longest call’s credits', async () => {
    const user = person();
    const { phoneNumber } = await verify(user);
    const call = await propose(user);
    const [first, second] = await Promise.all([approve(user, call.id), approve(user, call.id)]);
    expect([first.status, second.status].sort()).toEqual([200, 409]);
    expect(twilio.placed).toMatchObject([{ to: call.toNumber, from: phoneNumber }]);
    expect(twilio.placed[0]!.twiml).toContain('wss://api.gemies.test/webhooks/twilio/media');
    expect(twilio.placed[0]!.twiml).toContain(twilio.provider.mediaToken(call.id));
    // One call, one hold: the attempt that lost took none.
    const { held, credits } = await wallet();
    expect(held).toBeGreaterThan(0);
    expect(held + credits).toBe(FUNDED);
    const holds = await getDb()
      .select()
      .from(gemiePhoneHolds)
      .where(eq(gemiePhoneHolds.agentId, AGENT));
    expect(holds).toMatchObject([{ callId: call.id, status: 'held' }]);
  });

  it('cannot be approved after it expired', async () => {
    const user = person();
    await verify(user);
    const call = await propose(user);
    await getDb()
      .update(calls)
      .set({ proposalExpiresAt: sql`now() - interval '1 second'` })
      .where(eq(calls.id, call.id));
    expect((await approve(user, call.id)).body.error.code).toBe('not_pending');
    await sweepCalls();
    expect(await stored(call.id)).toMatchObject({ status: 'expired', endReason: 'expired' });
    expect(twilio.placed).toEqual([]);
  });

  it('is turned down by the person, or cancelled by the gemie', async () => {
    const user = person();
    await verify(user);
    const declined = await propose(user);
    expect((await request(user, 'POST', `/${declined.id}/decline`)).body.call.status).toBe(
      'declined',
    );
    const cancelled = await propose(user);
    expect(await service.hangUpCall(cancelled, 'gemie')).toMatchObject({
      status: 'ended',
      endReason: 'cancelled',
    });
    expect(twilio.placed).toEqual([]);
  });

  it('checks the number, the plan, the price and the balance again at approval', async () => {
    const user = person();
    const { sid } = await verify(user);
    const call = await propose(user);

    H.voiceMode = false;
    expect((await approve(user, call.id)).body.error.code).toBe('voice_plan_required');
    H.voiceMode = true;
    // No price for the route, or a price that would not cover its cost: nothing is sold.
    await getDb()
      .update(callRates)
      .set({ retailEurMicros: 150_000 })
      .where(eq(callRates.provider, 'twilio'));
    expect((await approve(user, call.id)).body.error.code).toBe('rate_not_available');
    await getDb()
      .update(callRates)
      .set({ retailEurMicros: 250_000 })
      .where(eq(callRates.provider, 'twilio'));
    await fund(false);
    expect((await approve(user, call.id)).body.error.code).toBe('phone_credit_required');
    await fund(true);
    // The verified caller ID was removed at Twilio.
    twilio.callerIds.delete(sid);
    expect((await approve(user, call.id)).body.error.code).toBe('caller_id_required');
    expect(twilio.placed).toEqual([]);
  });

  it('allows one live call per person, and a few to one number a day', async () => {
    const user = person();
    await verify(user);
    const to = mobile();
    const first = await propose(user, to);
    const second = await propose(user, to);
    expect((await approve(user, first.id)).status).toBe(200);
    expect((await approve(user, second.id)).body.error.code).toBe('call_in_progress');
    await service.hangUpCall(await stored(first.id), 'person');

    for (let index = 0; index < 2; index++) {
      const call = await propose(user, to);
      expect((await approve(user, call.id)).status).toBe(200);
      await service.hangUpCall(await stored(call.id), 'person');
    }
    const fourth = await propose(user, to);
    expect((await approve(user, fourth.id)).body.error.code).toBe('rate_limited');
    expect(twilio.placed).toHaveLength(3);
  });

  it('can be approved again when the first approval was turned away', async () => {
    const user = person();
    await verify(user);
    const first = await propose(user, mobile());
    const second = await propose(user, mobile());
    expect((await approve(user, first.id)).status).toBe(200);
    // Another call is live: the second approval is refused and its hold given back…
    expect((await approve(user, second.id)).body.error.code).toBe('call_in_progress');
    expect(await wallet()).toMatchObject({ held: expect.any(Number) });
    await service.hangUpCall(await stored(first.id), 'person');
    // …and the same proposal can be approved once the line is free.
    expect((await approve(user, second.id)).status).toBe(200);
  });

  it('refunds and fails a call Twilio would not place', async () => {
    const user = person();
    await verify(user);
    const call = await propose(user);
    twilio.state.refuseCalls = true;
    expect((await approve(user, call.id)).body.error.code).toBe('provider_error');
    expect(await stored(call.id)).toMatchObject({ status: 'failed' });
    expect(await wallet()).toMatchObject({ held: 0, credits: FUNDED });
  });
});

describe('a country that requires the number’s own opt-in', () => {
  const US_NUMBER = '+16502530000';
  const requireConsent = (required: boolean) =>
    getDb()
      .update(callCountries)
      .set({ requiresOutboundConsent: required })
      .where(eq(callCountries.country, 'US'));
  const optIn = () =>
    getDb()
      .insert(callConsents)
      .values({
        destinationNumber: US_NUMBER,
        agentId: AGENT,
        ownerOxyUserId: 'owner',
        source: 'inbound_call',
        grantedAt: new Date(),
        evidence: {
          kind: 'inbound_call',
          callId: 'call_x',
          provider: 'twilio',
          attestation: 'none',
        },
      });

  it('refuses to propose a call without it, allows it with it, and refuses it again once revoked', async () => {
    await requireConsent(true);
    await getDb().delete(callConsents).where(eq(callConsents.destinationNumber, US_NUMBER));
    try {
      const user = person();
      await verify(user);
      await expect(propose(user, US_NUMBER)).rejects.toMatchObject({ code: 'consent_required' });
      await optIn();
      const call = await propose(user, US_NUMBER);
      expect(call).toMatchObject({ status: 'proposed', toNumber: US_NUMBER });
      // Revoked between the proposal and the person's approval: refused, and nothing is placed.
      await getDb()
        .update(callConsents)
        .set({ revokedAt: new Date(), revokedReason: 'test' })
        .where(eq(callConsents.destinationNumber, US_NUMBER));
      expect((await approve(user, call.id)).body.error.code).toBe('consent_required');
      expect(twilio.placed).toEqual([]);
      expect(await wallet()).toMatchObject({ held: 0 });
    } finally {
      await requireConsent(false);
      await getDb().delete(callConsents).where(eq(callConsents.destinationNumber, US_NUMBER));
    }
  });

  it('asks nothing of Spain, where the flag is off', async () => {
    const user = person();
    await verify(user);
    await expect(propose(user, mobile())).resolves.toMatchObject({ status: 'proposed' });
  });
});

describe('what Twilio reports', () => {
  async function placedCall() {
    const user = person();
    await verify(user);
    const call = await propose(user);
    await approve(user, call.id);
    return { user, call: await stored(call.id) };
  }

  it('ends the call and settles whole minutes once, with an audit trail', async () => {
    const { call } = await placedCall();
    const path = `/webhooks/twilio/status/${call.id}`;
    const params = {
      CallSid: call.providerCallSid!,
      CallStatus: 'completed',
      CallDuration: '61',
    };
    expect(await callback(path, params)).toBe(204);
    expect(await callback(path, params)).toBe(204);
    expect(await stored(call.id)).toMatchObject({ status: 'ended', endReason: 'remote_hangup' });
    // 61 seconds at EUR 0.25 a minute (EUR 0.254167), at EUR 0.00499 a credit: 51 credits, once.
    expect((await stored(call.id)).creditsCharged).toBe(51);
    expect(await wallet()).toMatchObject({ held: 0, credits: FUNDED - 51 });
    const trail = await listCallAuditEvents(getDb(), call.id);
    expect(trail.map((event) => event.event)).toEqual(
      expect.arrayContaining([
        'call.proposed',
        'call.approved',
        'call.placed',
        'call.provider_status',
        'call.ended',
        'call.billed',
      ]),
    );
    expect(trail.find((event) => event.event === 'call.billed')).toMatchObject({
      durationSeconds: 61,
      priceUsd: 0.04,
    });
  });

  it.each([
    ['busy', 'declined', 'busy'],
    ['no-answer', 'missed', 'missed'],
    ['failed', 'failed', 'error'],
  ])('reads %s, and refunds a call that never connected', async (status, ended, reason) => {
    const { call } = await placedCall();
    await callback(`/webhooks/twilio/status/${call.id}`, {
      CallSid: call.providerCallSid!,
      CallStatus: status,
    });
    expect(await stored(call.id)).toMatchObject({ status: ended, endReason: reason });
    expect(await wallet()).toMatchObject({ held: 0, credits: FUNDED });
  });

  it('refuses a forged report, and one about another call', async () => {
    const { call } = await placedCall();
    const path = `/webhooks/twilio/status/${call.id}`;
    const params = { CallSid: call.providerCallSid!, CallStatus: 'completed' };
    expect(await callback(path, params, 'forged')).toBe(403);
    expect(await callback(path, { ...params, CallSid: 'CA_other' })).toBe(404);
    expect(await stored(call.id)).toMatchObject({ status: 'ringing' });
  });

  it('reads back a call whose report never came', async () => {
    const { call } = await placedCall();
    twilio.state.duration = 30;
    await getDb()
      .update(calls)
      .set({ ringExpiresAt: sql`now() - interval '5 minutes'` })
      .where(eq(calls.id, call.id));
    await sweepCalls();
    expect(await stored(call.id)).toMatchObject({ status: 'ended' });
    // 30 seconds at EUR 0.25 a minute: 26 credits.
    expect(await wallet()).toMatchObject({ held: 0, credits: FUNDED - 26 });
  });

  it('takes the line down when it was hung up while still being dialled', async () => {
    const user = person();
    await verify(user);
    const call = await propose(user);
    const place = twilio.provider.createCall;
    twilio.provider.createCall = async (input) => {
      await service.hangUpCall(await stored(call.id), 'person');
      return place(input);
    };
    await approve(user, call.id);
    expect(twilio.hungUp).toEqual([twilio.placed[0]!.sid]);
  });

  it('hangs the line up when the person asks', async () => {
    const { user, call } = await placedCall();
    const hung = await request(user, 'POST', `/${call.id}/hangup`);
    expect(hung.body.call).toMatchObject({ status: 'ended', endReason: 'user_hangup' });
    expect(twilio.hungUp).toEqual([call.providerCallSid]);
  });
});

describe('without Twilio credentials', () => {
  it('fails closed everywhere, and the app channel still works', async () => {
    setPhoneProviderForTests(null);
    const user = person();
    expect((await request(user, 'GET', '/channels')).body).toMatchObject({
      app: { status: 'available' },
      phone: { status: 'not_configured', phoneNumber: null },
    });
    expect((await request(user, 'GET', '/caller-id')).body.callerId.configured).toBe(false);
    const started = await request(user, 'POST', '/caller-id', { phoneNumber: mobile() });
    expect([started.status, started.body.error.code]).toEqual([503, 'not_configured']);
    await expect(propose(user)).rejects.toMatchObject({ code: 'not_configured' });
    expect(await callback('/webhooks/twilio/status/call_x', { CallStatus: 'completed' })).toBe(503);
    expect(
      await service.placeCall({
        oxyUserId: user,
        agent: aliaGemie(),
        channel: 'app',
        purpose: 'x',
      }),
    ).toMatchObject({ status: 'ringing' });
  });
});

// Last: it spends the address's allowance for refused requests.
describe('a flood of forged callbacks', () => {
  it('is cut off, while genuine ones were never counted', async () => {
    const user = person();
    await verify(user);
    // Far more genuine callbacks than the allowance for refused ones.
    for (let index = 0; index < 40; index++)
      expect(
        await callback('/webhooks/twilio/caller-id/none', { VerificationStatus: 'failed' }),
      ).toBe(204);
    const answers: number[] = [];
    for (let index = 0; index < 40; index++)
      answers.push(await callback('/webhooks/twilio/status/call_x', {}, 'forged'));
    expect(answers[0]).toBe(403);
    expect(answers.at(-1)).toBe(429);
  });
});
