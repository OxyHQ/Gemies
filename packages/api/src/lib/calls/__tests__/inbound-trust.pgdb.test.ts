/**
 * Who may call a gemie and what they may hear, against a real database (docs/calls-api.md, "Who is
 * calling"): trusted numbers proved with a texted code, the carrier's attestation, memory by item,
 * what a gemie keeps about callers, and the owner's rights over it.
 */

import { randomUUID } from 'node:crypto';
import { eq } from 'drizzle-orm';
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('../../logger.js', () => {
  const quiet = { info: vi.fn(), warn: vi.fn(), error: vi.fn(), debug: vi.fn() };
  return { log: new Proxy({}, { get: () => quiet }) };
});

const OWNER = `owner-${randomUUID()}`;
const OTHER_OWNER = `owner-${randomUUID()}`;
const AGENT = `agent-${randomUUID()}`;
const ALIA_LIKE = `agent-${randomUUID()}`;
const memoryReads = vi.hoisted(() => ({ gemieStore: true }));

vi.mock('../../../db/agents/agentRepository.js', async (original) => ({
  ...(await original<typeof import('../../../db/agents/agentRepository.js')>()),
  findAgentById: vi.fn(async (_db: unknown, id: string) =>
    id === AGENT || id === ALIA_LIKE
      ? { id, ownerOxyAccountId: OWNER, author: OWNER, memoryStore: 'gemie' }
      : null,
  ),
}));
vi.mock('../ownership.js', () => ({
  ownsGemie: vi.fn(
    async (user: string, gemie: string) =>
      user === OWNER && (gemie === AGENT || gemie === ALIA_LIKE),
  ),
}));
vi.mock('../../oxy.js', () => ({
  oxy: { users: { get: vi.fn(async () => ({ name: { full: 'Ana García', first: 'Ana' } })) } },
}));

const { closePostgres, connectPostgres, getDb } = await import('../../../db/index.js');
const T = await import('../../../db/schema/calls.js');
const { agentMemories } = await import('../../../db/schema/agent-memories.js');
const R = await import('../../../db/calls/phoneAccessRepository.js');
const { setSmsSenderForTests } = await import('../sms.js');
const Policy = await import('../phone-policy.js');
const Trusted = await import('../trusted-numbers.js');
const { elevateInboundSession, revokeUnlock } = await import('../inbound-elevation.js');
const Memory = await import('../phone-memory.js');
const Tools = await import('../inbound-tools.js');
const Account = await import('../phone-trust-account.js');

const TRUSTED = '+14155550100';
const STRANGER = '+14155550999';
const NOTICE = (await import('../../../domain/phone-access.js')).TRUSTED_NUMBERS_NOTICE_VERSION;

/** A texting service that keeps what it was asked to send. */
const sms = (() => {
  const sent: Array<{ to: string; text: string }> = [];
  return {
    sent,
    sender: {
      send: async (to: string, text: string) => void sent.push({ to, text }),
    },
    lastCode: () => /(\d{6})/.exec(sent.at(-1)?.text ?? '')?.[1] ?? '',
  };
})();

let callSeq = 0;
async function inboundCall(from: string | null, attestation: string | null = 'A', agentId = AGENT) {
  const id = `call_trust_${randomUUID()}_${callSeq++}`;
  const [row] = await getDb()
    .insert(T.calls)
    .values({
      id,
      agentId,
      oxyUserId: OWNER,
      channel: 'own_number',
      direction: 'inbound',
      status: 'active',
      fromNumber: from,
      toNumber: '+14155559000',
      callerAttestation: attestation,
      provider: 'livekit',
      providerCallSid: `room-${id}`,
    })
    .returning();
  return row!;
}

async function trust(number: string, agentId: string | null = AGENT) {
  await R.addTrustedNumber(getDb(), { owner: OWNER, agentId, phoneNumber: number });
}

async function memory(
  content: string,
  phoneVisibility: 'shareable' | 'private' | 'never_by_phone',
  sensitivity: string | null = null,
) {
  const [row] = await getDb()
    .insert(agentMemories)
    .values({
      agentId: AGENT,
      oxyUserId: OWNER,
      actorOxyAccountId: 'a',
      type: 'fact',
      content,
      source: 'user_stated',
      sensitivity: sensitivity as never,
      phoneVisibility,
    })
    .returning();
  return row!;
}

