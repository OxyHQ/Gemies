/**
 * Consent to be called, against a real database (docs/calls-api.md, "Consent to be called"): the
 * gate on an outbound call, the two ways a recipient opts in, revocation, and a spoken "stop".
 */

import { randomUUID } from 'node:crypto';
import { readFileSync } from 'node:fs';
import http from 'node:http';
import type { AddressInfo } from 'node:net';
import { fileURLToPath } from 'node:url';
import { eq } from 'drizzle-orm';
import express from 'express';
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('../../logger.js', () => {
  const quiet = { info: vi.fn(), warn: vi.fn(), error: vi.fn(), debug: vi.fn() };
  return { log: new Proxy({}, { get: () => quiet }) };
});

const OWNER = `owner-${randomUUID()}`;
const RECIPIENT = `person-${randomUUID()}`;
const AGENT = `agent-${randomUUID()}`;
const OTHER_AGENT = `agent-${randomUUID()}`;
vi.mock('../../../db/agents/agentRepository.js', async (original) => ({
  ...(await original<typeof import('../../../db/agents/agentRepository.js')>()),
  findAgentById: vi.fn(async (_db: unknown, id: string) =>
    [AGENT, OTHER_AGENT].includes(id)
      ? { id, ownerOxyAccountId: OWNER, author: OWNER, memoryStore: 'gemie' }
      : null,
  ),
}));
vi.mock('../ownership.js', () => ({
  ownsGemie: vi.fn(
    async (user: string, gemie: string) => user === OWNER && [AGENT, OTHER_AGENT].includes(gemie),
  ),
}));
vi.mock('../../plan-access.js', () => ({
  getUserEntitlements: vi.fn(async () => ({ features: {} })),
}));
vi.mock('../../oxy.js', () => ({ oxy: { users: { get: vi.fn(async () => null) } } }));
vi.mock('../../kaana/transport.js', () => ({ getKaanaClient: () => null }));
vi.mock('../../agent-account.js', () => ({
  loadUnattendedTurnAgent: vi.fn(async () => ({
    kind: 'agent',
    agent: { _id: AGENT, name: 'Pepe', reach: 'grants', memoryStore: 'gemie' },
  })),
}));
vi.mock('../events.js', async (original) => ({
  ...(await original<typeof import('../events.js')>()),
  publishCall: vi.fn(async () => undefined),
}));
vi.mock('../../../middleware/auth.js', () => ({
  authenticateToken: (req: any, res: any, next: () => void) => {
    const user = req.header('x-person');
    if (!user) return res.status(401).json({ error: 'Unauthorized' });
    req.user = { id: user };
    next();
  },
}));

const { closePostgres, connectPostgres, getDb } = await import('../../../db/index.js');
const T = await import('../../../db/schema/calls.js');
const C = await import('../consent.js');
const R = await import('../../../db/calls/consentRepository.js');
const { admitInbound } = await import('../inbound.js');
const { phoneEnvironment } = await import('../phone-session.js');
const { setSmsSenderForTests } = await import('../sms.js');
const callsRouter = (await import('../../../routes/calls.js')).default;

const US = '+14155550142';
const US2 = '+14155550143';
const ES = '+34612345678';

const sms = (() => {
  const sent: string[] = [];
  return {
    sent,
    sender: { send: async (_to: string, text: string) => void sent.push(text) },
    code: () => /(\d{6})/.exec(sent.at(-1) ?? '')?.[1] ?? '',
  };
})();

let server: http.Server;
let base: string;
const api = async (method: string, path: string, who: string, body?: object) => {
  const response = await fetch(`${base}/calls${path}`, {
    method,
    headers: { 'content-type': 'application/json', 'x-person': who },
    ...(body ? { body: JSON.stringify(body) } : {}),
  });
  const text = await response.text();
  return { status: response.status, body: text ? JSON.parse(text) : {} };
};

