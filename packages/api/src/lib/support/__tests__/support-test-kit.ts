/**
 * Fixtures for the support tests: a scripted model, an in-memory ticket store, a fake Oxy account,
 * and an in-memory `action_approvals` (the real state machine is `test:pg`'s subject,
 * `support-approvals.pgdb.test.ts`).
 */
import { randomUUID } from 'node:crypto';
import type { LanguageModelV3, LanguageModelV3StreamPart } from '@ai-sdk/provider';
import type { ProductSubscriptionSummary } from '@oxy.so/contracts';
import { MockLanguageModelV3, simulateReadableStream } from 'ai/test';
import { vi } from 'vitest';
import type { ActionApproval } from '../../../db/approvals/actionApprovalRepository.js';
import type { SupportAccountPort } from '../oxy-account.js';
import type { SupportStore } from '../tools.js';

const usage = (output: number) => ({
  inputTokens: { total: 10, noCache: 10, cacheRead: 0, cacheWrite: 0 },
  outputTokens: { total: output, text: output, reasoning: 0 },
});

export type ScriptedStep =
  | { text: string; outputTokens?: number }
  | { call: string; input: Record<string, unknown>; text?: string }
  /** The provider fails this step before it says anything, as Kaana's stream `error` event does. */
  | { fail: unknown };

export interface ScriptedCall {
  toolNames: string[];
  maxOutputTokens: number | undefined;
  prompt: unknown;
}

export interface GuardCall {
  prompt: unknown;
  system: string;
}

/**
 * A model that answers each step of the loop from `steps`, and remembers what it was offered.
 * Its `doGenerate` is the scope guard's verdict (`topic-guard.ts`): `verdict` is given the conversation the guard was shown (JSON text) and says ON or OFF; `ON` by default.
 */
export function scriptedModel(
  steps: readonly ScriptedStep[],
  guard: { verdict: (conversation: string) => 'ON' | 'OFF' | string } = { verdict: () => 'ON' },
) {
  const calls: ScriptedCall[] = [];
  const guardCalls: GuardCall[] = [];
  let next = 0;
  const model = new MockLanguageModelV3({
    doGenerate: async (options) => {
      const prompt = options.prompt as { role: string; content: unknown }[];
      const system = String(prompt.find((m) => m.role === 'system')?.content ?? '');
      guardCalls.push({ prompt: options.prompt, system });
      const user = JSON.stringify(prompt.filter((m) => m.role === 'user'));
      const last = user;
      return {
        content: [{ type: 'text' as const, text: guard.verdict(last) }],
        finishReason: { unified: 'stop' as const, raw: 'stop' },
        usage: usage(1),
        warnings: [],
      };
    },
    doStream: async (options) => {
      calls.push({
        toolNames: (options.tools ?? []).map((tool) => tool.name).sort(),
        maxOutputTokens: options.maxOutputTokens,
        prompt: options.prompt,
      });
      const step = steps[Math.min(next, steps.length - 1)];
      next += 1;
      if (!step) throw new Error('scriptedModel has no steps');
      const chunks: LanguageModelV3StreamPart[] =
        'fail' in step
          ? [
              { type: 'stream-start' as const, warnings: [] },
              { type: 'error' as const, error: step.fail },
            ]
          : 'call' in step
            ? [
                { type: 'stream-start' as const, warnings: [] },
                {
                  type: 'tool-call' as const,
                  toolCallId: `call-${next}`,
                  toolName: step.call,
                  input: JSON.stringify(step.input),
                },
                {
                  type: 'finish' as const,
                  finishReason: { unified: 'tool-calls' as const, raw: 'tool_calls' },
                  usage: usage(5),
                },
              ]
            : [
                { type: 'stream-start' as const, warnings: [] },
                { type: 'text-start' as const, id: 't' },
                { type: 'text-delta' as const, id: 't', delta: step.text },
                { type: 'text-end' as const, id: 't' },
                {
                  type: 'finish' as const,
                  finishReason: { unified: 'stop' as const, raw: 'stop' },
                  usage: usage(step.outputTokens ?? 10),
                },
              ];
      return {
        stream: simulateReadableStream({ chunks, initialDelayInMs: null, chunkDelayInMs: null }),
      };
    },
  });
  return { model: model as LanguageModelV3, calls, guardCalls };
}

export interface StoredTicket {
  id: string;
  ticket: Parameters<SupportStore['createTicket']>[0];
  transcript: Parameters<SupportStore['createTicket']>[1];
  audit: Parameters<SupportStore['createTicket']>[2];
}

export function fakeStore() {
  const tickets: StoredTicket[] = [];
  const audits: Parameters<SupportStore['audit']>[0][] = [];
  const store: SupportStore = {
    async createTicket(ticket, transcript, audit) {
      const id = `ticket-${tickets.length + 1}`;
      tickets.push({ id, ticket, transcript, audit });
      return { id, status: 'open' };
    },
    async audit(entry) {
      audits.push(entry);
    },
  };
  return { store, tickets, audits };
}

export const subscription = (
  overrides: Partial<ProductSubscriptionSummary> = {},
): ProductSubscriptionSummary => ({
  sourceId: 'sub_own_1',
  status: 'active',
  period: { start: '2027-01-01T00:00:00.000Z', end: '2027-02-01T00:00:00.000Z' },
  cancelAtPeriodEnd: false,
  canCancel: true,
  canManage: true,
  offers: [
    {
      segmentId: 'seg-1',
      offerId: 'plus',
      offerVersion: 1,
      displayName: 'Oxy Plus',
      origin: 'individual',
      period: { start: '2027-01-01T00:00:00.000Z', end: '2027-02-01T00:00:00.000Z' },
      current: true,
      products: [{ id: 'oxy', displayName: 'Oxy' }],
    },
  ],
  ...overrides,
});

