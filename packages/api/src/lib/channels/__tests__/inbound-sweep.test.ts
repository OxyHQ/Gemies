import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { ChannelInboundWork } from '../../../db/integrations/channelInboundRepository.js';
import type { processChannelMessage as HandleMessage } from '../inbound-handlers.js';

const leaseMs = 5 * 60_000;
const claim = vi.fn();
const claimStalled = vi.fn();
const renew = vi.fn();
const settle = vi.fn();
const purge = vi.fn();
const findBotUserById = vi.fn();
const processChannelMessage = vi.fn<typeof HandleMessage>();
const send = vi.fn();

vi.mock('../../../db/index.js', () => ({ getDb: () => ({}) }));
vi.mock('../../../db/integrations/botRepository.js', () => ({
  findBotUserById,
  findBotById: () => Promise.resolve({ id: 'bot-1', status: 'active', userId: null }),
}));
vi.mock('../../../db/integrations/channelInboundRepository.js', () => ({
  CHANNEL_INBOUND_LEASE_MS: leaseMs,
  claimChannelInbound: claim,
  claimStalledChannelInbound: claimStalled,
  renewChannelInbound: renew,
  settleChannelInbound: settle,
  purgeChannelInbound: purge,
}));
vi.mock('../inbound-handlers.js', () => ({ processChannelMessage }));
vi.mock('../outbound.js', () => ({ sendChannelMessage: send }));

const { processAcceptedChannelInbound, reapStalledChannelInbound } = await import(
  '../inbound-sweep.js'
);

const work: ChannelInboundWork = {
  id: 'in-1',
  leaseToken: 'attempt-1',
  channelType: 'discord',
  botId: 'bot-1',
  botUserId: 'bu-1',
  createdAt: new Date(0),
  message: { platformUserId: 'p', chatId: 'c', text: 'hola' },
  attempts: 1,
};

let state: 'received' | 'processing' | 'done' | 'failed';
let holder: ChannelInboundWork;
let renewedAt: number;
const markClaimed = () => {
  state = 'processing';
  renewedAt = Date.now();
  return holder;
};
const owns = (candidate: ChannelInboundWork) =>
  state === 'processing' &&
  candidate.leaseToken === holder.leaseToken &&
  Date.now() - renewedAt < leaseMs;

function deferred() {
  let resolve!: () => void;
  const promise = new Promise<void>((complete) => {
    resolve = complete;
  });
  return { promise, resolve };
}

async function reply({ sendReply }: Parameters<typeof HandleMessage>[0]) {
  await sendReply('an answer');
}

beforeEach(() => {
  vi.resetAllMocks();
  vi.useFakeTimers({ toFake: ['Date', 'setTimeout', 'clearTimeout'] });
  vi.setSystemTime(0);
  state = 'received';
  holder = work;
  renewedAt = 0;
  claim.mockImplementation(async () => (state === 'received' ? markClaimed() : null));
  claimStalled.mockImplementation(async () => {
    if (state !== 'processing' || Date.now() - renewedAt < leaseMs) return [];
    holder = { ...holder, leaseToken: 'attempt-2', attempts: 2 };
    return [markClaimed()];
  });
  renew.mockImplementation(async (_db, candidate) => {
    if (!owns(candidate)) return false;
    renewedAt = Date.now();
    return true;
  });
  settle.mockImplementation(async (_db, candidate, status) => {
    if (!owns(candidate)) return false;
    state = status;
    return true;
  });
  findBotUserById.mockResolvedValue({ id: 'bu-1', botId: 'bot-1' });
  processChannelMessage.mockImplementation(reply);
  send.mockResolvedValue([{ ok: true }]);
});

afterEach(() => vi.useRealTimers());

describe('inbound sweep', () => {
  it('renews a turn beyond the old two-minute stall window and sends once across a sweep', async () => {
    processChannelMessage.mockImplementationOnce(async (input) => {
      await new Promise((resolve) => setTimeout(resolve, 150_000));
      await reply(input);
    });
    const running = processAcceptedChannelInbound(work.id);
    await vi.advanceTimersByTimeAsync(130_000);
    expect(renewedAt).toBe(120_000);
    expect(await reapStalledChannelInbound()).toBe(0);
    expect(send).not.toHaveBeenCalled();
    await vi.advanceTimersByTimeAsync(20_000);
    await running;
    expect(processChannelMessage).toHaveBeenCalledTimes(1);
    expect(send).toHaveBeenCalledExactlyOnceWith('discord', 'c', 'an answer', expect.anything());
  });

  it('fences the send even when a worker loses the lease between heartbeats', async () => {
    const finish = deferred();
    const started = deferred();
    processChannelMessage.mockImplementationOnce(async (input) => {
      started.resolve();
      await finish.promise;
      await input.sendReply('stale answer');
    });
    const running = processAcceptedChannelInbound(work.id);
    await started.promise;
    // Move the database clock ahead and let the other instance claim the row before the
    // original worker resumes or has another chance to heartbeat.
    renewedAt = -leaseMs;
    const reclaimed = await claimStalled();
    finish.resolve();
    await running;
    expect(reclaimed).toHaveLength(1);
    expect(send).not.toHaveBeenCalled();
    expect(state).toBe('processing');
    expect(owns(reclaimed[0])).toBe(true);
  });

  it('never retries a reply accepted by the provider before the worker can finish', async () => {
    const providerAccepted = deferred();
    send.mockImplementationOnce(() => {
      providerAccepted.resolve();
      // The provider accepted the reply, but the worker never got its response.
      return new Promise(() => {});
    });
    const running = processAcceptedChannelInbound(work.id);
    await providerAccepted.promise;
    expect(state).toBe('done');
    await vi.advanceTimersByTimeAsync(leaseMs + 1);
    await running;
    expect(await reapStalledChannelInbound()).toBe(0);
    await processAcceptedChannelInbound(work.id);
    expect(processChannelMessage).toHaveBeenCalledTimes(1);
    expect(send).toHaveBeenCalledTimes(1);
  });

  it('fails a message whose person is gone', async () => {
    findBotUserById.mockResolvedValue(null);
    await processAcceptedChannelInbound(work.id);
    expect(processChannelMessage).not.toHaveBeenCalled();
    expect(state).toBe('failed');
  });
});
