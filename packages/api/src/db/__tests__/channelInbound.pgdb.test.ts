import { eq } from 'drizzle-orm';
import { afterAll, afterEach, beforeAll, describe, expect, it } from 'vitest';
import { closePostgres, connectPostgres, type ApiDatabase } from '../index';
import { upsertBotUser } from '../integrations/botRepository';
import {
  acceptChannelInbound,
  claimChannelInbound,
  claimStalledChannelInbound,
  enqueuePacedChannelInbound,
  purgeChannelInbound,
  renewChannelInbound,
  settleChannelInbound,
} from '../integrations/channelInboundRepository';
import { botUsers, bots, channelInbound } from '../schema/bots';

/**
 * The durable inbound queue, against a REAL server. What matters here is what a
 * mock cannot say: that the unique key really decides a duplicate, and that the
 * conditional UPDATEs really hand one row to one of several concurrent callers.
 */

let db: ApiDatabase;
let botId: string;
let botUserId: string;

beforeAll(async () => {
  // `bots.bot_token` is encrypted at rest; the codec needs a key to write one.
  process.env.TOKEN_ENCRYPTION_KEY ??= 'a'.repeat(64);
  const connected = connectPostgres(process.env.DATABASE_URL);
  if (!connected) throw new Error('DATABASE_URL is not set; vitest.pg.globalSetup.ts must run.');
  db = connected;
  const bot = (
    await db
      .insert(bots)
      .values({
        platform: 'ci-telegram',
        botId: 'ci-1',
        name: 'Inbound Bot',
        userId: 'ci-owner',
        botToken: 'tok',
        status: 'active',
      })
      .returning({ id: bots.id })
  )[0];
  if (!bot) throw new Error('bot not registered');
  botId = bot.id;
  const user = await upsertBotUser(db, {
    botId,
    platform: 'ci-telegram',
    platformUserId: 'ci-person',
    chatId: 'ci-chat',
  });
  botUserId = user.id;
});

afterAll(async () => closePostgres());
afterEach(async () => {
  await db.delete(channelInbound).where(eq(channelInbound.botId, botId));
  await db.update(botUsers).set({ inboundNextAt: null }).where(eq(botUsers.botId, botId));
});

let n = 0;
function input(text = 'hola') {
  n += 1;
  return {
    dedupeKey: `ci:${n}:${Math.random()}`,
    kind: 'system' as const,
    channelType: 'ci-telegram',
    botId,
    botUserId,
    message: { platformUserId: 'ci-person', chatId: 'ci-chat', text },
  };
}

const T0 = new Date('2026-11-09T12:00:00Z');
const at = (sec: number) => new Date(T0.getTime() + sec * 1000);
const stale = { maxAgeMs: 3_600_000, maxAttempts: 2, limit: 200 };

describe('acceptChannelInbound', () => {
  it('accepts a provider message only once, including a retry a day later', async () => {
    const msg = input();
    expect(await acceptChannelInbound(db, msg, T0)).toEqual(expect.any(String));
    expect(await acceptChannelInbound(db, msg, at(86_400))).toBeNull();
  });

  it('accepts distinct messages with identical text', async () => {
    const first = await acceptChannelInbound(db, input(), T0);
    const second = await acceptChannelInbound(db, input(), T0);
    expect(first).toEqual(expect.any(String));
    expect(second).toEqual(expect.any(String));
    expect(second).not.toBe(first);
  });
});

describe('claim and settle', () => {
  it('hands a received message to exactly one of several claimers', async () => {
    const id = await acceptChannelInbound(db, input(), T0);
    const results = await Promise.all(
      Array.from({ length: 6 }, () => claimChannelInbound(db, id ?? '', at(1))),
    );
    expect(results.filter(Boolean)).toHaveLength(1);
  });

  it('drops the text when the row settles', async () => {
    const id = (await acceptChannelInbound(db, input('secreto'), T0)) ?? '';
    const work = await claimChannelInbound(db, id, at(1));
    if (!work) throw new Error('row was not claimed');
    expect(await settleChannelInbound(db, work, 'done', at(2))).toBe(true);
    const [row] = await db.select().from(channelInbound).where(eq(channelInbound.id, id));
    expect(row).toMatchObject({ status: 'done', message: null });
  });
});