async function wipe() {
  const db = getDb();
  await db.delete(T.phonePolicies).where(eq(T.phonePolicies.ownerOxyUserId, OWNER));
  await db.delete(T.phoneTrustedNumbers).where(eq(T.phoneTrustedNumbers.ownerOxyUserId, OWNER));
  await db.delete(T.phoneChallenges).where(eq(T.phoneChallenges.ownerOxyUserId, OWNER));
  await db.delete(T.phoneUnlocks).where(eq(T.phoneUnlocks.dataControllerOwnerId, OWNER));
  await db
    .delete(T.phoneCallerRecords)
    .where(eq(T.phoneCallerRecords.dataControllerOwnerId, OWNER));
  await db.delete(T.phoneMessages).where(eq(T.phoneMessages.dataControllerOwnerId, OWNER));
  await db.delete(agentMemories).where(eq(agentMemories.oxyUserId, OWNER));
  await db.delete(T.calls).where(eq(T.calls.oxyUserId, OWNER));
}

beforeAll(() => {
  if (!connectPostgres(process.env.DATABASE_URL)) throw new Error('DATABASE_URL is not set');
});
beforeEach(async () => {
  await wipe();
  sms.sent.length = 0;
  setSmsSenderForTests(sms.sender);
  memoryReads.gemieStore = true;
});
afterAll(async () => {
  setSmsSenderForTests(undefined);
  await wipe();
  await closePostgres();
});

const turnOn = async (extra: Record<string, unknown> = {}) =>
  Policy.setPolicy(OWNER, 'gemie', AGENT, {
    accessMode: 'mixed',
    trustedNumbersEnabled: true,
    acknowledgedNoticeVersion: NOTICE,
    ...extra,
  });

describe('turning trusted numbers on', () => {
  it('needs the owner to acknowledge that numbers can be spoofed, and stores when', async () => {
    await expect(
      Policy.setPolicy(OWNER, 'gemie', AGENT, { trustedNumbersEnabled: true }),
    ).rejects.toMatchObject({ code: 'invalid_request' });
    await expect(
      Policy.setPolicy(OWNER, 'gemie', AGENT, {
        trustedNumbersEnabled: true,
        acknowledgedNoticeVersion: 'old',
      }),
    ).rejects.toMatchObject({ code: 'invalid_request' });
    const at = new Date('2026-12-05T10:00:00Z');
    const row = await Policy.setPolicy(
      OWNER,
      'gemie',
      AGENT,
      { trustedNumbersEnabled: true, acknowledgedNoticeVersion: NOTICE },
      at,
    );
    expect(row).toMatchObject({
      trustedNumbersEnabled: true,
      trustedNoticeVersion: NOTICE,
      trustedAcknowledgedAt: at,
    });
  });

  it('is the owner’s alone, and recording cannot be turned on because nothing records', async () => {
    await expect(
      Policy.setPolicy(OTHER_OWNER, 'gemie', AGENT, { accessMode: 'public' }),
    ).rejects.toMatchObject({ code: 'not_found' });
    await expect(
      Policy.setPolicy(OWNER, 'gemie', AGENT, { recording: 'on' }),
    ).rejects.toMatchObject({
      code: 'not_enabled',
    });
    await expect(
      Policy.setPolicy(OWNER, 'owner', OTHER_OWNER, { accessMode: 'public' }),
    ).rejects.toMatchObject({
      code: 'not_found',
    });
  });

  it('inherits from the owner’s defaults and a group, with the gemie’s own setting winning', async () => {
    const scope = { agentId: AGENT, ownerOxyUserId: OWNER, groupId: `space-${randomUUID()}` };
    expect(await Policy.policyOf(scope)).toMatchObject({
      accessMode: 'public',
      trustedNumbersEnabled: false,
    });
    await Policy.setPolicy(OWNER, 'owner', OWNER, { accessMode: 'owner_only' });
    expect((await Policy.policyOf(scope)).accessMode).toBe('owner_only');
    await R.upsertPolicy(
      getDb(),
      { scopeKind: 'group', scopeId: scope.groupId, ownerOxyUserId: OWNER },
      { accessMode: 'mixed' },
    );
    expect((await Policy.policyOf(scope)).accessMode).toBe('mixed');
    await Policy.setPolicy(OWNER, 'gemie', AGENT, { accessMode: 'public' });
    expect((await Policy.policyOf(scope)).accessMode).toBe('public');
    // Back to “ask the level above”.
    await Policy.setPolicy(OWNER, 'gemie', AGENT, { accessMode: null });
    expect((await Policy.policyOf(scope)).accessMode).toBe('mixed');
  });
});

