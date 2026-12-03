/**
 * The person's answer to a CLI's permission question, from request to daemon (ADR 0043 §5). The
 * rules under test: only the question's owner answers; an answer must be one the question offered;
 * the same answer twice is one answer and a different one is refused; a question that is no longer
 * open, or whose daemon is gone, is not answered; "allow for this session" records the allowance
 * that later questions are matched against, and expires with the session.
 */
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { EXTERNAL_APPROVAL_GRANT_TTL_MS } from '../../../domain/external-agent.js';
import { approvalStore, fakeRepository } from './approval-repository.fake.js';

vi.mock('../../../db/agents/externalApprovalRepository.js', () =>
  import('./approval-repository.fake.js').then((m) => m.fakeRepository),
);

import { decideExternalApproval } from '../decide-approval.js';

const NOW = new Date('2026-12-03T10:00:00.000Z');
const AGENT = 'agent-1';
const REQUEST = '11111111-2222-4333-8444-555555555555';

const open = async (extra: Record<string, unknown> = {}) =>
  fakeRepository.recordApprovalRequest(
    {},
    {
      agentId: AGENT,
      requestId: REQUEST,
      ownerOxyUserId: 'u1',
      conversationId: 'conv-1',
      turnId: 'turn-1',
      tool: 'Edit',
      summary: '/w/a.ts',
      expiresAt: new Date(NOW.getTime() + 60_000),
      ...extra,
    },
  );

const answers = vi.fn();
const reachable = vi.fn(async () => true);
const decide = (answer: Parameters<typeof decideExternalApproval>[0]['answer'], owner = 'u1') =>
  decideExternalApproval(
    { agentId: AGENT, requestId: REQUEST, ownerOxyUserId: owner, answer },
    { db: {} as never, reachable, answer: answers, now: () => NOW },
  );

beforeEach(() => {
  approvalStore.reset();
  answers.mockReset();
  reachable.mockReset().mockResolvedValue(true);
});

