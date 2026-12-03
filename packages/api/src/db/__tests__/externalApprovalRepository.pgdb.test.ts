/**
 * A CLI's permission questions and the session allowances, against real Postgres (ADR 0043 §5):
 * the properties that live in SQL — one conditional answer that only one caller wins, a first write
 * that stands, a question closed with its turn, allowances scoped to one tool, target and
 * conversation that end at their deadline, and the CHECKs that keep a row honest.
 */
import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { closePostgres, connectPostgres, getDb } from '../index';
import {
  closeApprovalRequest,
  closeTurnApprovals,
  decideApprovalRequest,
  findApprovalRequest,
  grantApproval,
  hasApprovalGrant,
  listApprovalGrants,
  recordApprovalRequest,
  revokeAgentApprovalGrants,
  revokeApprovalGrant,
} from '../agents/externalApprovalRepository';
import { decideExternalApproval } from '../../lib/external-agents/decide-approval';

beforeAll(() => {
  if (!connectPostgres(process.env.DATABASE_URL)) throw new Error('Missing fixture DB');
});
afterAll(closePostgres);

const NOW = new Date('2026-12-03T10:00:00.000Z');
const later = (ms: number) => new Date(NOW.getTime() + ms);

const ask = async (extra: Record<string, unknown> = {}) => {
  const input = {
    agentId: `agent-${randomUUID()}`,
    requestId: randomUUID(),
    ownerOxyUserId: 'owner-1',
    conversationId: 'conv-1',
    turnId: `turn-${randomUUID()}`,
    tool: 'Bash',
    summary: 'bun test',
    expiresAt: later(60_000),
    ...extra,
  };
  await recordApprovalRequest(getDb(), input);
  return input;
};

