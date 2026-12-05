/** The owner's side of who may call a gemie, over the API (docs/calls-api.md, "Who is calling"). */

import { randomUUID } from 'node:crypto';
import http from 'node:http';
import type { AddressInfo } from 'node:net';
import { eq } from 'drizzle-orm';
import express from 'express';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';

vi.mock('../../lib/logger.js', () => {
  const quiet = { info: vi.fn(), warn: vi.fn(), error: vi.fn(), debug: vi.fn() };
  return { log: new Proxy({}, { get: () => quiet }) };
});
vi.mock('../../middleware/auth.js', () => ({
  authenticateToken: (req: any, res: any, next: () => void) => {
    const user = req.header('x-person');
    if (!user) return res.status(401).json({ error: 'Unauthorized' });
    req.user = { id: user };
    if (req.header('x-service')) req.serviceApp = { appId: 'an-app' };
    next();
  },
}));
const OWNER = `owner-${randomUUID()}`;
const GEMIE = `gemie-${randomUUID()}`;
vi.mock('../../db/agents/agentRepository.js', async (original) => ({
  ...(await original<typeof import('../../db/agents/agentRepository.js')>()),
  findAgentById: vi.fn(async (_db: unknown, id: string) =>
    id === GEMIE ? { id, ownerOxyAccountId: OWNER, author: OWNER } : null,
  ),
}));
vi.mock('../../lib/calls/ownership.js', () => ({
  ownsGemie: vi.fn(async (user: string, gemie: string) => user === OWNER && gemie === GEMIE),
}));
vi.mock('../../lib/plan-access.js', () => ({
  getUserEntitlements: vi.fn(async () => ({ features: {} })),
}));

const { closePostgres, connectPostgres, getDb } = await import('../../db/index.js');
const T = await import('../../db/schema/calls.js');
const { agentMemories } = await import('../../db/schema/agent-memories.js');
const { setSmsSenderForTests } = await import('../../lib/calls/sms.js');
const { TRUSTED_NUMBERS_NOTICE_VERSION } = await import('../../domain/phone-access.js');
const callsRouter = (await import('../calls.js')).default;

const texts: string[] = [];
let server: http.Server;
let base: string;
beforeAll(async () => {
  if (!connectPostgres(process.env.DATABASE_URL)) throw new Error('DATABASE_URL is not set');
  const app = express();
  app.use(express.json());
  app.use('/calls', callsRouter);
  server = http.createServer(app);
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  setSmsSenderForTests({ send: async (_to, text) => void texts.push(text) });
});
afterAll(async () => {
  setSmsSenderForTests(undefined);
  const db = getDb();
  await db.delete(T.phonePolicies).where(eq(T.phonePolicies.ownerOxyUserId, OWNER));
  await db.delete(T.phoneTrustedNumbers).where(eq(T.phoneTrustedNumbers.ownerOxyUserId, OWNER));
  await db.delete(T.phoneChallenges).where(eq(T.phoneChallenges.ownerOxyUserId, OWNER));
  await db.delete(T.phoneUnlocks).where(eq(T.phoneUnlocks.dataControllerOwnerId, OWNER));
  await db.delete(T.phoneMessages).where(eq(T.phoneMessages.dataControllerOwnerId, OWNER));
  await db.delete(agentMemories).where(eq(agentMemories.oxyUserId, OWNER));
  await db.delete(T.calls).where(eq(T.calls.oxyUserId, OWNER));
  await new Promise((resolve) => server.close(resolve));
  await closePostgres();
});

async function call(
  method: string,
  path: string,
  who: string | null,
  body?: object,
  service = false,
) {
  const response = await fetch(`${base}/calls${path}`, {
    method,
    headers: {
      'content-type': 'application/json',
      ...(who ? { 'x-person': who } : {}),
      ...(service ? { 'x-service': '1' } : {}),
    },
    ...(body ? { body: JSON.stringify(body) } : {}),
  });
  const text = await response.text();
  return { status: response.status, body: text ? (JSON.parse(text) as any) : {} };
}

