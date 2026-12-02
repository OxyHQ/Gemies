import { expect, it, vi } from 'vitest';

vi.mock('../../../db/index.js', () => ({ getDb: () => ({}) }));
vi.mock('../../../db/integrations/botRepository.js', () => ({
  findSystemBot: vi.fn(async () => ({ id: 'bot' })),
  upsertBotUser: vi.fn(async () => ({ id: 'verified-sender' })),
}));
vi.mock('../../../db/integrations/channelInboundRepository.js', () => ({
  enqueuePacedChannelInbound: vi.fn(async () => ({ id: 'durable-message', deferredMs: 6000 })),
}));
vi.mock('../bindings.js', () => ({
  bindingCommand: (message: unknown) => message,
  channelMessageAllowed: () => true,
}));
vi.mock('../../observability/metrics.js', () => ({ channelAdmissionLimited: vi.fn() }));

import { log } from '../../logger.js';
import { channelAdmissionLimited } from '../../observability/metrics.js';
import { enqueueSystemBotMessage } from '../accept-inbound.js';

it('reports a sender deferral and returns the persisted inbound id for acknowledgement', async () => {
  const warn = vi.spyOn(log.webhook, 'warn');
  const admitted = await enqueueSystemBotMessage('discord', {
    chatId: 'chat',
    platformUserId: 'sender',
    messageId: 'message',
    text: 'example',
  });
  expect(admitted).toBe('durable-message');
  expect(warn).toHaveBeenCalledWith(
    { channelType: 'discord', inboundId: admitted, deferredMs: 6000 },
    'Channel inbound deferred by sender rate limit',
  );
  expect(channelAdmissionLimited).toHaveBeenCalledWith('deferred', 'discord');
  warn.mockRestore();
});