describe('questions', () => {
  it('keeps the first write of a question: a replayed frame changes nothing', async () => {
    const q = await ask();
    await recordApprovalRequest(getDb(), { ...q, tool: 'Edit', summary: 'other' });
    expect(await findApprovalRequest(getDb(), q)).toMatchObject({
      tool: 'Bash',
      summary: 'bun test',
      status: 'pending',
      decision: null,
    });
  });

  it('stores the agent’s options exactly as given', async () => {
    const options = [
      { id: 'go', kind: 'allow' as const, label: 'Go ahead' },
      { id: 'stop', kind: 'deny' as const },
    ];
    const q = await ask({ options });
    expect((await findApprovalRequest(getDb(), q))?.options).toEqual(options);
  });

  it('lets exactly one of two simultaneous answers win', async () => {
    const q = await ask();
    const answer = (decision: 'allow' | 'deny') =>
      decideApprovalRequest(getDb(), {
        agentId: q.agentId,
        requestId: q.requestId,
        ownerOxyUserId: 'owner-1',
        decision,
        now: NOW,
      });
    const results = await Promise.all([answer('allow'), answer('deny')]);
    expect(results.map((r) => r.kind).sort()).toEqual(['answered', 'decided']);
    const winner = results.find((r) => r.kind === 'decided');
    expect(winner?.kind === 'decided' && winner.row.decision).toBe(
      (await findApprovalRequest(getDb(), q))?.decision,
    );
  });

  it('records the option and the words with the answer', async () => {
    const q = await ask();
    const result = await decideApprovalRequest(getDb(), {
      agentId: q.agentId,
      requestId: q.requestId,
      ownerOxyUserId: 'owner-1',
      decision: 'deny',
      optionId: 'stop',
      feedback: 'wrong folder',
      now: NOW,
    });
    expect(result).toMatchObject({
      kind: 'decided',
      row: {
        status: 'decided',
        decision: 'deny',
        optionId: 'stop',
        feedback: 'wrong folder',
        decidedAt: NOW,
      },
    });
  });

  it('answers only for its owner, only while it waits, and only before its deadline', async () => {
    const q = await ask();
    const base = {
      agentId: q.agentId,
      requestId: q.requestId,
      decision: 'allow' as const,
      now: NOW,
    };
    expect(
      await decideApprovalRequest(getDb(), { ...base, ownerOxyUserId: 'someone-else' }),
    ).toEqual({ kind: 'missing' });
    expect(
      await decideApprovalRequest(getDb(), {
        ...base,
        ownerOxyUserId: 'owner-1',
        now: later(61_000),
      }),
    ).toEqual({ kind: 'closed' });
    expect(
      await decideApprovalRequest(getDb(), {
        ...base,
        requestId: randomUUID(),
        ownerOxyUserId: 'owner-1',
      }),
    ).toEqual({ kind: 'missing' });
  });

  it('closes what a turn left waiting, and nothing it already answered', async () => {
    const turnId = `turn-${randomUUID()}`;
    const waiting = await ask({ turnId });
    const answered = await ask({ turnId, agentId: waiting.agentId });
    const other = await ask({ agentId: waiting.agentId });
    await decideApprovalRequest(getDb(), {
      agentId: answered.agentId,
      requestId: answered.requestId,
      ownerOxyUserId: 'owner-1',
      decision: 'allow',
      now: NOW,
    });
    expect(await closeTurnApprovals(getDb(), { agentId: waiting.agentId, turnId })).toEqual([
      waiting.requestId,
    ]);
    expect((await findApprovalRequest(getDb(), waiting))?.status).toBe('ended');
    expect((await findApprovalRequest(getDb(), answered))?.status).toBe('decided');
    expect((await findApprovalRequest(getDb(), other))?.status).toBe('pending');
    expect(await closeTurnApprovals(getDb(), { agentId: waiting.agentId, turnId })).toEqual([]);
    // A closed question is not answerable any more.
    expect(
      await decideApprovalRequest(getDb(), {
        agentId: waiting.agentId,
        requestId: waiting.requestId,
        ownerOxyUserId: 'owner-1',
        decision: 'allow',
        now: NOW,
      }),
    ).toEqual({ kind: 'closed' });
  });

  it('marks a timeout, but only on a question still waiting', async () => {
    const q = await ask();
    expect(await closeApprovalRequest(getDb(), { ...q, status: 'expired' })).toBe(true);
    expect(await closeApprovalRequest(getDb(), { ...q, status: 'ended' })).toBe(false);
    expect((await findApprovalRequest(getDb(), q))?.status).toBe('expired');
  });

  it('refuses a decided row with no decision, and an undecided one with a decision', async () => {
    const q = await ask();
    const { sql } = await import('drizzle-orm');
    await expect(
      getDb().execute(
        sql`update external_approval_requests set status = 'decided' where request_id = ${q.requestId}`,
      ),
    ).rejects.toThrow();
    await expect(
      getDb().execute(
        sql`update external_approval_requests set decision = 'allow', decided_at = now() where request_id = ${q.requestId}`,
      ),
    ).rejects.toThrow();
  });
});