describe('who may use it', () => {
  it.each([
    ['GET', `/phone/${GEMIE}/access`],
    ['PUT', `/phone/${GEMIE}/access`],
    ['POST', `/phone/${GEMIE}/trusted-numbers`],
    ['GET', `/phone/${GEMIE}/messages`],
    ['GET', `/phone/${GEMIE}/memory`],
    ['GET', `/phone-data/export`],
    ['DELETE', `/phone-data`],
    ['POST', `/phone-unlocks/x/revoke`],
  ])('%s %s answers nobody without the person’s own session', async (method, path) => {
    expect((await call(method, path, null)).status).toBe(401);
    expect((await call(method, path, OWNER, undefined, true)).status).toBe(403);
  });

  it('is the owner’s alone', async () => {
    const stranger = `owner-${randomUUID()}`;
    expect((await call('GET', `/phone/${GEMIE}/access`, stranger)).status).toBe(404);
    expect(
      (await call('PUT', `/phone/${GEMIE}/access`, stranger, { accessMode: 'public' })).status,
    ).toBe(404);
    expect(
      (
        await call('POST', `/phone/${GEMIE}/trusted-numbers`, stranger, {
          phoneNumber: '+14155550100',
        })
      ).status,
    ).toBe(404);
    expect((await call('GET', `/phone/${GEMIE}/memory`, stranger)).status).toBe(404);
  });
});

describe('access settings', () => {
  it('starts as the system’s safest, and shows the notice to acknowledge', async () => {
    const { status, body } = await call('GET', `/phone/${GEMIE}/access`, OWNER);
    expect(status).toBe(200);
    expect(body.access.policy).toEqual({
      accessMode: 'public',
      trustedNumbersEnabled: false,
      perCallerMemory: false,
      recording: 'off',
    });
    expect(body.access.notice).toMatchObject({
      version: TRUSTED_NUMBERS_NOTICE_VERSION,
      text: expect.stringContaining('Caller numbers can be faked'),
    });
  });

  it('turns trusted numbers on only with the acknowledgement, and stores it', async () => {
    expect(
      (await call('PUT', `/phone/${GEMIE}/access`, OWNER, { trustedNumbersEnabled: true })).status,
    ).toBe(400);
    const done = await call('PUT', `/phone/${GEMIE}/access`, OWNER, {
      accessMode: 'mixed',
      trustedNumbersEnabled: true,
      acknowledgedNoticeVersion: TRUSTED_NUMBERS_NOTICE_VERSION,
    });
    expect(done.status).toBe(200);
    expect(done.body.access.policy).toMatchObject({
      accessMode: 'mixed',
      trustedNumbersEnabled: true,
    });
    expect(done.body.access.levels.gemie).toMatchObject({
      trustedNoticeVersion: TRUSTED_NUMBERS_NOTICE_VERSION,
      trustedAcknowledgedAt: expect.any(String),
    });
  });

  it('refuses recording on and unknown settings', async () => {
    expect((await call('PUT', `/phone/${GEMIE}/access`, OWNER, { recording: 'on' })).status).toBe(
      403,
    );
    expect(
      (await call('PUT', `/phone/${GEMIE}/access`, OWNER, { accessMode: 'everyone' })).status,
    ).toBe(400);
    expect((await call('PUT', `/phone/${GEMIE}/access`, OWNER, { surprise: true })).status).toBe(
      400,
    );
  });

  it('sets the owner’s defaults, which the gemie inherits', async () => {
    expect((await call('PUT', `/phone-defaults`, OWNER, { perCallerMemory: true })).status).toBe(
      204,
    );
    const { body } = await call('GET', `/phone/${GEMIE}/access`, OWNER);
    expect(body.access.policy.perCallerMemory).toBe(true);
    expect(body.access.levels.owner.perCallerMemory).toBe(true);
    expect(body.access.levels.gemie.perCallerMemory).toBeNull();
  });
});

