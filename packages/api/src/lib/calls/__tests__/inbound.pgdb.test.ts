/**
 * Inbound calls to a gemie's own number (docs/calls-api.md, "Inbound calls"), against a real
 * database: who is let in and what the abuse limits do. Anyone may call. The caller ID matching the
 * owner's verified number is a hint kept for the record: it changes nothing the gemie knows or does
 * (`inbound-session.test.ts`).
 */

import { randomUUID } from 'node:crypto';
import { eq, sql } from 'drizzle-orm';
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('../../logger.js', () => {
  const quiet = { info: vi.fn(), warn: vi.fn(), error: vi.fn(), debug: vi.fn() };
  return { log: new Proxy({}, { get: () => quiet }) };
});

vi.mock('../../plan-access.js', () => ({
  getUserEntitlements: vi.fn(async () => ({ features: {} })),
}));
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
  attachAgentIdentity: vi.fn(async (record: { id: string }) => ({
    _id: record.id,
    id: record.id,
    name: 'Pepe',
    handle: 'pepe',
  })),
}));
vi.mock('../conversation.js', () => ({ callConversation: vi.fn(async () => 'conv-1') }));
vi.mock('../events.js', async (original) => ({
  ...(await original<typeof import('../events.js')>()),
  publishCall: vi.fn(async () => undefined),
}));

const { closePostgres, connectPostgres, getDb } = await import('../../../db/index.js');
const {
  calls,
  callCallerIds,
  callRates,
  callCountries,
  gemieCallNumbers,
  gemiePhoneHoldLots,
  gemiePhoneHolds,
  gemiePhoneLedger,
  gemiePhoneLots,
  gemiePhonePeriods,
} = await import('../../../db/schema/calls.js');
const { admitInbound, languageOfCaller } = await import('../inbound.js');

const NUMBER = `+4420718${String(10000 + Math.floor(Math.random() * 89999))}`;
const STRANGER = '+14155550101';
const OWNERS_PHONE = '+14155550199';
let sid = 0;
const input = (callerNumber: string | null = STRANGER) => ({
  provider: 'livekit' as const,
  providerCallId: `room-${randomUUID()}-${sid++}`,
  calledNumber: NUMBER,
  callerNumber,
});

async function country(enabled: boolean) {
  await getDb()
    .insert(callCountries)
    .values({ country: 'GB', pstnEnabled: enabled })
    .onConflictDoUpdate({ target: callCountries.country, set: { pstnEnabled: enabled } });
}

async function fundGemie(): Promise<void> {
  await getDb()
    .insert(gemiePhoneLots)
    .values({
      agentId: AGENT,
      ownerOxyUserId: OWNER,
      orderId: `order-${randomUUID()}`,
      credits: 100_000,
      remaining: 100_000,
      microsPerCredit: 4_990,
      amountMinorUnits: 49_900,
      ratesSnapshot: {},
      purchasedAt: new Date('2026-12-01T00:00:00Z'),
    });
}

beforeAll(async () => {
  if (!connectPostgres(process.env.DATABASE_URL)) throw new Error('DATABASE_URL is not set');
  await getDb()
    .insert(gemieCallNumbers)
    .values({ agentId: AGENT, phoneNumber: NUMBER, providerSid: 'sid' });
  await getDb()
    .insert(callCallerIds)
    .values({ oxyUserId: OWNER, phoneNumber: OWNERS_PHONE, verifiedAt: new Date() });
  await fundGemie();
  // A price for the route, and a country of this file's own: other files switch US and ES on and off.
  await getDb()
    .insert(callRates)
    .values({
      kind: 'usage',
      provider: 'livekit',
      country: 'GB',
      destinationType: 'inbound',
      retailEurMicros: 250_000,
      costVoiceModelUsdMicros: 80_000,
      costCarrierUsdMicros: 5_000,
      status: 'proposal',
      effectiveFrom: new Date('2026-01-01T00:00:00Z'),
    })
    .onConflictDoNothing();
});

