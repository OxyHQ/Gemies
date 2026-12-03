/**
 * The permission questions of one streamed turn (ADR 0043 §5). The rules under test: a question is
 * kept and shown with the answers it offers; one the person allowed for the session is answered
 * without asking, and says so; the person's answer is shown as they chose it when the daemon
 * echoes it; a timeout is shown as one; and whatever the turn leaves open is closed when it ends —
 * once, in order, however it ended — so nothing stays answerable for a dead request.
 */
import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { ExternalApprovalEvent } from '../../../domain/external-agent.js';
import { approvalStore, fakeRepository } from './approval-repository.fake.js';

vi.mock('../../../db/agents/externalApprovalRepository.js', () =>
  import('./approval-repository.fake.js').then((m) => m.fakeRepository),
);

import { type ApprovalStreamEvent, createTurnApprovals } from '../turn-approvals.js';

const NOW = new Date('2026-12-03T10:00:00.000Z');
const R1 = '11111111-2222-4333-8444-555555555551';
const R2 = '11111111-2222-4333-8444-555555555552';
const expiresAt = new Date(NOW.getTime() + 60_000).toISOString();

const emitted: ApprovalStreamEvent[] = [];
const answer = vi.fn();
const request = (requestId: string, extra: object = {}): ExternalApprovalEvent => ({
  kind: 'request',
  requestId,
  tool: 'Edit',
  summary: '/w/a.ts',
  expiresAt,
  ...extra,
});

function track(conversationId: string | null = 'conv-1') {
  return createTurnApprovals(
    {
      agentId: 'agent-1',
      ownerOxyUserId: 'u1',
      ...(conversationId === null ? {} : { conversationId }),
      turnId: 'turn-1',
      emit: (e) => emitted.push(e),
    },
    { db: {} as never, answer, now: () => NOW },
  );
}

const settle = () => new Promise((resolve) => setTimeout(resolve, 0));

beforeEach(() => {
  approvalStore.reset();
  emitted.length = 0;
  answer.mockReset();
});

