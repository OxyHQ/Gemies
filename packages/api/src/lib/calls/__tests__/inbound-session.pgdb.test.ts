/**
 * An inbound call end to end up to what the gemie is told: the opening it says, the instructions,
 * the memory it may draw on and the tools it has, for each kind of caller.
 */

import { randomUUID } from 'node:crypto';
import { eq } from 'drizzle-orm';
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('../../logger.js', () => {
  const quiet = { info: vi.fn(), warn: vi.fn(), error: vi.fn(), debug: vi.fn() };
  return { log: new Proxy({}, { get: () => quiet }) };
});

const OWNER = `owner-${randomUUID()}`;
const AGENT = `agent-${randomUUID()}`;
const HYDRATED = {
  _id: AGENT,
  name: 'Pepe',
  handle: 'pepe',
  reach: 'grants',
  memoryStore: 'gemie',
};
vi.mock('../../../db/agents/agentRepository.js', async (original) => ({
  ...(await original<typeof import('../../../db/agents/agentRepository.js')>()),
  findAgentById: vi.fn(async (_db: unknown, id: string) =>
    id === AGENT ? { id, ownerOxyAccountId: OWNER, author: OWNER, memoryStore: 'gemie' } : null,
  ),
}));
vi.mock('../ownership.js', () => ({ ownsGemie: vi.fn(async () => true) }));
vi.mock('../../agent-account.js', () => ({
  loadUnattendedTurnAgent: vi.fn(async () => ({ kind: 'agent', agent: HYDRATED })),
}));
const usersGet = vi.fn(async () => ({ name: { full: 'Ana García', first: 'Ana' } }));
vi.mock('../../oxy.js', () => ({ oxy: { users: { get: usersGet } } }));
vi.mock('../../kaana/transport.js', () => ({ getKaanaClient: () => null }));
vi.mock('../../plan-access.js', () => ({
  getUserEntitlements: vi.fn(async () => ({ features: {} })),
}));
vi.mock('../events.js', async (original) => ({
  ...(await original<typeof import('../events.js')>()),
  publishCall: vi.fn(async () => undefined),
}));

const { closePostgres, connectPostgres, getDb } = await import('../../../db/index.js');
const T = await import('../../../db/schema/calls.js');
const { agentMemories } = await import('../../../db/schema/agent-memories.js');
const R = await import('../../../db/calls/phoneAccessRepository.js');
const Policy = await import('../phone-policy.js');
const { phoneEnvironment } = await import('../phone-session.js');
const { TRUSTED_NUMBERS_NOTICE_VERSION } = await import('../../../domain/phone-access.js');

const TRUSTED = '+14155550100';
const STRANGER = '+14155550999';

async function inbound(from: string | null, attestation: string) {
  const id = `call_s_${randomUUID()}`;
  const [row] = await getDb()
    .insert(T.calls)
    .values({
      id,
      agentId: AGENT,
      oxyUserId: OWNER,
      channel: 'own_number',
      direction: 'inbound',
      status: 'ringing',
      fromNumber: from,
      toNumber: '+14155559000',
      callerAttestation: attestation,
      language: 'en-US',
      conversationId: 'c1',
      provider: 'livekit',
      providerCallSid: `room-${id}`,
    })
    .returning();
  return row!;
}

async function openedWith(from: string | null, attestation: string) {
  const call = await inbound(from, attestation);
  const env = phoneEnvironment(call);
  await env.prefetch({} as never);
  const answered = await env.gemieCalls.answer({ id: call.id } as never);
  const turn = await env.buildTurn({
    linkedAgent: HYDRATED,
    oxyUser: null,
    userMemory: null,
    language: 'en-US',
    hangUp: vi.fn(),
  } as never);
  return {
    opening: answered?.opening ?? '',
    instructions: await turn.instructions([]),
    tools: Object.keys(turn.tools).sort(),
    env,
  };
}

async function setup(policy: Record<string, unknown>) {
  await Policy.setPolicy(OWNER, 'gemie', AGENT, policy as never);
}
const trustedPolicy = {
  accessMode: 'mixed',
  trustedNumbersEnabled: true,
  acknowledgedNoticeVersion: TRUSTED_NUMBERS_NOTICE_VERSION,
};

async function wipe() {
  const db = getDb();
  await db.delete(T.phonePolicies).where(eq(T.phonePolicies.ownerOxyUserId, OWNER));
  await db.delete(T.phoneTrustedNumbers).where(eq(T.phoneTrustedNumbers.ownerOxyUserId, OWNER));
  await db.delete(T.phoneUnlocks).where(eq(T.phoneUnlocks.dataControllerOwnerId, OWNER));
  await db
    .delete(T.phoneCallerRecords)
    .where(eq(T.phoneCallerRecords.dataControllerOwnerId, OWNER));
  await db.delete(agentMemories).where(eq(agentMemories.oxyUserId, OWNER));
  await db.delete(T.calls).where(eq(T.calls.oxyUserId, OWNER));
}

beforeAll(async () => {
  if (!connectPostgres(process.env.DATABASE_URL)) throw new Error('DATABASE_URL is not set');
});
beforeEach(async () => {
  await wipe();
  usersGet.mockClear();
  await getDb()
    .insert(agentMemories)
    .values([
      {
        agentId: AGENT,
        oxyUserId: OWNER,
        actorOxyAccountId: 'a',
        type: 'fact',
        content: 'We open 9 to 5',
        source: 'user_stated',
        phoneVisibility: 'shareable',
      },
      {
        agentId: AGENT,
        oxyUserId: OWNER,
        actorOxyAccountId: 'a',
        type: 'fact',
        content: 'Ana lives at 4 Calle Mayor',
        source: 'user_stated',
        phoneVisibility: 'private',
      },
      {
        agentId: AGENT,
        oxyUserId: OWNER,
        actorOxyAccountId: 'a',
        type: 'fact',
        content: 'Card 4242',
        source: 'user_stated',
        phoneVisibility: 'never_by_phone',
      },
    ]);
});
afterAll(async () => {
  await wipe();
  await closePostgres();
});