describe('decideExternalApproval', () => {
  it('records the answer and tells the daemon a plain yes or no', async () => {
    await open();
    expect(await decide({ decision: 'allow' })).toEqual({ status: 204 });
    expect(answers).toHaveBeenCalledExactlyOnceWith(AGENT, REQUEST, { decision: 'allow' });
    expect(approvalStore.requests.get(`${AGENT}/${REQUEST}`)).toMatchObject({
      status: 'decided',
      decision: 'allow',
    });
  });

  it('sends a denial with the person’s words to the daemon', async () => {
    await open();
    expect(await decide({ decision: 'deny', feedback: ' use bun, not npm ' })).toEqual({
      status: 204,
    });
    expect(answers).toHaveBeenCalledWith(AGENT, REQUEST, {
      decision: 'deny',
      feedback: 'use bun, not npm',
    });
  });

  it('sends a cancel as a denial that says it was a cancel', async () => {
    await open();
    await decide({ decision: 'cancel' });
    expect(answers).toHaveBeenCalledWith(AGENT, REQUEST, { decision: 'deny', outcome: 'cancel' });
  });

  it('passes the agent’s option back, validated against what it offered', async () => {
    await open({
      options: [
        { id: 'go', kind: 'allow', label: 'Go' },
        { id: 'stop', kind: 'deny' },
      ],
    });
    expect(await decide({ decision: 'allow', optionId: 'nope' })).toEqual({
      status: 400,
      error: 'decision_not_offered',
    });
    expect(await decide({ decision: 'allow_session' })).toEqual({
      status: 400,
      error: 'decision_not_offered',
    });
    expect(answers).not.toHaveBeenCalled();
    expect(await decide({ decision: 'allow', optionId: 'go' })).toEqual({ status: 204 });
    expect(answers).toHaveBeenCalledWith(AGENT, REQUEST, { decision: 'allow', optionId: 'go' });
  });

  it('refuses feedback on an approval', async () => {
    await open();
    expect(await decide({ decision: 'allow', feedback: 'thanks' })).toEqual({
      status: 400,
      error: 'decision_not_offered',
    });
  });

  it('is idempotent: the same answer again is answered, not sent again; another is refused', async () => {
    await open();
    expect(await decide({ decision: 'deny', feedback: 'no' })).toEqual({ status: 204 });
    expect(await decide({ decision: 'deny', feedback: 'no' })).toEqual({ status: 204 });
    expect(answers).toHaveBeenCalledTimes(1);
    expect(await decide({ decision: 'allow' })).toEqual({ status: 409, error: 'already_answered' });
    expect(await decide({ decision: 'deny', feedback: 'different words' })).toEqual({
      status: 409,
      error: 'already_answered',
    });
    expect(answers).toHaveBeenCalledTimes(1);
  });

  it('does not let two answers at once both win', async () => {
    await open();
    const [first, second] = await Promise.all([
      decide({ decision: 'allow' }),
      decide({ decision: 'deny' }),
    ]);
    expect([first.status, second.status].sort()).toEqual([204, 409]);
    expect(answers).toHaveBeenCalledTimes(1);
  });

  it('knows nothing of another person’s question, or one never asked', async () => {
    await open();
    expect(await decide({ decision: 'allow' }, 'someone-else')).toEqual({ status: 404 });
    approvalStore.reset();
    expect(await decide({ decision: 'allow' })).toEqual({ status: 404 });
    expect(answers).not.toHaveBeenCalled();
  });

  it('treats a timed-out or closed question as no longer open', async () => {
    await open({ expiresAt: new Date(NOW.getTime() - 1) });
    expect(await decide({ decision: 'allow' })).toEqual({ status: 404 });
    approvalStore.reset();
    await open();
    await fakeRepository.closeTurnApprovals({}, { agentId: AGENT, turnId: 'turn-1' });
    expect(await decide({ decision: 'allow' })).toEqual({ status: 404 });
    expect(answers).not.toHaveBeenCalled();
  });

  it('does not record an answer nobody can receive', async () => {
    await open();
    reachable.mockResolvedValue(false);
    expect(await decide({ decision: 'allow' })).toEqual({ status: 404 });
    expect(approvalStore.requests.get(`${AGENT}/${REQUEST}`)?.status).toBe('pending');
  });
});

describe('allowing for the session', () => {
  it('records an allowance for this tool on this target in this conversation', async () => {
    await open();
    expect(await decide({ decision: 'allow_session' })).toEqual({ status: 204 });
    expect(answers).toHaveBeenCalledWith(AGENT, REQUEST, {
      decision: 'allow',
      outcome: 'allow_session',
    });
    const [grant] = [...approvalStore.grants.values()];
    expect(grant).toMatchObject({
      agentId: AGENT,
      ownerOxyUserId: 'u1',
      conversationId: 'conv-1',
      tool: 'Edit',
      target: '/w/a.ts',
    });
    expect(grant?.expiresAt.getTime()).toBe(NOW.getTime() + EXTERNAL_APPROVAL_GRANT_TTL_MS);
  });

  it('records one only when the answer was accepted, and only once', async () => {
    await open();
    await decide({ decision: 'allow_session' });
    await decide({ decision: 'allow_session' });
    await decide({ decision: 'deny' });
    expect(approvalStore.grants.size).toBe(1);
  });

  it('is not offered where the question has no conversation to scope it to', async () => {
    await open({ conversationId: null });
    expect(await decide({ decision: 'allow_session' })).toEqual({
      status: 400,
      error: 'decision_not_offered',
    });
    expect(approvalStore.grants.size).toBe(0);
  });

  it('is refused for a command, which the server cannot tell from another', async () => {
    await open({ tool: 'Bash', summary: 'bun test' });
    expect(await decide({ decision: 'allow_session' })).toEqual({
      status: 400,
      error: 'decision_not_offered',
    });
    expect(answers).not.toHaveBeenCalled();
    expect(approvalStore.grants.size).toBe(0);
  });
});