/** An Oxy account of ONE person: every call is recorded, none leaves the process. */
export function fakeAccount(ownerId: string, subscriptions = [subscription()]) {
  const calls: { method: string; args: unknown[] }[] = [];
  const record = <T>(method: string, result: T) =>
    vi.fn(async (...args: unknown[]) => {
      calls.push({ method, args });
      return result;
    });
  const port: SupportAccountPort = {
    profile: record('profile', {
      accountId: ownerId,
      username: 'ada',
      displayName: 'Ada Lovelace',
      email: 'ada@example.test',
    }),
    subscriptions: record('subscriptions', subscriptions),
    payments: record('payments', [
      {
        id: 'pay_1',
        type: 'purchase',
        amount: 12,
        status: 'completed',
        description: 'Plus',
        at: '2027-01-01',
      },
    ]),
    billingPortalUrl: record('billingPortalUrl', 'https://billing.example.test/portal/abc'),
    cancelSubscription: record('cancelSubscription', {
      sourceId: 'sub_own_1',
      cancelAtPeriodEnd: true as const,
    }),
  };
  return { port, calls };
}

/** What one SSE response said, in order. */
export function parseSse(body: string) {
  const frames: { event: string; data: string }[] = [];
  for (const block of body.split('\n\n')) {
    if (block.trim() === '') continue;
    let event = '';
    const data: string[] = [];
    for (const line of block.split('\n')) {
      if (line.startsWith('event:')) event = line.slice(6).trim();
      else if (line.startsWith('data:')) data.push(line.slice(5).replace(/^ /, ''));
    }
    // A comment line alone is a keep-alive, not a frame.
    if (data.length > 0) frames.push({ event, data: data.join('\n') });
  }
  const text = frames
    .filter((frame) => frame.event === '' && frame.data !== '[DONE]')
    .map((frame) => {
      const json = JSON.parse(frame.data) as { choices?: { delta?: { content?: string } }[] };
      return json.choices?.[0]?.delta?.content ?? '';
    })
    .join('');
  return {
    frames,
    text,
    done: frames.some((frame) => frame.data === '[DONE]'),
    event: (name: string) =>
      frames
        .filter((frame) => frame.event === name)
        .map((frame) => JSON.parse(frame.data) as Record<string, unknown>),
  };
}

/** In-memory `action_approvals`, enough of the repository for the gate, the decision and dispatch. */
export function fakeApprovalRepository() {
  const rows = new Map<string, ActionApproval>();
  const byOrigin = (user: string, origin: string, originId: string) =>
    [...rows.values()].find(
      (row) => row.oxyUserId === user && row.origin === origin && row.originId === originId,
    ) ?? null;
  const repository = {
    findOriginApproval: async (_db: unknown, user: string, origin: string, originId: string) =>
      byOrigin(user, origin, originId),
    hasRejectedApprovalAncestor: async () => false,
    draftUnlessVetoed: async (_db: unknown, draft: Record<string, unknown>) => {
      const existing = byOrigin(
        draft.oxyUserId as string,
        draft.origin as string,
        draft.originId as string,
      );
      if (existing) return { row: existing };
      const row = {
        id: randomUUID(),
        status: 'pending',
        decidedAt: null,
        decidedBy: null,
        executingAt: null,
        finishedAt: null,
        result: null,
        error: null,
        parkedAt: null,
        createdAt: new Date(),
        ...draft,
      } as unknown as ActionApproval;
      rows.set(row.id, row);
      return { row };
    },
    parkActionOrigin: async () => undefined,
    getActionApproval: async (_db: unknown, user: string, id: string) => {
      const row = rows.get(id);
      return row && row.oxyUserId === user ? row : null;
    },
    decideActionApproval: async (
      _db: unknown,
      user: string,
      id: string,
      decision: 'approved' | 'rejected',
    ) => {
      const row = rows.get(id);
      if (!row || row.oxyUserId !== user) return null;
      if (row.status !== 'pending') return row;
      const next = { ...row, status: decision, decidedAt: new Date(), decidedBy: user };
      rows.set(id, next as ActionApproval);
      return next as ActionApproval;
    },
    claimActionExecution: async (_db: unknown, approval: { id: string }) => {
      const row = rows.get(approval.id);
      if (row?.status !== 'approved') return null;
      const next = { ...row, status: 'executing', executingAt: new Date() } as ActionApproval;
      rows.set(row.id, next);
      return next;
    },
    settleActionExecution: async (
      _db: unknown,
      id: string,
      outcome: { status: 'executed'; result: unknown } | { status: 'failed'; error: string },
    ) => {
      const row = rows.get(id);
      if (row?.status !== 'executing') return null;
      const next = { ...row, ...outcome, finishedAt: new Date() } as ActionApproval;
      rows.set(id, next);
      return next;
    },
    expireActionApprovals: async () => undefined,
    listActionApprovals: async (_db: unknown, user: string, conversationId?: string) =>
      [...rows.values()].filter(
        (row) =>
          row.oxyUserId === user &&
          (conversationId === undefined || row.conversationId === conversationId),
      ),
  };
  return { rows, repository };
}
