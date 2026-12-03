import { AxiosError } from 'axios';
import { beforeEach, describe, expect, it, vi } from 'vitest';

/**
 * A coding agent's checkpoints (ADR 0052): read per conversation, and a revert whose refusal is an
 * answer to word rather than a failure.
 */

const state = vi.hoisted(() => ({ post: vi.fn(), get: vi.fn() }));

vi.mock('@/shared/api/client', () => ({ default: { post: state.post, get: state.get } }));
vi.mock('@/shared/i18n/i18n-store', () => ({
  useI18nStore: { getState: () => ({ locale: 'es-ES' }) },
}));
// The SDK's runtime pulls in React Native; only its reading of a refusal matters here.
vi.mock('@gemies/sdk/runtime', async () => ({
  turnRevertRefusalOf: (await import('../../../../../../sdk/src/runtime/thread/checkpoints'))
    .turnRevertRefusalOf,
}));

import {
  listTurnCheckpoints,
  revertTurnCheckpoint,
} from '@/features/chat/runtime/turn-checkpoints';

const status = (code: number, data: unknown = {}) =>
  new AxiosError('failed', 'ERR_BAD_REQUEST', undefined, undefined, {
    status: code,
    data,
    statusText: '',
    headers: {},
    config: {} as never,
  });

beforeEach(() => {
  state.post.mockReset();
  state.get.mockReset();
});

describe('turn checkpoints', () => {
  it('lists those of one conversation, with the agent’s id escaped', async () => {
    const list = { revertAvailable: false, checkpoints: [] };
    state.get.mockResolvedValue({ data: list });
    expect(await listTurnCheckpoints('agent 1', 'conv-1')).toEqual(list);
    expect(state.get).toHaveBeenCalledWith('/agents/external/agent%201/checkpoints', {
      params: { conversationId: 'conv-1' },
    });
  });

  it('reverts one, in the person’s language', async () => {
    state.post.mockResolvedValue({ data: { reverted: ['c1'], paths: ['a.ts'] } });
    expect(await revertTurnCheckpoint('a-1', 'c/1')).toEqual({ ok: true, paths: ['a.ts'] });
    expect(state.post).toHaveBeenCalledWith('/agents/external/a-1/checkpoints/c%2F1/revert', {
      locale: 'es-ES',
    });
  });

  it.each([
    [status(409, { reason: 'conflict' }), 'conflict'],
    [status(409, { reason: 'something new' }), 'failed'],
    [status(503), 'offline'],
  ])('answers a refusal (%#)', async (error, reason) => {
    state.post.mockRejectedValue(error);
    expect(await revertTurnCheckpoint('a-1', 'c-1')).toEqual({ ok: false, reason });
  });

  it('throws any other failure', async () => {
    state.post.mockRejectedValue(status(500));
    await expect(revertTurnCheckpoint('a-1', 'c-1')).rejects.toThrow('failed');
  });
});