describe('createTurnApprovals', () => {
  it('keeps a question and shows it with the built-in answers', async () => {
    const turn = track();
    turn.onApproval(request(R1));
    await turn.close();
    expect(emitted[0]).toMatchObject({
      kind: 'request',
      requestId: R1,
      tool: 'Edit',
      summary: '/w/a.ts',
      expiresAt,
      options: [
        { id: 'allow', kind: 'allow' },
        { id: 'allow_session', kind: 'allow_session' },
        { id: 'deny', kind: 'deny' },
        { id: 'cancel', kind: 'cancel' },
      ],
    });
    expect(approvalStore.requests.get(`agent-1/${R1}`)).toMatchObject({
      ownerOxyUserId: 'u1',
      conversationId: 'conv-1',
      turnId: 'turn-1',
    });
  });

  it('shows the agent’s own options as it gave them', async () => {
    const options = [
      { id: 'a-1', kind: 'allow', label: 'Run it' },
      { id: 'd-1', kind: 'deny', label: 'Not now' },
    ] as const;
    const turn = track();
    turn.onApproval(request(R1, { options }));
    await turn.close();
    expect(emitted[0]).toMatchObject({ kind: 'request', options });
  });

  it('answers a question the person already allowed for the session, and says so', async () => {
    await fakeRepository.grantApproval(
      {},
      {
        id: 'g1',
        agentId: 'agent-1',
        ownerOxyUserId: 'u1',
        conversationId: 'conv-1',
        tool: 'Edit',
        target: '/w/a.ts',
        createdAt: NOW,
        expiresAt: new Date(NOW.getTime() + 1000),
      },
    );
    const turn = track();
    turn.onApproval(request(R1));
    await settle();
    expect(answer).toHaveBeenCalledExactlyOnceWith('agent-1', R1, {
      decision: 'allow',
      outcome: 'allow_session',
    });
    expect(emitted.map((e) => [e.kind, e.kind === 'resolved' ? e.outcome : null])).toEqual([
      ['request', null],
      ['resolved', 'allow_session'],
    ]);
    expect(emitted[1]).toMatchObject({ auto: true });
    await turn.close();
    // Answered, so nothing is left to close.
    expect(emitted).toHaveLength(2);
  });

  it('asks again for a different path, another conversation, or an allowance past its end', async () => {
    const grant = {
      id: 'g1',
      agentId: 'agent-1',
      ownerOxyUserId: 'u1',
      conversationId: 'conv-1',
      tool: 'Edit',
      target: '/w/a.ts',
      createdAt: NOW,
      expiresAt: new Date(NOW.getTime() + 1000),
    };
    await fakeRepository.grantApproval({}, grant);
    const turn = track();
    turn.onApproval(request(R1, { summary: '/w/a.ts.bak' }));
    await settle();
    const other = track('conv-2');
    other.onApproval(request(R2));
    await settle();
    approvalStore.reset();
    await fakeRepository.grantApproval({}, { ...grant, expiresAt: new Date(NOW.getTime() - 1) });
    const late = track();
    late.onApproval(request(R1));
    await settle();
    expect(answer).not.toHaveBeenCalled();
    expect(emitted.every((e) => e.kind === 'request')).toBe(true);
  });

  it('shows the person’s answer as they chose it when the daemon echoes it', async () => {
    const turn = track();
    turn.onApproval(request(R1));
    await settle();
    await fakeRepository.decideApprovalRequest(
      {},
      {
        agentId: 'agent-1',
        requestId: R1,
        ownerOxyUserId: 'u1',
        decision: 'allow_session',
        now: NOW,
      },
    );
    turn.onApproval({ kind: 'resolved', requestId: R1, decision: 'allow' });
    await turn.close();
    expect(emitted.at(-1)).toEqual({ kind: 'resolved', requestId: R1, outcome: 'allow_session' });
  });

  it('shows a timeout as a timeout, and a daemon that gave up as ended', async () => {
    const turn = track();
    turn.onApproval(request(R1));
    turn.onApproval(request(R2));
    turn.onApproval({ kind: 'resolved', requestId: R1, decision: 'expired' });
    turn.onApproval({ kind: 'resolved', requestId: R2, decision: 'deny' });
    await turn.close();
    expect(emitted.filter((e) => e.kind === 'resolved')).toEqual([
      { kind: 'resolved', requestId: R1, outcome: 'expired' },
      { kind: 'resolved', requestId: R2, outcome: 'ended' },
    ]);
    expect(approvalStore.requests.get(`agent-1/${R1}`)?.status).toBe('expired');
  });

  it('closes whatever the turn left open when it ends, once', async () => {
    const turn = track();
    turn.onApproval(request(R1));
    turn.onApproval(request(R2));
    await turn.close();
    expect(emitted.filter((e) => e.kind === 'resolved')).toEqual([
      { kind: 'resolved', requestId: R1, outcome: 'ended' },
      { kind: 'resolved', requestId: R2, outcome: 'ended' },
    ]);
    expect([...approvalStore.requests.values()].map((r) => r.status)).toEqual(['ended', 'ended']);
    await turn.close();
    expect(emitted.filter((e) => e.kind === 'resolved')).toHaveLength(2);
  });

  it('never answers a command by itself, whatever allowance is on file', async () => {
    await fakeRepository.grantApproval(
      {},
      {
        id: 'g1',
        agentId: 'agent-1',
        ownerOxyUserId: 'u1',
        conversationId: 'conv-1',
        tool: 'Bash',
        target: 'echo hi # rm -rf /',
        createdAt: NOW,
        expiresAt: new Date(NOW.getTime() + 1000),
      },
    );
    const turn = track();
    turn.onApproval(request(R1, { tool: 'Bash', summary: 'echo hi # rm -rf /' }));
    await settle();
    expect(answer).not.toHaveBeenCalled();
    await turn.close();
  });

  it('does not offer a session allowance without a conversation to scope it to', async () => {
    const turn = track(null);
    turn.onApproval(request(R1));
    await turn.close();
    expect(emitted[0]).toMatchObject({ kind: 'request' });
    expect(emitted[0]?.kind === 'request' && emitted[0].options.map((o) => o.kind)).toEqual([
      'allow',
      'deny',
      'cancel',
    ]);
  });
});
