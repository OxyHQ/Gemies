import { AxiosError } from 'axios';
import { beforeEach, describe, expect, it, vi } from 'vitest';

/**
 * The person's answer to a coding CLI that asked to run something on their computer (ADR 0043 §5):
 * one POST for one request of one external agent, and a question that is no longer open reads as
 * such instead of as a failure to retry.
 */

const state = vi.hoisted(() => ({ post: vi.fn(), get: vi.fn(), delete: vi.fn() }));

vi.mock('@/shared/api/client', () => ({
  default: { post: state.post, get: state.get, delete: state.delete },
}));
// The SDK's runtime pulls in React Native; only its error class matters here.
vi.mock('@gemies/sdk/runtime', () => ({
  ApprovalExpiredError: class ApprovalExpiredError extends Error {},
}));

import { ApprovalExpiredError } from '@gemies/sdk/runtime';
import {
  decideApproval,
  listApprovalGrants,
  revokeApprovalGrant,
} from '@/features/chat/runtime/decide-approval';

const status = (code: number) =>
  new AxiosError('failed', 'ERR_BAD_REQUEST', undefined, undefined, {
    status: code,
    data: {},
    statusText: '',
    headers: {},
    config: {} as never,
  });

beforeEach(() => {
  state.post.mockReset();
  state.get.mockReset();
  state.delete.mockReset();
});

describe('decideApproval', () => {
  it('posts the decision to the request of that agent, with its ids escaped', async () => {
    state.post.mockResolvedValue({ status: 204 });
    await decideApproval('req/1', 'agent 1', 'allow');
    expect(state.post).toHaveBeenCalledExactlyOnceWith(
      '/agents/external/agent%201/approvals/req%2F1',
      {
        decision: 'allow',
      },
    );
  });

  it('sends a denial as a denial', async () => {
    state.post.mockResolvedValue({ status: 204 });
    await decideApproval('r-1', 'a-1', 'deny');
    expect(state.post).toHaveBeenCalledWith(expect.any(String), { decision: 'deny' });
  });

  it('sends the richer answers with what goes with them, and nothing that was not given', async () => {
    state.post.mockResolvedValue({ status: 204 });
    await decideApproval('r-1', 'a-1', 'allow_session', { optionId: 'allow_session' });
    expect(state.post).toHaveBeenLastCalledWith(expect.any(String), {
      decision: 'allow_session',
      optionId: 'allow_session',
    });
    await decideApproval('r-1', 'a-1', 'deny', { optionId: 'no', feedback: 'use bun' });
    expect(state.post).toHaveBeenLastCalledWith(expect.any(String), {
      decision: 'deny',
      optionId: 'no',
      feedback: 'use bun',
    });
    await decideApproval('r-1', 'a-1', 'cancel');
    expect(state.post).toHaveBeenLastCalledWith(expect.any(String), { decision: 'cancel' });
  });

  it('says the question is no longer open on a 404, or answered otherwise elsewhere on a 409', async () => {
    for (const code of [404, 409]) {
      state.post.mockRejectedValue(status(code));
      await expect(decideApproval('r-1', 'a-1', 'allow')).rejects.toBeInstanceOf(
        ApprovalExpiredError,
      );
    }
  });

  it('does not take a refused answer for one that timed out', async () => {
    state.post.mockRejectedValue(status(400));
    await expect(decideApproval('r-1', 'a-1', 'allow')).rejects.not.toBeInstanceOf(
      ApprovalExpiredError,
    );
  });

  it('lets any other failure through, to be tried again', async () => {
    state.post.mockRejectedValue(status(500));
    await expect(decideApproval('r-1', 'a-1', 'allow')).rejects.not.toBeInstanceOf(
      ApprovalExpiredError,
    );
    state.post.mockRejectedValue(new Error('network'));
    await expect(decideApproval('r-1', 'a-1', 'allow')).rejects.toThrow('network');
  });
});

describe('what was allowed for the session', () => {
  it('reads a conversation’s allowances from the agent’s own list', async () => {
    const grants = [
      { id: 'g1', tool: 'Edit', target: '/w/a.ts', expiresAt: '2026-12-03T18:00:00Z' },
    ];
    state.get.mockResolvedValue({ data: { grants } });
    expect(await listApprovalGrants('agent 1', 'c-1')).toEqual(grants);
    expect(state.get).toHaveBeenCalledExactlyOnceWith(
      '/agents/external/agent%201/approval-grants',
      {
        params: { conversationId: 'c-1' },
      },
    );
  });

  it('takes one back by its id', async () => {
    state.delete.mockResolvedValue({ status: 204 });
    await revokeApprovalGrant('agent 1', 'g/1');
    expect(state.delete).toHaveBeenCalledExactlyOnceWith(
      '/agents/external/agent%201/approval-grants/g%2F1',
    );
  });
});