async function wipe() {
  const db = getDb();
  await db.delete(T.callConsents).where(eq(T.callConsents.ownerOxyUserId, OWNER));
  await db.delete(T.phoneChallenges).where(eq(T.phoneChallenges.agentId, AGENT));
  await db.delete(T.calls).where(eq(T.calls.oxyUserId, OWNER));
  await db.delete(T.callCallerIds).where(eq(T.callCallerIds.oxyUserId, RECIPIENT));
  await db.delete(T.gemieCallNumbers).where(eq(T.gemieCallNumbers.agentId, AGENT));
}

beforeAll(async () => {
  if (!connectPostgres(process.env.DATABASE_URL)) throw new Error('DATABASE_URL is not set');
  const app = express();
  app.use(express.json());
  app.use('/calls', callsRouter);
  server = http.createServer(app);
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
});
beforeEach(async () => {
  await wipe();
  sms.sent.length = 0;
  setSmsSenderForTests(sms.sender);
});
afterAll(async () => {
  setSmsSenderForTests(undefined);
  await wipe();
  await new Promise((resolve) => server.close(resolve));
  await closePostgres();
});

describe('the seeds', () => {
  it('require consent in the United States only, and switch nothing on', async () => {
    const migration = readFileSync(
      fileURLToPath(new URL('../../../../drizzle/0207_outbound_consent.sql', import.meta.url)),
      'utf8',
    );
    expect(migration).toMatch(/"requires_outbound_consent" = true[^;]*WHERE "country" = 'US'/);
    expect(migration).not.toMatch(/"pstn_enabled"/);
    expect(migration).toMatch(/"requires_outbound_consent" boolean DEFAULT false NOT NULL/);
    // The earlier seeds still say off everywhere.
    const seeds = readFileSync(
      fileURLToPath(new URL('../../../../drizzle/0205_gemie_phone_billing.sql', import.meta.url)),
      'utf8',
    );
    for (const match of seeds.matchAll(/\('(US|ES|MX)', (true|false),/g))
      expect(match[2]).toBe('false');
  });
});

describe('the gate on an outbound call', () => {
  const countries = async (flags: Record<string, boolean>) => {
    for (const [country, required] of Object.entries(flags))
      await getDb()
        .insert(T.callCountries)
        .values({ country, requiresOutboundConsent: required })
        .onConflictDoUpdate({
          target: T.callCountries.country,
          set: { requiresOutboundConsent: required },
        });
  };

  it('refuses a number in a country that requires consent, with a reason a person can read', async () => {
    await countries({ XQ: true });
    await expect(C.assertOutboundConsent(AGENT, US, 'XQ')).rejects.toMatchObject({
      code: 'consent_required',
      message: 'This number has not agreed to receive a call from this gemie.',
    });
  });

  it('lets it through with an active consent, for that gemie only', async () => {
    await countries({ XQ: true });
    await C.grantInboundCallConsent({
      id: 'call_1',
      agentId: AGENT,
      fromNumber: US,
      provider: 'livekit',
      callerAttestation: 'A',
    });
    await expect(C.assertOutboundConsent(AGENT, US, 'XQ')).resolves.toBeUndefined();
    // Another gemie of the same owner, and another number, are not covered.
    await expect(C.assertOutboundConsent(OTHER_AGENT, US, 'XQ')).rejects.toMatchObject({
      code: 'consent_required',
    });
    await expect(C.assertOutboundConsent(AGENT, US2, 'XQ')).rejects.toMatchObject({
      code: 'consent_required',
    });
  });

  it('asks for nothing in a country that does not require it', async () => {
    await countries({ XR: false, XS: false });
    await expect(C.assertOutboundConsent(AGENT, ES, 'XR')).resolves.toBeUndefined();
    await expect(C.assertOutboundConsent(AGENT, '+525512345678', 'XS')).resolves.toBeUndefined();
    // A country with no row is not one that requires it.
    await expect(C.assertOutboundConsent(AGENT, '+33612345678', 'XT')).resolves.toBeUndefined();
  });

  it('holds when the country is switched on: the switch never bypasses it', async () => {
    await countries({ XQ: true });
    await getDb()
      .update(T.callCountries)
      .set({ pstnEnabled: true })
      .where(eq(T.callCountries.country, 'XQ'));
    try {
      await expect(C.assertOutboundConsent(AGENT, US, 'XQ')).rejects.toMatchObject({
        code: 'consent_required',
      });
    } finally {
      await getDb()
        .update(T.callCountries)
        .set({ pstnEnabled: false })
        .where(eq(T.callCountries.country, 'XQ'));
    }
  });

  it('is applied by the outbound path itself, on a proposal and again on approval', async () => {
    const source = readFileSync(
      fileURLToPath(new URL('../phone-channel.ts', import.meta.url)),
      'utf8',
    );
    expect(source.match(/assertOutboundConsent\(/g)).toHaveLength(2);
  });
});

describe('how a recipient opts in', () => {
  it('by calling the gemie first: a row with the call as its evidence, once', async () => {
    await C.grantInboundCallConsent({
      id: 'call_a',
      agentId: AGENT,
      fromNumber: US,
      provider: 'twilio',
      callerAttestation: 'B',
    });
    await C.grantInboundCallConsent({
      id: 'call_b',
      agentId: AGENT,
      fromNumber: US,
      provider: 'twilio',
      callerAttestation: 'B',
    });
    const rows = await R.listConsentsOfNumber(getDb(), US);
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({
      source: 'inbound_call',
      agentId: AGENT,
      ownerOxyUserId: OWNER,
      evidence: { kind: 'inbound_call', callId: 'call_a', provider: 'twilio', attestation: 'B' },
      revokedAt: null,
    });
    // A withheld caller ID opts in nobody.
    await C.grantInboundCallConsent({
      id: 'call_c',
      agentId: AGENT,
      fromNumber: null,
      provider: 'twilio',
      callerAttestation: 'none',
    });
    expect(await R.listConsentsOfOwner(getDb(), OWNER)).toHaveLength(1);
  });

  it('every admitted inbound call records it', async () => {
    const source = readFileSync(fileURLToPath(new URL('../inbound.ts', import.meta.url)), 'utf8');
    expect(source).toContain('grantInboundCallConsent(call)');
    expect(admitInbound).toBeTypeOf('function');
  });

  it('by confirming in the app, for the number the person verified as theirs', async () => {
    await getDb()
      .insert(T.callCallerIds)
      .values({ oxyUserId: RECIPIENT, phoneNumber: US, verifiedAt: new Date() });
    const done = await api('POST', `/consents/${AGENT}/confirm`, RECIPIENT);
    expect(done.status).toBe(201);
    expect(done.body.consent).toMatchObject({
      destinationNumber: US,
      gemieId: AGENT,
      source: 'app_confirm',
      revokedAt: null,
    });
    const [row] = await R.listConsentsOfNumber(getDb(), US);
    expect(row!.evidence).toEqual({
      kind: 'app_confirm',
      accountId: RECIPIENT,
      via: 'verified_caller_id',
    });
    await expect(C.assertOutboundConsent(AGENT, US, 'XQ')).resolves.toBeUndefined();
  });

  it('by confirming in the app with a code texted to the number', async () => {
    await getDb()
      .insert(T.callCountries)
      .values({ country: 'XQ', requiresOutboundConsent: true })
      .onConflictDoUpdate({
        target: T.callCountries.country,
        set: { requiresOutboundConsent: true },
      });
    const started = await api('POST', `/consents/${AGENT}/code`, RECIPIENT, { phoneNumber: US2 });
    expect(started.status).toBe(201);
    expect(
      (
        await api('POST', `/consents/${AGENT}/code/confirm`, RECIPIENT, {
          challengeId: started.body.challengeId,
          code: '000000',
        })
      ).status,
    ).toBe(400);
    const done = await api('POST', `/consents/${AGENT}/code/confirm`, RECIPIENT, {
      challengeId: started.body.challengeId,
      code: sms.code(),
    });
    expect(done.status).toBe(201);
    expect((await R.listConsentsOfNumber(getDb(), US2))[0]!.evidence).toMatchObject({
      via: 'sms_code',
      accountId: RECIPIENT,
    });
    // Somebody else cannot use the recipient's code.
    const again = await api('POST', `/consents/${AGENT}/code`, RECIPIENT, { phoneNumber: US });
    expect(
      (
        await api('POST', `/consents/${AGENT}/code/confirm`, OWNER, {
          challengeId: again.body.challengeId,
          code: sms.code(),
        })
      ).status,
    ).toBe(400);
  });

  it('is not_configured by code without a text sender, and caller_id_required without a verified number', async () => {
    setSmsSenderForTests(null);
    expect(
      (await api('POST', `/consents/${AGENT}/code`, RECIPIENT, { phoneNumber: US })).status,
    ).toBe(503);
    expect((await api('POST', `/consents/${AGENT}/confirm`, RECIPIENT)).status).toBe(409);
    expect(await R.listConsentsOfNumber(getDb(), US)).toEqual([]);
  });

  it('cannot be invented for a third party: the owner has no way to name a number', async () => {
    // The owner confirming grants nothing for anybody else's number: with no verified number it is refused.
    expect((await api('POST', `/consents/${AGENT}/confirm`, OWNER)).status).toBe(409);
    // A number in the body is refused rather than ignored.
    await getDb()
      .insert(T.callCallerIds)
      .values({ oxyUserId: RECIPIENT, phoneNumber: US, verifiedAt: new Date() });
    expect(
      (await api('POST', `/consents/${AGENT}/confirm`, RECIPIENT, { phoneNumber: US2 })).status,
    ).toBe(400);
    expect(await R.listConsentsOfNumber(getDb(), US2)).toEqual([]);
    // The owner reads consents; there is no route that writes one for them.
    expect((await api('GET', `/consents`, OWNER)).status).toBe(200);
    const routes = readFileSync(
      fileURLToPath(new URL('../../../routes/calls.ts', import.meta.url)),
      'utf8',
    );
    expect(routes).not.toMatch(/router\.(post|put)\(\s*'\/consents\/:gemieId'/);
  });
});

describe('withdrawing it', () => {
  async function opted(number = US) {
    await C.grantInboundCallConsent({
      id: `call_${randomUUID()}`,
      agentId: AGENT,
      fromNumber: number,
      provider: 'livekit',
      callerAttestation: 'A',
    });
    return (await R.findActiveConsent(getDb(), number, AGENT))!;
  }

  it('is immediate, and a revoked consent is never used', async () => {
    await getDb()
      .insert(T.callCountries)
      .values({ country: 'XQ', requiresOutboundConsent: true })
      .onConflictDoUpdate({
        target: T.callCountries.country,
        set: { requiresOutboundConsent: true },
      });
    const consent = await opted();
    await expect(C.assertOutboundConsent(AGENT, US, 'XQ')).resolves.toBeUndefined();
    await getDb()
      .insert(T.callCallerIds)
      .values({ oxyUserId: RECIPIENT, phoneNumber: US, verifiedAt: new Date() });
    expect((await api('DELETE', `/consents/${consent.id}`, RECIPIENT)).status).toBe(204);
    await expect(C.assertOutboundConsent(AGENT, US, 'XQ')).rejects.toMatchObject({
      code: 'consent_required',
    });
    const [row] = await R.listConsentsOfNumber(getDb(), US);
    expect(row).toMatchObject({ revokedReason: 'revoked_by_recipient' });
    expect(row!.revokedAt).not.toBeNull();
  });

  it('can be done by the gemie’s owner, but by nobody else', async () => {
    const consent = await opted();
    expect(
      (await api('DELETE', `/consents/${consent.id}`, `stranger-${randomUUID()}`)).status,
    ).toBe(404);
    expect((await api('DELETE', `/consents/${consent.id}`, OWNER)).status).toBe(204);
    expect((await R.findConsent(getDb(), consent.id))!.revokedReason).toBe('revoked_by_owner');
  });

  it('is followed by a new opt-in as a new row, and the old one stays on record', async () => {
    const first = await opted();
    await R.revokeConsents(getDb(), { id: first.id, reason: 'test' });
    expect(await R.findActiveConsent(getDb(), US, AGENT)).toBeNull();
    const second = await opted();
    expect(second.id).not.toBe(first.id);
    expect(
      (await R.listConsentsOfNumber(getDb(), US)).map((row) => row.revokedAt === null),
    ).toEqual([true, false]);
  });

  it('is done by a spoken stop, at once, for every gemie of the owner, and the call hangs up', async () => {
    await opted();
    await C.grantInboundCallConsent({
      id: 'call_x',
      agentId: OTHER_AGENT,
      fromNumber: US,
      provider: 'livekit',
      callerAttestation: 'A',
    });
    await C.grantInboundCallConsent({
      id: 'call_y',
      agentId: AGENT,
      fromNumber: US2,
      provider: 'livekit',
      callerAttestation: 'A',
    });
    const callId = `call_${randomUUID()}`;
    const [call] = await getDb()
      .insert(T.calls)
      .values({
        id: callId,
        agentId: AGENT,
        oxyUserId: OWNER,
        channel: 'own_number',
        direction: 'outbound',
        status: 'active',
        toNumber: US,
        fromNumber: '+14155559000',
        language: 'en-US',
        purpose: 'x',
        provider: 'livekit',
      })
      .returning();
    const env = phoneEnvironment(call!);
    await env.prefetch({} as never);
    const hangUp = vi.fn();
    await env.buildTurn({
      linkedAgent: { _id: AGENT, name: 'Pepe', reach: 'grants' },
      oxyUser: null,
      userMemory: null,
      language: 'en-US',
      hangUp,
    } as never);
    await env.gemieCalls.record(callId, [{ id: 'm1', speaker: 'user', text: 'Hello?' }]);
    expect(hangUp).not.toHaveBeenCalled();
    expect(await R.findActiveConsent(getDb(), US, AGENT)).not.toBeNull();
    await env.gemieCalls.record(callId, [{ id: 'm2', speaker: 'user', text: 'No me llames más.' }]);
    // Immediately: both gemies of the owner lose this number's consent, nobody else's.
    expect(await R.findActiveConsent(getDb(), US, AGENT)).toBeNull();
    expect(await R.findActiveConsent(getDb(), US, OTHER_AGENT)).toBeNull();
    expect(await R.findActiveConsent(getDb(), US2, AGENT)).not.toBeNull();
    expect((await R.listConsentsOfNumber(getDb(), US))[0]!.revokedReason).toBe(
      `stop_request:${callId}`,
    );
    expect(hangUp).toHaveBeenCalledOnce();
  });

  it('is done by "stop" and "do not call", on an inbound call too', async () => {
    for (const words of ['Stop', 'Please do not call me again']) {
      await wipe();
      await opted();
      const callId = `call_${randomUUID()}`;
      const [call] = await getDb()
        .insert(T.calls)
        .values({
          id: callId,
          agentId: AGENT,
          oxyUserId: OWNER,
          channel: 'own_number',
          direction: 'inbound',
          status: 'active',
          fromNumber: US,
          toNumber: '+14155559000',
          language: 'en-US',
          provider: 'livekit',
        })
        .returning();
      const env = phoneEnvironment(call!);
      await env.prefetch({} as never);
      await env.gemieCalls.record(callId, [{ id: 'm', speaker: 'user', text: words }]);
      expect(await R.findActiveConsent(getDb(), US, AGENT)).toBeNull();
    }
  });

  it('is not triggered by what the gemie itself says', async () => {
    await opted();
    const callId = `call_${randomUUID()}`;
    const [call] = await getDb()
      .insert(T.calls)
      .values({
        id: callId,
        agentId: AGENT,
        oxyUserId: OWNER,
        channel: 'own_number',
        direction: 'outbound',
        status: 'active',
        toNumber: US,
        fromNumber: '+14155559000',
        language: 'en-US',
        purpose: 'x',
        provider: 'livekit',
      })
      .returning();
    const env = phoneEnvironment(call!);
    await env.prefetch({} as never);
    await env.gemieCalls.record(callId, [
      { id: 'm', speaker: 'gemie', text: 'I will not call again, goodbye. Stop.' },
    ]);
    expect(await R.findActiveConsent(getDb(), US, AGENT)).not.toBeNull();
  });
});