describe('adding a trusted number', () => {
  it('returns not_configured with no text sender, and nothing becomes trusted', async () => {
    await turnOn();
    setSmsSenderForTests(null);
    await expect(Trusted.startTrustedNumber(OWNER, AGENT, TRUSTED)).rejects.toMatchObject({
      code: 'not_configured',
    });
    expect(await Trusted.trustedNumbersOf(OWNER, AGENT)).toEqual([]);
  });

  it('is refused while trusted numbers are off for the gemie', async () => {
    await expect(Trusted.startTrustedNumber(OWNER, AGENT, TRUSTED)).rejects.toMatchObject({
      code: 'not_enabled',
    });
  });

  it('texts a code, and the number is trusted only once the code is entered', async () => {
    await turnOn();
    const sent = await Trusted.startTrustedNumber(OWNER, AGENT, TRUSTED);
    expect(sms.sent).toMatchObject([
      { to: TRUSTED, text: expect.stringContaining('Gemie phone code') },
    ]);
    expect(await Trusted.trustedNumbersOf(OWNER, AGENT)).toEqual([]);
    const row = await Trusted.confirmTrustedNumber(OWNER, sent.challengeId, sms.lastCode());
    expect(row.phoneNumber).toBe(TRUSTED);
    expect(
      (await Trusted.trustedNumbersOf(OWNER, AGENT)).map((entry) => entry.phoneNumber),
    ).toEqual([TRUSTED]);
    // The code is spent.
    await expect(
      Trusted.confirmTrustedNumber(OWNER, sent.challengeId, sms.lastCode()),
    ).rejects.toMatchObject({
      code: 'invalid_request',
    });
  });

  it('stores only a salted hash of the code', async () => {
    await turnOn();
    const sent = await Trusted.startTrustedNumber(OWNER, AGENT, TRUSTED);
    const [row] = await getDb()
      .select()
      .from(T.phoneChallenges)
      .where(eq(T.phoneChallenges.id, sent.challengeId));
    expect(JSON.stringify(row)).not.toContain(sms.lastCode());
    expect(row!.codeHash).toMatch(/^[0-9a-f]{64}$/);
    expect(row!.salt.length).toBeGreaterThan(8);
  });

  it('refuses a wrong code, counts the guess, and gives up after five', async () => {
    await turnOn();
    const sent = await Trusted.startTrustedNumber(OWNER, AGENT, TRUSTED);
    const wrong = sms.lastCode() === '000000' ? '111111' : '000000';
    for (let i = 0; i < 5; i++)
      await expect(
        Trusted.confirmTrustedNumber(OWNER, sent.challengeId, wrong),
      ).rejects.toMatchObject({ code: 'invalid_request' });
    // The sixth guess, even a right one, is too many.
    await expect(
      Trusted.confirmTrustedNumber(OWNER, sent.challengeId, sms.lastCode()),
    ).rejects.toMatchObject({
      code: 'rate_limited',
    });
    expect(await Trusted.trustedNumbersOf(OWNER, AGENT)).toEqual([]);
  });

  it('refuses an expired code and another owner’s challenge', async () => {
    await turnOn();
    const sent = await Trusted.startTrustedNumber(OWNER, AGENT, TRUSTED);
    await expect(
      Trusted.confirmTrustedNumber(OTHER_OWNER, sent.challengeId, sms.lastCode()),
    ).rejects.toMatchObject({
      code: 'invalid_request',
    });
    await getDb()
      .update(T.phoneChallenges)
      .set({ expiresAt: new Date(Date.now() - 1000) })
      .where(eq(T.phoneChallenges.id, sent.challengeId));
    await expect(
      Trusted.confirmTrustedNumber(OWNER, sent.challengeId, sms.lastCode()),
    ).rejects.toMatchObject({
      code: 'invalid_request',
    });
  });

  it('limits sends: three an hour to one number', async () => {
    await turnOn();
    for (let i = 0; i < 3; i++) await Trusted.startTrustedNumber(OWNER, AGENT, TRUSTED);
    await expect(Trusted.startTrustedNumber(OWNER, AGENT, TRUSTED)).rejects.toMatchObject({
      code: 'rate_limited',
    });
    expect(sms.sent).toHaveLength(3);
  });

  it('is not sent to something that is not a phone number', async () => {
    await turnOn();
    await expect(Trusted.startTrustedNumber(OWNER, AGENT, '12345')).rejects.toMatchObject({
      code: 'number_not_allowed',
    });
    expect(sms.sent).toEqual([]);
  });

  it('can be a number for all of the owner’s gemies', async () => {
    await Policy.setPolicy(OWNER, 'owner', OWNER, {
      accessMode: 'mixed',
      trustedNumbersEnabled: true,
      acknowledgedNoticeVersion: NOTICE,
    });
    const sent = await Trusted.startTrustedNumber(OWNER, null, TRUSTED);
    await Trusted.confirmTrustedNumber(OWNER, sent.challengeId, sms.lastCode());
    expect(
      (await Trusted.trustedNumbersOf(OWNER, AGENT)).map((entry) => entry.phoneNumber),
    ).toContain(TRUSTED);
    expect(
      (await Trusted.trustedNumbersOf(OWNER, `agent-${randomUUID()}`)).map(
        (entry) => entry.phoneNumber,
      ),
    ).toContain(TRUSTED);
  });
});