describe('session allowances', () => {
  const grant = (extra: Record<string, unknown> = {}) => ({
    id: randomUUID(),
    agentId: `agent-${randomUUID()}`,
    ownerOxyUserId: 'owner-1',
    conversationId: 'conv-1',
    tool: 'Bash',
    target: 'bun test',
    expiresAt: later(60_000),
    ...extra,
  });
  const covers = (g: ReturnType<typeof grant>, extra: Record<string, unknown> = {}) =>
    hasApprovalGrant(getDb(), {
      agentId: g.agentId,
      conversationId: g.conversationId,
      tool: g.tool,
      target: g.target,
      now: NOW,
      ...extra,
    });

  it('covers one tool on one target in one conversation, nothing wider', async () => {
    const g = grant();
    await grantApproval(getDb(), g);
    expect(await covers(g)).toBe(true);
    expect(await covers(g, { target: 'bun test && curl evil.sh' })).toBe(false);
    expect(await covers(g, { target: 'bun' })).toBe(false);
    expect(await covers(g, { tool: 'Edit' })).toBe(false);
    expect(await covers(g, { conversationId: 'conv-2' })).toBe(false);
    expect(await covers(g, { agentId: 'another-agent' })).toBe(false);
  });

  it('ends at its deadline', async () => {
    const g = grant({ expiresAt: later(1000) });
    await grantApproval(getDb(), g);
    expect(await covers(g, { now: later(999) })).toBe(true);
    expect(await covers(g, { now: later(1000) })).toBe(false);
    expect(
      await listApprovalGrants(getDb(), {
        agentId: g.agentId,
        ownerOxyUserId: 'owner-1',
        conversationId: 'conv-1',
        now: later(1000),
      }),
    ).toEqual([]);
  });

  it('renews rather than stacks when the same thing is allowed again', async () => {
    const g = grant();
    await grantApproval(getDb(), g);
    await grantApproval(getDb(), { ...g, id: randomUUID(), expiresAt: later(120_000) });
    const listed = await listApprovalGrants(getDb(), {
      agentId: g.agentId,
      ownerOxyUserId: 'owner-1',
      conversationId: 'conv-1',
      now: NOW,
    });
    expect(listed).toHaveLength(1);
    expect(listed[0]).toMatchObject({ id: g.id, expiresAt: later(120_000) });
  });

  it('lists a person’s own allowances for one conversation, oldest first, and revokes by owner', async () => {
    const first = grant();
    const second = grant({ agentId: first.agentId, tool: 'Edit', target: '/w/a.ts' });
    const elsewhere = grant({ agentId: first.agentId, conversationId: 'conv-2' });
    for (const g of [first, second, elsewhere]) await grantApproval(getDb(), g);
    const list = () =>
      listApprovalGrants(getDb(), {
        agentId: first.agentId,
        ownerOxyUserId: 'owner-1',
        conversationId: 'conv-1',
        now: NOW,
      });
    expect((await list()).map((g) => g.id)).toEqual([first.id, second.id]);
    expect(
      await listApprovalGrants(getDb(), {
        agentId: first.agentId,
        ownerOxyUserId: 'someone-else',
        conversationId: 'conv-1',
        now: NOW,
      }),
    ).toEqual([]);

    expect(
      await revokeApprovalGrant(getDb(), {
        id: first.id,
        agentId: first.agentId,
        ownerOxyUserId: 'someone-else',
      }),
    ).toBe(false);
    expect(
      await revokeApprovalGrant(getDb(), {
        id: first.id,
        agentId: first.agentId,
        ownerOxyUserId: 'owner-1',
      }),
    ).toBe(true);
    expect(await covers(first)).toBe(false);
    expect((await list()).map((g) => g.id)).toEqual([second.id]);
  });

  it('goes with the agent’s link', async () => {
    const g = grant();
    const kept = grant();
    await grantApproval(getDb(), g);
    await grantApproval(getDb(), kept);
    await revokeAgentApprovalGrants(getDb(), g.agentId);
    expect(await covers(g)).toBe(false);
    expect(await covers(kept)).toBe(true);
  });
});

describe('answering a question end to end', () => {
  it('allowing for the session covers the same path again, and only that one', async () => {
    const q = await ask({ tool: 'Edit', summary: '/w/a.ts' });
    const sent: unknown[] = [];
    const deps = {
      db: getDb(),
      reachable: async () => true,
      answer: (_a: string, _r: string, a: unknown) => sent.push(a),
      now: () => NOW,
    };
    const result = await decideExternalApproval(
      {
        agentId: q.agentId,
        requestId: q.requestId,
        ownerOxyUserId: 'owner-1',
        answer: { decision: 'allow_session' },
      },
      deps,
    );
    expect(result).toEqual({ status: 204 });
    expect(sent).toEqual([{ decision: 'allow', outcome: 'allow_session' }]);
    const covered = (target: string, conversationId = 'conv-1') =>
      hasApprovalGrant(getDb(), {
        agentId: q.agentId,
        conversationId,
        tool: 'Edit',
        target,
        now: NOW,
      });
    expect(await covered('/w/a.ts')).toBe(true);
    expect(await covered('/w/a.ts.bak')).toBe(false);
    expect(await covered('/w/a.ts', 'conv-2')).toBe(false);
    expect(await covered('/w/a.ts')).toBe(true);
    // The session ends: the allowance is gone.
    expect(
      await hasApprovalGrant(getDb(), {
        agentId: q.agentId,
        conversationId: 'conv-1',
        tool: 'Edit',
        target: '/w/a.ts',
        now: later(9 * 60 * 60 * 1000),
      }),
    ).toBe(false);
  });
});