describe('claimStalledChannelInbound', () => {
  it('retakes a message whose worker went quiet, once, and counts the attempt', async () => {
    const id = (await acceptChannelInbound(db, input('quedó a medias'), T0)) ?? '';
    await claimChannelInbound(db, id, at(1)); // worker 1 starts, then dies
    const now = at(301);
    const results = await Promise.all(
      Array.from({ length: 6 }, () => claimStalledChannelInbound(db, { now, ...stale, botId })),
    );
    const winners = results.filter((r) => r.some((w) => w.id === id));
    expect(winners).toHaveLength(1);
    expect(winners[0]?.find((w) => w.id === id)).toMatchObject({
      attempts: 2,
      message: { text: 'quedó a medias' },
    });
  });

  it('extends the lease and fences an expired worker from renewing or reserving a send', async () => {
    const id = (await acceptChannelInbound(db, input(), T0)) ?? '';
    const first = await claimChannelInbound(db, id, at(0));
    if (!first) throw new Error('row was not claimed');
    expect(await renewChannelInbound(db, first, at(150))).toBe(true);
    expect(await claimStalledChannelInbound(db, { now: at(300), ...stale, botId })).toEqual([]);
    expect(await settleChannelInbound(db, first, 'done', at(450))).toBe(false);
    const [second] = await claimStalledChannelInbound(db, { now: at(450), ...stale, botId });
    expect(second?.leaseToken).not.toBe(first.leaseToken);
    expect(await renewChannelInbound(db, first, at(451))).toBe(false);
    expect(await settleChannelInbound(db, first, 'done', at(451))).toBe(false);
    expect(await settleChannelInbound(db, second, 'done', at(451))).toBe(true);
    expect(await claimStalledChannelInbound(db, { now: at(900), ...stale, botId })).toEqual([]);
  });

  it('fails, rather than retries, a message already attempted the maximum times', async () => {
    const id = (await acceptChannelInbound(db, input(), T0)) ?? '';
    await claimChannelInbound(db, id, at(1)); // attempt 1
    await claimStalledChannelInbound(db, { now: at(301), ...stale, botId }); // attempt 2
    const third = await claimStalledChannelInbound(db, { now: at(900), ...stale, botId });
    const exhausted = third.find((w) => w.id === id);
    expect(exhausted).toMatchObject({ exhausted: true, attempts: 2 });
    if (!exhausted) throw new Error('inbound needs failure delivery');
    expect(await settleChannelInbound(db, exhausted, 'failed', at(900))).toBe(true);
    const [row] = await db.select().from(channelInbound).where(eq(channelInbound.id, id));
    expect(row).toMatchObject({ status: 'failed', message: null });
  });

  it('recovers a queued message only once it is due and does not age out an admitted backlog', async () => {
    const ready = (await acceptChannelInbound(db, input(), at(-7200))) ?? '';
    const deferred = (await acceptChannelInbound(db, input(), at(310))) ?? '';
    const ids = (await claimStalledChannelInbound(db, { now: at(300), ...stale, botId })).map(
      (w) => w.id,
    );
    expect(ids).toContain(ready);
    expect(ids).not.toContain(deferred);
    expect(await claimChannelInbound(db, deferred, at(309))).toBeNull();
    expect(await claimChannelInbound(db, deferred, at(310))).toMatchObject({ id: deferred });
  });
});

describe('purgeChannelInbound', () => {
  it('drops old terminal rows and returns abandoned processing for failure delivery', async () => {
    const settled = (await acceptChannelInbound(db, input(), at(-7200))) ?? '';
    const work = await claimChannelInbound(db, settled, at(-7200));
    if (!work) throw new Error('row was not claimed');
    await settleChannelInbound(db, work, 'done', at(-7200));
    const abandonedInput = input();
    const abandoned = (await acceptChannelInbound(db, abandonedInput, at(-7200))) ?? '';
    await claimChannelInbound(db, abandoned, at(-7200));
    const live = (await acceptChannelInbound(db, input(), at(-10))) ?? '';
    await purgeChannelInbound(db, { now: T0, settledMs: 3_600_000 });
    const [exhausted] = await claimStalledChannelInbound(db, { now: T0, ...stale, botId });
    expect(exhausted).toMatchObject({ id: abandoned, exhausted: true });
    expect(await settleChannelInbound(db, exhausted, 'failed', T0)).toBe(true);
    const rows = await db.select().from(channelInbound);
    expect(rows.some((row) => row.id === settled)).toBe(false);
    expect(rows.find((row) => row.id === abandoned)).toMatchObject({
      status: 'failed',
      message: null,
    });
    expect(rows.find((row) => row.id === live)).toMatchObject({ status: 'processing' });
    expect(await acceptChannelInbound(db, abandonedInput, T0)).toBeNull();
  });
});

describe('verified sender pacing', () => {
  it('queues every new message, defers only the flooding sender, and ignores duplicate deliveries', async () => {
    const other = await upsertBotUser(db, {
      botId,
      platform: 'ci-telegram',
      platformUserId: 'other-sender',
      chatId: 'ci-chat',
    });
    const first = input();
    expect(await enqueuePacedChannelInbound(db, first, T0)).toMatchObject({ deferredMs: 0 });
    expect(await enqueuePacedChannelInbound(db, first, T0)).toBeNull();
    const flood = await Promise.all(
      Array.from({ length: 8 }, () => enqueuePacedChannelInbound(db, input(), T0)),
    );
    expect(flood.map((entry) => entry?.deferredMs).sort((a, b) => (a ?? 0) - (b ?? 0))).toEqual([
      0, 0, 0, 0, 0, 6000, 12000, 18000,
    ]);
    const unrelated = await enqueuePacedChannelInbound(
      db,
      {
        ...input(),
        botUserId: other.id,
        message: { ...first.message, platformUserId: 'other-sender' },
      },
      T0,
    );
    expect(unrelated).toMatchObject({ deferredMs: 0 });
    const waiting = flood.find((entry) => entry?.deferredMs === 6000);
    if (!waiting) throw new Error('sender was not paced');
    expect(await claimChannelInbound(db, waiting.id, at(5))).toBeNull();
    expect(await claimChannelInbound(db, waiting.id, at(6))).toMatchObject({ id: waiting.id });
  });
});
