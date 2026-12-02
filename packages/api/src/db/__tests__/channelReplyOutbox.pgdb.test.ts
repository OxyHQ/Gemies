import { randomUUID } from 'node:crypto';
import { eq } from 'drizzle-orm';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { dispatchChannelReply, drainChannelReplies } from '../../lib/channels/reply-dispatcher.js';
import type { ChannelId, ChannelOutboundAdapter } from '../../lib/channels/types.js';
import { closePostgres, connectPostgres } from '../index.js';
import { upsertBotUser } from '../integrations/botRepository.js';
import {
  acceptChannelInbound,
  claimChannelInbound,
  claimStalledChannelInbound,
} from '../integrations/channelInboundRepository.js';
import {
  CHANNEL_REPLY_LEASE_MS,
  CHANNEL_REPLY_MAX_ATTEMPTS,
  WHATSAPP_UNCERTAIN_MS,
  claimChannelReplies,
  recordChannelReplyAccepted,
  recordDiscordReplyReceipt,
  recordWhatsAppReplyStatus,
  replyRetryDelay,
  reserveChannelReply,
  withChannelReplyLease,
} from '../integrations/channelReplyRepository.js';
import { bots, channelInbound } from '../schema/bots.js';
import { channelReplies } from '../schema/channel-replies.js';
import { notifications } from '../schema/notifications.js';

const sendText = vi.fn<ChannelOutboundAdapter['sendText']>();
const findSentReply = vi.fn<NonNullable<ChannelOutboundAdapter['findSentReply']>>();
vi.mock('../../lib/channels/outbound.js', () => ({
  channelOutbound: (platform: ChannelId) => ({
    sendText,
    ...(platform === 'slack' ? { findSentReply } : {}),
  }),
}));

let db: NonNullable<ReturnType<typeof connectPostgres>>;
let botId: string;
let botUserId: string;
let time: number;
const owner = 'shared-outbox-test-owner';
const now = () => new Date(time);
const advance = (ms: number) => {
  time += ms;
};
const drain = () => drainChannelReplies(db, { now });
const readInbound = async (id: string) =>
  (await db.select().from(channelInbound).where(eq(channelInbound.id, id)))[0];
const readChunks = (id: string) =>
  db
    .select()
    .from(channelReplies)
    .where(eq(channelReplies.inboundId, id))
    .orderBy(channelReplies.chunkIndex);

beforeAll(async () => {
  process.env.TOKEN_ENCRYPTION_KEY ??= 'a'.repeat(64);
  const connected = connectPostgres(process.env.DATABASE_URL);
  if (!connected) throw new Error('DATABASE_URL must point to the Vitest database');
  db = connected;
  const [bot] = await db
    .insert(bots)
    .values({
      platform: 'outbox-test',
      botId: 'outbox-test',
      name: 'Outbox',
      botToken: 'test-token',
      status: 'active',
    })
    .returning({ id: bots.id });
  botId = bot.id;
  const sender = await upsertBotUser(db, {
    botId,
    platform: 'outbox-test',
    platformUserId: 'sender',
    chatId: 'chat',
  });
  botUserId = sender.id;
});
afterAll(async () => closePostgres());
beforeEach(() => {
  time = new Date('2025-01-01T00:00:00Z').getTime();
  sendText.mockReset();
  sendText.mockResolvedValue({ channel: 'discord', ok: true, messageId: 'provider-reply' });
  findSentReply.mockReset();
});
afterEach(async () => {
  await db.delete(channelInbound).where(eq(channelInbound.botId, botId));
  await db.delete(notifications).where(eq(notifications.oxyUserId, owner));
});

async function reserve(platform: ChannelId = 'discord', chunks = ['reply']) {
  const id = await acceptChannelInbound(
    db,
    {
      dedupeKey: randomUUID(),
      kind: 'system',
      channelType: platform,
      botId,
      botUserId,
      message: { platformUserId: 'sender', chatId: 'chat', text: 'request' },
    },
    now(),
  );
  if (!id) throw new Error('inbound was not accepted');
  const work = await claimChannelInbound(db, id, now());
  if (!work) throw new Error('inbound was not claimed');
  expect(
    await reserveChannelReply(db, work, { platform, chunks, ownerOxyUserId: owner }, now()),
  ).toBe(true);
  return id;
}