beforeEach(async () => {
  await getDb().delete(calls).where(eq(calls.agentId, AGENT));
  // Holds of calls that no longer exist: give the credit back so every test starts funded.
  await getDb()
    .delete(gemiePhoneHoldLots)
    .where(
      sql`${gemiePhoneHoldLots.holdId} in (select id from gemie_phone_holds where agent_id = ${AGENT})`,
    );
  await getDb().delete(gemiePhoneHolds).where(eq(gemiePhoneHolds.agentId, AGENT));
  await getDb()
    .update(gemiePhoneLots)
    .set({ remaining: 100_000 })
    .where(eq(gemiePhoneLots.agentId, AGENT));
});

afterAll(async () => {
  await getDb().delete(calls).where(eq(calls.agentId, AGENT));
  await getDb()
    .delete(gemiePhoneHoldLots)
    .where(
      sql`${gemiePhoneHoldLots.holdId} in (select id from gemie_phone_holds where agent_id = ${AGENT})`,
    );
  for (const table of [gemiePhoneHolds, gemiePhoneLedger, gemiePhonePeriods, gemiePhoneLots])
    await getDb().delete(table).where(eq(table.agentId, AGENT));
  await getDb().delete(gemieCallNumbers).where(eq(gemieCallNumbers.agentId, AGENT));
  await getDb().delete(callCallerIds).where(eq(callCallerIds.oxyUserId, OWNER));
  await closePostgres();
});

describe('who is let in', () => {
  it('answers nothing while the number’s country is switched off, and everything once it is on', async () => {
    await country(false);
    expect(await admitInbound(input())).toEqual({ admitted: false, refusal: 'not_enabled' });
    await country(true);
    expect(await admitInbound(input())).toMatchObject({ admitted: true });
  });

  it('refuses a number that is no gemie’s', async () => {
    await country(true);
    expect(await admitInbound({ ...input(), calledNumber: '+14155550000' })).toEqual({
      admitted: false,
      refusal: 'unknown_number',
    });
  });

  it('lets a stranger in', async () => {
    await country(true);
    const admitted = await admitInbound(input(STRANGER));
    expect(admitted).toMatchObject({ admitted: true, callerIdMatchesOwner: false });
    if (!admitted.admitted) return;
    expect(admitted.call).toMatchObject({
      channel: 'own_number',
      direction: 'inbound',
      status: 'ringing',
      agentId: AGENT,
      oxyUserId: OWNER,
      toNumber: NUMBER,
      fromNumber: STRANGER,
      provider: 'livekit',
    });
  });

  it('lets a caller withholding their number in, as a stranger', async () => {
    await country(true);
    expect(await admitInbound(input(null))).toMatchObject({
      admitted: true,
      callerIdMatchesOwner: false,
    });
  });

  it('notes, as a hint only, that the caller ID is the owner’s verified number', async () => {
    await country(true);
    expect(await admitInbound(input(OWNERS_PHONE))).toMatchObject({
      admitted: true,
      callerIdMatchesOwner: true,
    });
  });

  it('knows a replayed event for what it is', async () => {
    await country(true);
    const once = input();
    const first = await admitInbound(once);
    expect(first.admitted).toBe(true);
    expect(await admitInbound(once)).toMatchObject({ admitted: false, refusal: 'duplicate' });
    const rows = await getDb()
      .select()
      .from(calls)
      .where(eq(calls.providerCallSid, once.providerCallId));
    expect(rows).toHaveLength(1);
  });
});

describe('abuse limits', () => {
  it('bounds one caller, and then the live calls of the gemie', async () => {
    await country(true);
    const spammer = '+14155550777';
    const results = [];
    for (let i = 0; i < 6; i++) results.push(await admitInbound(input(spammer)));
    // Live calls per gemie come first when they are full of ringing rows; either way it is bounded.
    expect(results.filter((result) => result.admitted).length).toBeLessThanOrEqual(4);
    expect(results.at(-1)).toMatchObject({ admitted: false });
  });
});

describe('what the caller speaks', () => {
  it('follows where they call from, and the gemie follows them from there', () => {
    expect(languageOfCaller('+34612345678', NUMBER)).toBe('es-ES');
    expect(languageOfCaller('+525512345678', NUMBER)).toBe('es-MX');
    expect(languageOfCaller(null, NUMBER)).toBe('en-GB');
  });
});
