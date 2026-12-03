/**
 * An in-memory stand-in for `externalApprovalRepository`, with the same contract: a conditional
 * answer that only one caller wins, a first write that stands, and allowances that end at their
 * deadline. The Postgres behaviour itself is held by `externalApprovalRepository.pgdb.test.ts`.
 */
import type {
  ApprovalGrantRow,
  ApprovalRequestRow,
} from '../../../db/agents/externalApprovalRepository.js';

const requests = new Map<string, ApprovalRequestRow>();
const grants = new Map<string, ApprovalGrantRow>();
const key = (agentId: string, requestId: string) => `${agentId}/${requestId}`;
const sameScope = (
  g: ApprovalGrantRow,
  i: { agentId: string; conversationId: string; tool: string; target: string },
) =>
  g.agentId === i.agentId &&
  g.conversationId === i.conversationId &&
  g.tool === i.tool &&
  g.target === i.target;

export const approvalStore = {
  requests,
  grants,
  reset() {
    requests.clear();
    grants.clear();
  },
};

export const fakeRepository = {
  async recordApprovalRequest(
    _db: unknown,
    input: Record<string, unknown> & { agentId: string; requestId: string },
  ) {
    const k = key(input.agentId, input.requestId);
    if (requests.has(k)) return;
    requests.set(k, {
      summary: null,
      options: null,
      conversationId: null,
      status: 'pending',
      decision: null,
      optionId: null,
      feedback: null,
      createdAt: new Date(),
      decidedAt: null,
      ...input,
    } as unknown as ApprovalRequestRow);
  },
  async findApprovalRequest(_db: unknown, input: { agentId: string; requestId: string }) {
    return requests.get(key(input.agentId, input.requestId));
  },
  async decideApprovalRequest(
    _db: unknown,
    input: Record<string, unknown> & { agentId: string; requestId: string; now: Date },
  ) {
    const row = requests.get(key(input.agentId, input.requestId));
    if (!row || row.ownerOxyUserId !== input.ownerOxyUserId) return { kind: 'missing' };
    if (row.status === 'decided') return { kind: 'answered', row };
    if (row.status !== 'pending' || row.expiresAt <= input.now) return { kind: 'closed' };
    const decided = {
      ...row,
      status: 'decided',
      decision: input.decision,
      optionId: input.optionId ?? null,
      feedback: input.feedback ?? null,
      decidedAt: input.now,
    } as ApprovalRequestRow;
    requests.set(key(input.agentId, input.requestId), decided);
    return { kind: 'decided', row: decided };
  },
  async closeTurnApprovals(_db: unknown, input: { agentId: string; turnId: string }) {
    const closed: string[] = [];
    for (const [k, row] of requests) {
      if (
        row.agentId === input.agentId &&
        row.turnId === input.turnId &&
        row.status === 'pending'
      ) {
        requests.set(k, { ...row, status: 'ended' });
        closed.push(row.requestId);
      }
    }
    return closed;
  },
  async closeApprovalRequest(
    _db: unknown,
    input: { agentId: string; requestId: string; status: 'expired' | 'ended' },
  ) {
    const k = key(input.agentId, input.requestId);
    const row = requests.get(k);
    if (row?.status !== 'pending') return false;
    requests.set(k, { ...row, status: input.status });
    return true;
  },
  async grantApproval(_db: unknown, input: ApprovalGrantRow) {
    const existing = [...grants.values()].find((g) => sameScope(g, input));
    if (existing) existing.expiresAt = input.expiresAt;
    else grants.set(input.id, { ...input });
  },
  async hasApprovalGrant(
    _db: unknown,
    input: { agentId: string; conversationId: string; tool: string; target: string; now: Date },
  ) {
    return [...grants.values()].some((g) => sameScope(g, input) && g.expiresAt > input.now);
  },
};
