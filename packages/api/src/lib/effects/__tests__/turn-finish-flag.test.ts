import { beforeEach, describe, expect, it, vi } from 'vitest';

/**
 * `EFFECT_OUTBOX_ENABLED` decides where a finished turn's side effects are written. Off, the
 * direct path runs exactly as it always did and nothing touches the outbox; on, the outbox row is
 * the only thing written and the hold is treated as settled so the release point does not refund.
 */

const mocks = vi.hoisted(() => ({
  finalizeCredits: vi.fn(),
  queueCreditSettlement: vi.fn(),
  queueDisconnectNotification: vi.fn(),
  sendNotification: vi.fn(),
  recordUsage: vi.fn(),
}));

vi.mock('../../credits-manager.js', () => ({ finalizeCredits: mocks.finalizeCredits }));
vi.mock('../turn-finish.js', () => ({
  queueCreditSettlement: mocks.queueCreditSettlement,
  queueDisconnectNotification: mocks.queueDisconnectNotification,
}));
vi.mock('../../notification-service.js', () => ({ sendNotification: mocks.sendNotification }));
vi.mock('../../../middleware/api-key-rate-limit.js', () => ({ recordUsage: mocks.recordUsage }));
vi.mock('../../credit-anomaly.js', () => ({ detectCreditAnomaly: vi.fn(async () => null) }));
vi.mock('../../conversation-saver.js', () => ({}));
vi.mock('../../hooks/index.js', () => ({ runAfterChatHooks: vi.fn() }));
vi.mock('../../autonomy/runtime.js', () => ({ runAutonomyAfterChat: vi.fn() }));
vi.mock('../../../db/index.js', () => ({ getDb: vi.fn() }));
vi.mock('../../../db/chat/conversationRepository.js', () => ({}));
vi.mock('../../../db/chat/messageRepository.js', () => ({}));
vi.mock('../../logger.js', () => ({
  log: { v1: { info: vi.fn(), warn: vi.fn(), error: vi.fn() } },
}));

import { finalizeChatCredits, notifyDisconnectedClient } from '../../chat-lifecycle.js';

const reservation = {
  userId: 'u1',
  operationId: 'op-1',
  creditsReserved: 5,
  initialFreeCredits: 10,
  initialPaidCredits: 0,
  grantKind: 'free',
} as never;

const ctx = {
  userId: 'u1',
  modelId: 'publisher/model',
  creditReservation: reservation,
  tokenUsage: { promptTokens: 10, completionTokens: 5, totalTokens: 15 },
} as never;

const req = {} as never;

beforeEach(() => {
  vi.clearAllMocks();
  delete process.env.EFFECT_OUTBOX_ENABLED;
  mocks.finalizeCredits.mockResolvedValue({ creditsCharged: 3, creditsRemaining: 97 });
  mocks.queueCreditSettlement.mockResolvedValue(3);
  mocks.queueDisconnectNotification.mockResolvedValue(undefined);
  mocks.sendNotification.mockResolvedValue({});
  mocks.recordUsage.mockResolvedValue(undefined);
});

describe('with the flag off (the default)', () => {
  it('settles the credits directly and writes nothing to the outbox', async () => {
    const settlement = { creditsSettled: false };

    const result = await finalizeChatCredits(ctx, req, settlement);

    expect(mocks.finalizeCredits).toHaveBeenCalledTimes(1);
    expect(mocks.queueCreditSettlement).not.toHaveBeenCalled();
    expect(result).toMatchObject({ creditsCharged: 3, creditsRemaining: 97 });
    expect(settlement.creditsSettled).toBe(true);
  });

  it('sends the disconnect notification directly', () => {
    notifyDisconnectedClient('u1', 'conv-1', 'Here is your answer', 'req-1');
    expect(mocks.sendNotification).toHaveBeenCalledTimes(1);
    expect(mocks.queueDisconnectNotification).not.toHaveBeenCalled();
  });

  it.each(['false', '0', '', 'yes'])('stays off for EFFECT_OUTBOX_ENABLED=%j', async (value) => {
    process.env.EFFECT_OUTBOX_ENABLED = value;
    await finalizeChatCredits(ctx, req, { creditsSettled: false });
    expect(mocks.finalizeCredits).toHaveBeenCalledTimes(1);
    expect(mocks.queueCreditSettlement).not.toHaveBeenCalled();
  });
});

describe('with the flag on', () => {
  beforeEach(() => {
    process.env.EFFECT_OUTBOX_ENABLED = 'true';
  });

  it('queues the settlement instead of running it, and does not know the balance yet', async () => {
    const settlement = { creditsSettled: false };

    const result = await finalizeChatCredits(ctx, req, settlement, null);

    expect(mocks.finalizeCredits).not.toHaveBeenCalled();
    expect(mocks.queueCreditSettlement).toHaveBeenCalledWith(
      reservation,
      { promptTokens: 10, completionTokens: 5, totalTokens: 15 },
      'publisher/model',
    );
    expect(result).toMatchObject({ creditsCharged: 3, creditsRemaining: null });
    // Durable now, so the handler's release point must not refund the hold on top of it.
    expect(settlement.creditsSettled).toBe(true);
    expect(mocks.recordUsage).toHaveBeenCalledWith(req, 200, 15, undefined, 3);
  });

  it('leaves the hold unsettled, to be refunded, when the row cannot be written', async () => {
    mocks.queueCreditSettlement.mockRejectedValue(new Error('database unavailable'));
    const settlement = { creditsSettled: false };

    await finalizeChatCredits(ctx, req, settlement);

    expect(settlement.creditsSettled).toBe(false);
    expect(mocks.finalizeCredits).not.toHaveBeenCalled();
  });

  it('settles directly a hold the ledger does not track, as before', async () => {
    const legacy = {
      ...(ctx as object),
      creditReservation: { ...(reservation as object), operationId: undefined },
    } as never;
    await finalizeChatCredits(legacy, req, { creditsSettled: false });
    expect(mocks.finalizeCredits).toHaveBeenCalledTimes(1);
    expect(mocks.queueCreditSettlement).not.toHaveBeenCalled();
  });

  it('queues the disconnect notification under the turn it answers', () => {
    notifyDisconnectedClient('u1', 'conv-1', 'Here is your answer', 'req-1');
    expect(mocks.queueDisconnectNotification).toHaveBeenCalledWith({
      turnKey: 'req-1',
      userId: 'u1',
      conversationId: 'conv-1',
      assistantResponse: 'Here is your answer',
    });
    expect(mocks.sendNotification).not.toHaveBeenCalled();
  });
});