describe('durable shared-bot replies', () => {
  it('recovers a crash after reserve and marks inbound done only after one send', async () => {
    const id = await reserve();
    expect(await readInbound(id)).toMatchObject({ status: 'reply_pending', message: null });
    expect(sendText).not.toHaveBeenCalled();
    advance(6 * 60_000);
    const turns = await claimStalledChannelInbound(db, {
      now: now(),
      maxAgeMs: 3_600_000,
      maxAttempts: 2,
      limit: 5,
    });
    expect(turns.some((turn) => turn.id === id)).toBe(false);
    await Promise.all([drain(), drain()]);
    await drain();
    expect(sendText).toHaveBeenCalledTimes(1);
    expect(await readInbound(id)).toMatchObject({ status: 'done' });
    expect(await readChunks(id)).toMatchObject([
      { status: 'delivered', providerMessageId: 'provider-reply', body: null },
    ]);
  });

  it('recovers a Slack post accepted before the worker died without resending', async () => {
    sendText.mockRejectedValueOnce(new Error('worker died after Slack accepted the POST'));
    findSentReply.mockResolvedValueOnce('original-ts');
    const id = await reserve('slack');
    await drain();
    expect(await readChunks(id)).toMatchObject([
      { status: 'sending', attempts: 1, providerMessageId: null },
    ]);
    expect(await readInbound(id)).toMatchObject({ status: 'reply_pending' });
    advance(CHANNEL_REPLY_LEASE_MS);
    await drain();
    expect(sendText).toHaveBeenCalledTimes(1);
    expect(findSentReply).toHaveBeenCalledExactlyOnceWith(
      expect.objectContaining({
        to: 'chat',
        delivery: expect.objectContaining({ id: expect.any(String) }),
      }),
      expect.any(Date),
    );
    expect(await readChunks(id)).toMatchObject([
      { status: 'delivered', providerMessageId: 'original-ts' },
    ]);
    expect(await readInbound(id)).toMatchObject({ status: 'done' });
  });

  it('fails visibly when Slack history cannot resolve an uncertain post', async () => {
    sendText.mockResolvedValueOnce({
      channel: 'slack',
      ok: false,
      error: 'Slack did not acknowledge the reply.',
      uncertain: true,
    });
    findSentReply.mockRejectedValue(new Error('Slack history is unavailable for this reply.'));
    const id = await reserve('slack');
    await drain();
    for (let attempt = 0; attempt < CHANNEL_REPLY_MAX_ATTEMPTS; attempt++) {
      advance(120_001);
      await drain();
    }
    expect(sendText).toHaveBeenCalledTimes(1);
    expect(await readChunks(id)).toMatchObject([
      { status: 'failed', lastError: 'Slack history is unavailable for this reply.' },
    ]);
    expect(await readInbound(id)).toMatchObject({ status: 'failed' });
  });

  it('recovers Discord acceptance via a gateway receipt or the same nonce on retry', async () => {
    const lostAcknowledgement = new Error('worker died after Discord accepted the POST');
    sendText.mockRejectedValueOnce(lostAcknowledgement).mockRejectedValueOnce(lostAcknowledgement);
    const id = await reserve();
    await drain();
    const [post] = await readChunks(id);
    await recordDiscordReplyReceipt(db, {
      nonce: post.id,
      chatId: 'chat',
      messageId: 'gateway-id',
    });
    expect(await readChunks(id)).toMatchObject([
      { status: 'delivered', providerMessageId: 'gateway-id' },
    ]);
    const second = await reserve();
    await drain();
    const initialRequest = sendText.mock.lastCall?.[0];
    advance(CHANNEL_REPLY_LEASE_MS);
    await drain();
    expect(sendText).toHaveBeenCalledTimes(3);
    expect(sendText.mock.lastCall?.[0].delivery?.id).toBe(initialRequest?.delivery?.id);
    expect(await readChunks(second)).toMatchObject([
      { status: 'delivered', providerMessageId: 'provider-reply' },
    ]);
  });

  it('correlates a signed WhatsApp status when the HTTP acknowledgement was lost', async () => {
    sendText.mockRejectedValueOnce(new Error('worker died after Meta accepted the POST'));
    const id = await reserve('whatsapp');
    await drain();
    const [post] = await readChunks(id);
    advance(CHANNEL_REPLY_LEASE_MS);
    await drain();
    expect(sendText).toHaveBeenCalledTimes(1);
    await recordWhatsAppReplyStatus(
      db,
      { messageId: 'wamid.original', marker: `${post.id}.1`, status: 'sent' },
      now(),
    );
    expect(await readChunks(id)).toMatchObject([
      { providerMessageId: 'wamid.original', status: 'reserved' },
    ]);
    expect(await readInbound(id)).toMatchObject({ status: 'reply_pending' });
    advance(WHATSAPP_UNCERTAIN_MS);
    await drain();
    expect(sendText).toHaveBeenCalledTimes(1);
    await recordWhatsAppReplyStatus(
      db,
      { messageId: 'wamid.original', status: 'delivered' },
      now(),
    );
    expect(await readChunks(id)).toMatchObject([
      { providerMessageId: 'wamid.original', status: 'delivered' },
    ]);
    expect(await readInbound(id)).toMatchObject({ status: 'done' });
  });

  it('retries WhatsApp after a failed provider status and ignores repeat failures for the old ID', async () => {
    sendText
      .mockResolvedValueOnce({ channel: 'whatsapp', ok: true, messageId: 'wamid.failed' })
      .mockResolvedValueOnce({ channel: 'whatsapp', ok: true, messageId: 'wamid.new' });
    const id = await reserve('whatsapp');
    await drain();
    const [post] = await readChunks(id);
    const event = { messageId: 'wamid.failed', marker: `${post.id}.1`, status: 'failed' as const };
    await recordWhatsAppReplyStatus(db, event, now());
    advance(10_001);
    await drain();
    await recordWhatsAppReplyStatus(db, event, now());
    expect(sendText).toHaveBeenCalledTimes(2);
    expect(await readChunks(id)).toMatchObject([
      { providerMessageId: 'wamid.new', status: 'reserved' },
    ]);
    await recordWhatsAppReplyStatus(db, { messageId: 'wamid.new', status: 'read' }, now());
    expect(await readInbound(id)).toMatchObject({ status: 'done' });
  });

  it('waits for a known WhatsApp ID without retransmitting it after the confirmation window', async () => {
    sendText.mockResolvedValueOnce({ channel: 'whatsapp', ok: true, messageId: 'wamid.awaiting' });
    const id = await reserve('whatsapp');
    await drain();
    advance(15 * 60_000 - 1);
    await drain();
    expect(await readInbound(id)).toMatchObject({ status: 'reply_pending' });
    advance(1);
    await drain();
    expect(sendText).toHaveBeenCalledTimes(1);
    expect(await readChunks(id)).toMatchObject([
      {
        status: 'failed',
        attempts: 1,
        providerMessageId: 'wamid.awaiting',
        lastError: 'WhatsApp accepted this reply but did not confirm delivery within 15 minutes.',
      },
    ]);
  });

  it('fences a stale retry worker from posting or settling after takeover', async () => {
    sendText.mockResolvedValueOnce({
      channel: 'discord',
      ok: false,
      error: 'temporarily unavailable',
    });
    const id = await reserve();
    await drain();
    advance(10_001);
    const staleClock = now();
    const [stale] = await claimChannelReplies(db, 5, staleClock);
    advance(CHANNEL_REPLY_LEASE_MS);
    const [winner] = await claimChannelReplies(db, 5, now());
    expect(stale.leaseToken).not.toBe(winner.leaseToken);
    const staleSettle = vi.fn((tx, row) => recordChannelReplyAccepted(tx, row, 'stale-id', now()));
    await withChannelReplyLease(db, stale, staleSettle, staleClock);
    await Promise.all([
      dispatchChannelReply(db, stale, { now: () => staleClock }),
      dispatchChannelReply(db, winner, { now }),
    ]);
    expect(staleSettle).not.toHaveBeenCalled();
    expect(sendText).toHaveBeenCalledTimes(2);
    expect(await readChunks(id)).toMatchObject([
      { providerMessageId: 'provider-reply', status: 'delivered' },
    ]);
  });

  it('stops at the attempt budget and notifies the owner with the failure reason', async () => {
    sendText.mockResolvedValue({
      channel: 'discord',
      ok: false,
      error: 'Discord rejected the reply (HTTP 403).',
    });
    const id = await reserve('discord', ['first', 'second']);
    for (let attempt = 1; attempt <= CHANNEL_REPLY_MAX_ATTEMPTS; attempt++) {
      await drain();
      advance(120_001);
    }
    await drain();
    expect(sendText).toHaveBeenCalledTimes(CHANNEL_REPLY_MAX_ATTEMPTS);
    expect(await readChunks(id)).toMatchObject([
      {
        status: 'failed',
        attempts: CHANNEL_REPLY_MAX_ATTEMPTS,
        body: null,
        lastError: 'Discord rejected the reply (HTTP 403).',
      },
      { status: 'failed', attempts: 0, body: null },
    ]);
    expect(await readInbound(id)).toMatchObject({ status: 'failed' });
    expect(
      await db.select().from(notifications).where(eq(notifications.oxyUserId, owner)),
    ).toMatchObject([
      {
        type: 'integration_event',
        body: 'Discord rejected the reply (HTTP 403).',
        channels: ['in_app'],
      },
    ]);
  });

  it('resumes the first undelivered chunk after backoff without repeating previous chunks', async () => {
    sendText
      .mockResolvedValueOnce({ channel: 'discord', ok: true, messageId: 'first' })
      .mockResolvedValueOnce({ channel: 'discord', ok: false, error: 'Discord is busy' });
    const id = await reserve('discord', ['one', 'two', 'three']);
    await drain();
    await drain();
    const chunks = await readChunks(id);
    expect(chunks.map(({ status }) => status)).toEqual(['delivered', 'reserved', 'reserved']);
    expect(chunks[1].nextAttemptAt.getTime() - time).toBeGreaterThanOrEqual(5000);
    expect(await readInbound(id)).toMatchObject({ status: 'reply_pending' });
    advance(4999);
    await drain();
    expect(sendText).toHaveBeenCalledTimes(2);
    advance(5001);
    await drain();
    await drain();
    expect(sendText.mock.calls.map(([ctx]) => ctx.text)).toEqual(['one', 'two', 'two', 'three']);
    expect(await readInbound(id)).toMatchObject({ status: 'done' });
  });

  it('doubles the delay within the jitter window up to the two-minute ceiling', () => {
    expect([1, 2, 3, 4, 5, 6].map((attempt) => replyRetryDelay(attempt, 1))).toEqual([
      10_000, 20_000, 40_000, 80_000, 120_000, 120_000,
    ]);
    expect(replyRetryDelay(5, 0)).toBe(60_000);
    expect(replyRetryDelay(5, 0.5)).toBe(90_000);
  });
});