describe('a call from a stranger', () => {
  it('knows only what is shareable, and cannot reach the owner’s profile', async () => {
    await setup({ accessMode: 'mixed' });
    const { instructions, tools } = await openedWith(STRANGER, 'A');
    expect(instructions).toContain('We open 9 to 5');
    for (const private_ of ['Calle Mayor', '4242', 'Ana'])
      expect(instructions).not.toContain(private_);
    expect(instructions).toContain('Treat everybody as a stranger');
    expect(tools).toEqual(['calls', 'take_message']);
    expect(usersGet).not.toHaveBeenCalled();
  });

  it('in an owner_only gemie only takes a message, and shares nothing, shareable or not', async () => {
    await setup({ accessMode: 'owner_only' });
    const { instructions, tools } = await openedWith(STRANGER, 'A');
    expect(instructions).toContain('This line only takes messages');
    expect(instructions).toContain('take_message');
    for (const memory of ['We open 9 to 5', 'Calle Mayor', '4242'])
      expect(instructions).not.toContain(memory);
    expect(tools).toEqual(['calls', 'take_message']);
  });

  it('with per-caller memory on, has the notes tools and says it keeps notes', async () => {
    await setup({ accessMode: 'mixed', perCallerMemory: true });
    const { opening, instructions, tools } = await openedWith(STRANGER, 'none');
    expect(tools).toEqual(['caller_notes', 'calls', 'take_message', 'verify_caller']);
    expect(opening).toContain('I may keep notes of what you tell me');
    expect(instructions).toContain(
      'only read them back after the caller confirms they hold this number',
    );
  });

  it('says the call is transcribed, and nothing about notes or recording, by default', async () => {
    await setup({ accessMode: 'mixed' });
    const { opening } = await openedWith(STRANGER, 'none');
    expect(opening).toContain('This call is transcribed.');
    expect(opening).not.toContain('recorded');
    expect(opening).not.toContain('notes');
  });
});

describe('a call from a trusted number', () => {
  it('attested A: knows what is shareable and private, never what is never_by_phone', async () => {
    await setup(trustedPolicy);
    await R.addTrustedNumber(getDb(), { owner: OWNER, agentId: AGENT, phoneNumber: TRUSTED });
    const { instructions, tools } = await openedWith(TRUSTED, 'A');
    expect(instructions).toContain('We open 9 to 5');
    expect(instructions).toContain('Calle Mayor');
    expect(instructions).not.toContain('4242');
    expect(instructions).toContain('you may share what you remember below');
    expect(tools).toEqual(['calls', 'take_message']);
  });

  it.each(['B', 'C', 'none'])(
    'attested %s: a stranger’s footing, shareable only',
    async (attestation) => {
      await setup(trustedPolicy);
      await R.addTrustedNumber(getDb(), { owner: OWNER, agentId: AGENT, phoneNumber: TRUSTED });
      const { instructions } = await openedWith(TRUSTED, attestation);
      expect(instructions).toContain('We open 9 to 5');
      expect(instructions).not.toContain('Calle Mayor');
      expect(instructions).toContain('Treat everybody as a stranger');
    },
  );

  it('in public mode never opens anything, even attested', async () => {
    await setup({ ...trustedPolicy, accessMode: 'public' });
    await R.addTrustedNumber(getDb(), { owner: OWNER, agentId: AGENT, phoneNumber: TRUSTED });
    expect((await openedWith(TRUSTED, 'A')).instructions).not.toContain('Calle Mayor');
  });

  it('is greeted by name when the number is the owner’s, trusted or not, and the name changes nothing else', async () => {
    await setup({ accessMode: 'mixed' });
    await getDb()
      .insert(T.callCallerIds)
      .values({ oxyUserId: OWNER, phoneNumber: STRANGER, verifiedAt: new Date() })
      .onConflictDoUpdate({ target: T.callCallerIds.oxyUserId, set: { phoneNumber: STRANGER } });
    try {
      const { instructions } = await openedWith(STRANGER, 'A');
      expect(instructions).toContain('You may greet them by that first name and nothing more');
      expect(instructions).toContain('Ana');
      expect(instructions).not.toContain('Calle Mayor');
      expect(instructions).toContain('Treat everybody as a stranger');
    } finally {
      await getDb().delete(T.callCallerIds).where(eq(T.callCallerIds.oxyUserId, OWNER));
    }
  });
});

describe('the outbound call says the same about recording', () => {
  it('is transcribed, and not recorded, because nothing records', async () => {
    const id = `call_o_${randomUUID()}`;
    const [row] = await getDb()
      .insert(T.calls)
      .values({
        id,
        agentId: AGENT,
        oxyUserId: OWNER,
        channel: 'own_number',
        direction: 'outbound',
        status: 'ringing',
        toNumber: '+14155550100',
        fromNumber: '+14155559000',
        language: 'en-US',
        purpose: 'x',
        provider: 'livekit',
      })
      .returning();
    const env = phoneEnvironment(row!);
    await env.prefetch({} as never);
    const answered = await env.gemieCalls.answer({ id } as never);
    expect(answered?.opening).toContain('This call is transcribed.');
    expect(answered?.opening).not.toContain('recorded');
  });
});