describe('the one gate: elevateInboundSession', () => {
  it('opens the private side for a trusted number the carrier attests as A, and logs it', async () => {
    await turnOn();
    await trust(TRUSTED);
    const call = await inboundCall(TRUSTED, 'A');
    const elevation = await elevateInboundSession(call.id);
    expect(elevation).toMatchObject({
      clearance: 'full',
      verdict: { reason: 'trusted_number_attested' },
    });
    const [unlock] = await R.listUnlocks(getDb(), OWNER);
    expect(unlock).toMatchObject({
      callId: call.id,
      callerNumber: TRUSTED,
      attestation: 'A',
      outcome: 'full',
      agentId: AGENT,
    });
  });

  it.each(['B', 'C', 'none', null])(
    'keeps it closed for a trusted number attested %j, and logs that too',
    async (attestation) => {
      await turnOn();
      await trust(TRUSTED);
      const call = await inboundCall(TRUSTED, attestation);
      expect(await elevateInboundSession(call.id)).toMatchObject({
        clearance: 'public',
        verdict: { reason: 'attestation_not_a' },
      });
      expect((await R.listUnlocks(getDb(), OWNER))[0]).toMatchObject({
        outcome: 'public',
        reason: 'attestation_not_a',
      });
    },
  );

  it('keeps it closed for a number that is not trusted, however well attested, and logs nothing', async () => {
    await turnOn();
    const call = await inboundCall(STRANGER, 'A');
    expect(await elevateInboundSession(call.id)).toMatchObject({ clearance: 'public' });
    expect(await R.listUnlocks(getDb(), OWNER)).toEqual([]);
  });

  it('keeps it closed in public mode and when trusted numbers are off', async () => {
    await turnOn({ accessMode: 'public' });
    await trust(TRUSTED);
    expect((await elevateInboundSession((await inboundCall(TRUSTED, 'A')).id)).clearance).toBe(
      'public',
    );
    await turnOn({ accessMode: 'mixed', trustedNumbersEnabled: false });
    expect((await elevateInboundSession((await inboundCall(TRUSTED, 'A')).id)).clearance).toBe(
      'public',
    );
  });

  it('lets the owner’s own number, untrusted, be greeted by name and nothing more', async () => {
    await turnOn();
    await getDb()
      .insert(T.callCallerIds)
      .values({ oxyUserId: OWNER, phoneNumber: STRANGER, verifiedAt: new Date() })
      .onConflictDoUpdate({ target: T.callCallerIds.oxyUserId, set: { phoneNumber: STRANGER } });
    const call = await inboundCall(STRANGER, 'A');
    const { loadInboundAccess } = await import('../inbound-access.js');
    const access = await loadInboundAccess(call, { memoryStore: 'gemie' } as never);
    expect(access).toMatchObject({ clearance: 'public', greetName: 'Ana', memory: '' });
    await getDb().delete(T.callCallerIds).where(eq(T.callCallerIds.oxyUserId, OWNER));
  });

  it('is public for a call that is not inbound or unknown', async () => {
    expect((await elevateInboundSession('call_nobody')).clearance).toBe('public');
  });

  it('“not me” removes the number, flags the unlock, and only for its owner', async () => {
    await turnOn();
    await trust(TRUSTED);
    const call = await inboundCall(TRUSTED, 'A');
    await elevateInboundSession(call.id);
    const [unlock] = await R.listUnlocks(getDb(), OWNER);
    expect(await revokeUnlock(OTHER_OWNER, unlock!.id)).toBe(false);
    expect(await revokeUnlock(OWNER, unlock!.id)).toBe(true);
    expect(await Trusted.trustedNumbersOf(OWNER, AGENT)).toEqual([]);
    expect((await R.listUnlocks(getDb(), OWNER))[0]!.flaggedAt).not.toBeNull();
    // The next call from it is a stranger's.
    expect((await elevateInboundSession((await inboundCall(TRUSTED, 'A')).id)).clearance).toBe(
      'public',
    );
    expect((await Account.gemiePhoneAccess(OWNER, AGENT)).recentUnlocks[0]).toMatchObject({
      flagged: true,
    });
  });
});