describe('trusted numbers, unlocks and “not me”', () => {
  const number = '+14155550142';

  it('adds a number with a texted code, lists it, and removes it', async () => {
    const started = await call('POST', `/phone/${GEMIE}/trusted-numbers`, OWNER, {
      phoneNumber: number,
    });
    expect(started.status).toBe(201);
    const code = /(\d{6})/.exec(texts.at(-1) ?? '')?.[1] ?? '';
    expect(
      (
        await call('POST', `/phone/${GEMIE}/trusted-numbers/confirm`, OWNER, {
          challengeId: started.body.challengeId,
          code: '000000',
        })
      ).status,
    ).toBe(400);
    const confirmed = await call('POST', `/phone/${GEMIE}/trusted-numbers/confirm`, OWNER, {
      challengeId: started.body.challengeId,
      code,
    });
    expect(confirmed.status).toBe(200);
    const access = await call('GET', `/phone/${GEMIE}/access`, OWNER);
    expect(access.body.access.trustedNumbers).toMatchObject([
      { phoneNumber: number, appliesTo: 'this_gemie' },
    ]);
    expect(
      (
        await call(
          'DELETE',
          `/phone/${GEMIE}/trusted-numbers/${confirmed.body.trustedNumber.id}`,
          OWNER,
        )
      ).status,
    ).toBe(204);
    expect(
      (
        await call(
          'DELETE',
          `/phone/${GEMIE}/trusted-numbers/${confirmed.body.trustedNumber.id}`,
          OWNER,
        )
      ).status,
    ).toBe(404);
  });

  it('answers not_configured with no text sender', async () => {
    setSmsSenderForTests(null);
    try {
      expect(
        (await call('POST', `/phone/${GEMIE}/trusted-numbers`, OWNER, { phoneNumber: number }))
          .status,
      ).toBe(503);
    } finally {
      setSmsSenderForTests({ send: async (_to, text) => void texts.push(text) });
    }
  });

  it('shows the unlocks and revokes with one call', async () => {
    const [row] = await getDb()
      .insert(T.phoneUnlocks)
      .values({
        callId: `call_${randomUUID()}`,
        agentId: GEMIE,
        dataControllerOwnerId: OWNER,
        callerNumber: number,
        attestation: 'A',
        outcome: 'full',
        reason: 'trusted_number_attested',
      })
      .returning();
    const listed = await call('GET', `/phone/${GEMIE}/access`, OWNER);
    expect(listed.body.access.recentUnlocks[0]).toMatchObject({
      id: row!.id,
      outcome: 'full',
      attestation: 'A',
      flagged: false,
    });
    expect((await call('POST', `/phone-unlocks/${row!.id}/revoke`, OWNER)).status).toBe(204);
    expect(
      (await call('POST', `/phone-unlocks/${row!.id}/revoke`, `owner-${randomUUID()}`)).status,
    ).toBe(404);
    expect(
      (await call('GET', `/phone/${GEMIE}/access`, OWNER)).body.access.recentUnlocks[0].flagged,
    ).toBe(true);
  });
});

describe('memory, messages and the data callers left', () => {
  it('lists memory with its visibility, and the owner changes one item', async () => {
    const [item] = await getDb()
      .insert(agentMemories)
      .values({
        agentId: GEMIE,
        oxyUserId: OWNER,
        actorOxyAccountId: 'a',
        type: 'fact',
        content: 'We close on Sundays',
        source: 'user_stated',
      })
      .returning();
    const listed = await call('GET', `/phone/${GEMIE}/memory`, OWNER);
    expect(listed.body.memories).toMatchObject([{ id: item!.id, visibility: 'private' }]);
    expect(
      (
        await call('PUT', `/phone/${GEMIE}/memory/${item!.id}/visibility`, OWNER, {
          visibility: 'shareable',
        })
      ).status,
    ).toBe(204);
    expect((await call('GET', `/phone/${GEMIE}/memory`, OWNER)).body.memories[0].visibility).toBe(
      'shareable',
    );
    expect(
      (
        await call('PUT', `/phone/${GEMIE}/memory/${item!.id}/visibility`, OWNER, {
          visibility: 'everyone',
        })
      ).status,
    ).toBe(400);
    expect(
      (
        await call('PUT', `/phone/${GEMIE}/memory/nope/visibility`, OWNER, {
          visibility: 'private',
        })
      ).status,
    ).toBe(404);
  });

  it('exports and deletes what callers left, for the owner', async () => {
    await getDb().insert(T.phoneMessages).values({
      agentId: GEMIE,
      dataControllerOwnerId: OWNER,
      callerNumber: '+14155550333',
      text: 'call me',
    });
    const exported = await call('GET', `/phone-data/export`, OWNER);
    expect(exported.body.data.messages.map((row: any) => row.text)).toContain('call me');
    expect((await call('GET', `/phone/${GEMIE}/messages`, OWNER)).body.messages[0]).toMatchObject({
      text: 'call me',
    });
    const deleted = await call('DELETE', `/phone-data`, OWNER, { callerNumber: '+14155550333' });
    expect(deleted.body.deleted.messages).toBe(1);
    expect((await call('GET', `/phone-data/export`, OWNER)).body.data.messages).toEqual([]);
    expect((await call('DELETE', `/phone-data`, OWNER, { gemieId: 'not-mine' })).status).toBe(404);
  });
});