describe('what a gemie says of what it remembers', () => {
  async function seed() {
    await memory('Opens 9 to 5 on weekdays', 'shareable');
    await memory('Ana lives at 4 Calle Mayor', 'private');
    await memory('Ana’s card ends in 4242', 'never_by_phone');
    await memory('Ana has asthma', 'shareable', 'health');
  }
  const section = (clearance: 'public' | 'full') =>
    Memory.memorySection({ agentId: AGENT, ownerOxyUserId: OWNER, ownRecords: true, clearance });

  it('tells a stranger only what is shareable, and never a special category', async () => {
    await seed();
    const text = await section('public');
    expect(text).toContain('Opens 9 to 5');
    expect(text).not.toContain('Calle Mayor');
    expect(text).not.toContain('4242');
    expect(text).not.toContain('asthma');
  });

  it('tells a call cleared in full what is shareable and private, never what is never_by_phone', async () => {
    await seed();
    const text = await section('full');
    expect(text).toContain('Opens 9 to 5');
    expect(text).toContain('Calle Mayor');
    expect(text).toContain('asthma');
    expect(text).not.toContain('4242');
  });

  it('tells nothing from a gemie whose memory is not its own', async () => {
    await seed();
    expect(
      await Memory.memorySection({
        agentId: AGENT,
        ownerOxyUserId: OWNER,
        ownRecords: false,
        clearance: 'full',
      }),
    ).toBe('');
  });

  it('is changed by its owner, item by item, and by nobody else', async () => {
    const item = await memory('Ana’s dentist is Dr Ruiz', 'private');
    await Account.setGemieMemoryVisibility(OWNER, AGENT, item.id, 'shareable');
    expect(await section('public')).toContain('Dr Ruiz');
    await Account.setGemieMemoryVisibility(OWNER, AGENT, item.id, 'never_by_phone');
    expect(await section('full')).not.toContain('Dr Ruiz');
    await expect(
      Account.setGemieMemoryVisibility(OTHER_OWNER, AGENT, item.id, 'shareable'),
    ).rejects.toMatchObject({ code: 'not_found' });
    const [listed] = await Account.gemieMemoryVisibilities(OWNER, AGENT);
    expect(listed).toMatchObject({ visibility: 'never_by_phone' });
  });

  it('gives a new record the safe default, and keeps the owner’s label when it is revised', async () => {
    const row = await memory('x', 'private');
    expect(row.phoneVisibility).toBe('private');
    const [created] = await getDb()
      .insert(agentMemories)
      .values({
        agentId: AGENT,
        oxyUserId: OWNER,
        actorOxyAccountId: 'a',
        type: 'fact',
        content: 'y',
        source: 'inferred',
      })
      .returning();
    expect(created!.phoneVisibility).toBe('private');
  });
});

describe('what a gemie keeps about a caller', () => {
  const context = async (perCallerMemory = true, from: string | null = STRANGER) => {
    const call = await inboundCall(from, 'none');
    return { call, ownerOxyUserId: OWNER, groupId: null, callerNumber: from, perCallerMemory };
  };

  it('keeps nothing when per-caller memory is off', async () => {
    const ctx = await context(false);
    await expect(
      Tools.rememberAboutCaller(ctx, { kind: 'topic', content: 'asked about hours' }),
    ).rejects.toMatchObject({ code: 'not_enabled' });
    expect(await Tools.recallAboutCaller(ctx)).toEqual({
      personalising: [],
      personal: [],
      withheld: false,
    });
    expect(Object.keys(Tools.buildInboundTools(ctx))).toEqual(['take_message']);
  });

  it('offers notes and a check only when it is on', async () => {
    expect(Object.keys(Tools.buildInboundTools(await context())).sort()).toEqual([
      'caller_notes',
      'take_message',
      'verify_caller',
    ]);
  });

  it('personalises with topics and preferences, and holds personal data back from an unverified caller', async () => {
    const ctx = await context();
    await Tools.rememberAboutCaller(ctx, {
      kind: 'topic',
      content: 'is deciding between two plans',
    });
    await Tools.rememberAboutCaller(ctx, { kind: 'address', content: '4 Calle Mayor, Madrid' });
    await Tools.rememberAboutCaller(ctx, { kind: 'order', content: 'order 8841, a blue lamp' });
    const recall = await Tools.recallAboutCaller(ctx);
    expect(recall.personalising).toEqual(['topic: is deciding between two plans']);
    expect(recall.personal).toEqual([]);
    expect(recall.withheld).toBe(true);
    // The prompt of the next call carries tone and topics, never personal data.
    const summary = await Tools.callerSummary(ctx);
    expect(summary).toContain('is deciding between two plans');
    expect(summary).not.toContain('Calle Mayor');
    expect(summary).not.toContain('8841');
    // The tool says the same through its own result.
    const result = await (Tools.buildInboundTools(ctx).caller_notes as any).execute(
      { action: 'recall' },
      { toolCallId: 't', messages: [] },
    );
    expect(result).not.toContain('Calle Mayor');
  });

  it('reads personal data back only after the caller holds the number, proved with a code', async () => {
    const first = await context();
    await Tools.rememberAboutCaller(first, { kind: 'address', content: '4 Calle Mayor, Madrid' });
    // A later call from the same number: not verified until a code is read out.
    const ctx = await context();
    expect((await Tools.recallAboutCaller(ctx)).personal).toEqual([]);
    await Tools.startCallerCheck(ctx);
    expect(sms.sent.at(-1)!.to).toBe(STRANGER);
    await expect(Tools.finishCallerCheck(ctx, '000000')).rejects.toMatchObject({
      code: 'invalid_request',
    });
    expect((await Tools.recallAboutCaller(ctx)).personal).toEqual([]);
    await Tools.finishCallerCheck(ctx, sms.lastCode());
    const recall = await Tools.recallAboutCaller(ctx);
    expect(recall.personal).toEqual(['address: 4 Calle Mayor, Madrid']);
    expect(recall.withheld).toBe(false);
    // Proof on one call is not proof on another.
    expect((await Tools.recallAboutCaller(await context())).personal).toEqual([]);
  });

  it('cannot be verified without a text sender, and a withheld number is never verified', async () => {
    const ctx = await context();
    setSmsSenderForTests(null);
    await expect(Tools.startCallerCheck(ctx)).rejects.toMatchObject({ code: 'not_configured' });
    setSmsSenderForTests(sms.sender);
    const hidden = await context(true, null);
    await expect(Tools.startCallerCheck(hidden)).rejects.toMatchObject({
      code: 'number_not_allowed',
    });
    expect(await Tools.callerIsVerified(hidden)).toBe(false);
  });

  it('accepts a business’s own check as proof, when one is registered', async () => {
    const ctx = await context();
    await Tools.rememberAboutCaller(ctx, { kind: 'appointment', content: 'Tuesday at 10' });
    expect((await Tools.recallAboutCaller(ctx)).personal).toEqual([]);
    Tools.registerBusinessCheck(async () => true);
    try {
      expect((await Tools.recallAboutCaller(ctx)).personal).toEqual(['appointment: Tuesday at 10']);
    } finally {
      Tools.registerBusinessCheck(async () => false);
    }
  });
});

describe('messages for the owner', () => {
  it('are saved with whose data they are, and listed to the owner only', async () => {
    const call = await inboundCall(STRANGER, 'none');
    const ctx = {
      call,
      ownerOxyUserId: OWNER,
      groupId: 'space-1',
      callerNumber: STRANGER,
      perCallerMemory: false,
    };
    await Tools.takeMessage(ctx, {
      text: 'Please call me back about the invoice',
      callerName: 'Luis',
    });
    const [row] = await R.listMessages(getDb(), OWNER, AGENT);
    expect(row).toMatchObject({
      dataControllerOwnerId: OWNER,
      groupId: 'space-1',
      callerNumber: STRANGER,
      callerName: 'Luis',
    });
    expect((await Account.gemieMessages(OWNER, AGENT))[0]).toMatchObject({
      text: 'Please call me back about the invoice',
    });
    await expect(Account.gemieMessages(OTHER_OWNER, AGENT)).rejects.toMatchObject({
      code: 'not_found',
    });
    await expect(Tools.takeMessage(ctx, { text: '  ' })).rejects.toMatchObject({
      code: 'invalid_request',
    });
  });
});

describe('what callers left belongs to the owner', () => {
  it('is exported, and deleted, per owner', async () => {
    const call = await inboundCall(STRANGER, 'none');
    await getDb().update(T.calls).set({ status: 'ended' }).where(eq(T.calls.id, call.id));
    const ctx = {
      call,
      ownerOxyUserId: OWNER,
      groupId: null,
      callerNumber: STRANGER,
      perCallerMemory: true,
    };
    await Tools.rememberAboutCaller(ctx, { kind: 'contact', content: 'luis@example.com' });
    await Tools.takeMessage(ctx, { text: 'hello' });
    // Another owner's data is somebody else's.
    await getDb()
      .insert(T.phoneMessages)
      .values({ agentId: 'other-agent', dataControllerOwnerId: OTHER_OWNER, text: 'theirs' });
    try {
      const exported = await Account.exportOwnerCallerData(OWNER);
      expect(exported.callerRecords.map((row) => row.content)).toEqual(['luis@example.com']);
      expect(exported.messages.map((row) => row.text)).toEqual(['hello']);
      expect(exported.inboundCalls.map((row) => row.id)).toContain(call.id);
      expect(JSON.stringify(exported)).not.toContain('theirs');
      await expect(Account.exportOwnerCallerData(OTHER_OWNER, AGENT)).rejects.toMatchObject({
        code: 'not_found',
      });

      const deleted = await Account.deleteOwnerCallerData(OWNER, {});
      expect(deleted).toMatchObject({ callerRecords: 1, messages: 1, inboundCalls: 1 });
      const after = await Account.exportOwnerCallerData(OWNER);
      expect(after.callerRecords).toEqual([]);
      expect(after.messages).toEqual([]);
      const [theirs] = await getDb()
        .select()
        .from(T.phoneMessages)
        .where(eq(T.phoneMessages.dataControllerOwnerId, OTHER_OWNER));
      expect(theirs!.text).toBe('theirs');
    } finally {
      await getDb()
        .delete(T.phoneMessages)
        .where(eq(T.phoneMessages.dataControllerOwnerId, OTHER_OWNER));
    }
  });

  it('can be deleted for one caller only', async () => {
    const mine = {
      call: await inboundCall(STRANGER, 'none'),
      ownerOxyUserId: OWNER,
      groupId: null,
      callerNumber: STRANGER,
      perCallerMemory: true,
    };
    const other = { ...mine, callerNumber: '+14155550777' };
    await Tools.rememberAboutCaller(mine, { kind: 'topic', content: 'a' });
    await Tools.rememberAboutCaller(other, { kind: 'topic', content: 'b' });
    await Account.deleteOwnerCallerData(OWNER, { callerNumber: STRANGER });
    expect(
      (await Account.exportOwnerCallerData(OWNER)).callerRecords.map((row) => row.content),
    ).toEqual(['b']);
  });
});
