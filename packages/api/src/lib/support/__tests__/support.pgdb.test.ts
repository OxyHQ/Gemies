/**
 * Customer support on a REAL Postgres: the ticket tables, and the confirm-gated writes on the real
 * `action_approvals` state machine (ADR 0044): a draft saved by the gate, a decision only its owner
 * can make, one dispatch as that person, and a stray approval closed rather than run blind.
 */
import { randomUUID } from 'node:crypto';
import type { Request } from 'express';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import {
  claimActionExecution,
  decideActionApproval,
  getActionApproval,
} from '../../../db/approvals/actionApprovalRepository.js';
import { closePostgres, connectPostgres, type ApiDatabase } from '../../../db/index.js';
import {
  createSupportTicket,
  findSupportTicket,
  insertSupportAuditLog,
  listSupportAuditLogs,
  listSupportMessages,
} from '../../../db/support/supportRepository.js';
import {
  closeOrphanedSupportApproval,
  executeSupportApproval,
  supportApprovalGate,
} from '../approvals.js';
import { buildSupportTools, type SupportToolContext } from '../tools.js';
import { fakeAccount } from './support-test-kit.js';

vi.mock('../../realtime/conversations.js', () => ({
  publishConversation: vi.fn(async () => undefined),
}));

let db: ApiDatabase;
beforeAll(() => {
  const connected = connectPostgres(process.env.DATABASE_URL);
  if (!connected) throw new Error('No test database');
  db = connected;
});
afterAll(() => closePostgres());

const store = () => ({
  createTicket: (
    ticket: Parameters<typeof createSupportTicket>[1],
    transcript: Parameters<typeof createSupportTicket>[2],
    audit: Parameters<typeof createSupportTicket>[3],
  ) => createSupportTicket(db, ticket, transcript, audit),
  audit: (entry: Parameters<typeof insertSupportAuditLog>[1]) => insertSupportAuditLog(db, entry),
});

describe('support tickets', () => {
  it('saves the ticket, its transcript in order and its audit entry together, for one tenant', async () => {
    const ticket = await createSupportTicket(
      db,
      {
        tenantId: 'oxy',
        conversationId: 'conversation-0001',
        sessionId: 'session-0001',
        userId: null,
        requesterEmail: 'visitor@example.test',
        category: 'refund',
        subject: 'Refund request: charged twice',
        reason: 'charged twice',
        aiNoticeVersion: '2027-01-v1',
        locale: 'en',
        clientContext: '/pricing',
      },
      [
        { senderType: 'customer', body: 'I was charged twice' },
        { senderType: 'ai', senderName: 'AI assistant', body: 'I will ask a teammate.' },
        { senderType: 'system', body: 'handoff', metadata: { tool: 'support_request_refund' } },
      ],
      {
        action: 'handoff_created',
        aiNoticeVersion: '2027-01-v1',
        conversationId: 'conversation-0001',
      },
    );
    expect(ticket).toMatchObject({
      tenantId: 'oxy',
      channel: 'widget',
      status: 'open',
      category: 'refund',
      aiNoticeVersion: '2027-01-v1',
      assigneeId: null,
      resolvedAt: null,
    });
    expect(await findSupportTicket(db, 'oxy', ticket.id)).not.toBeNull();
    expect(await findSupportTicket(db, 'another-tenant', ticket.id)).toBeNull();
    expect((await listSupportMessages(db, 'oxy', ticket.id)).map((m) => m.senderType)).toEqual([
      'customer',
      'ai',
      'system',
    ]);
    expect(await listSupportMessages(db, 'another-tenant', ticket.id)).toEqual([]);
    const [audit] = await listSupportAuditLogs(db, 'oxy', ticket.id);
    expect(audit).toMatchObject({ action: 'handoff_created', aiNoticeVersion: '2027-01-v1' });
  });

  it('saves nothing of a ticket whose audit entry fails', async () => {
    const conversationId = `rollback-${randomUUID()}`;
    await expect(
      createSupportTicket(
        db,
        { tenantId: 'oxy', conversationId, category: 'general', subject: 'x' },
        [{ senderType: 'customer', body: 'hello' }],
        { action: null as unknown as string },
      ),
    ).rejects.toThrow();
    const { supportTickets } = await import('../../../db/schema/support.js');
    const { eq } = await import('drizzle-orm');
    expect(
      await db
        .select()
        .from(supportTickets)
        .where(eq(supportTickets.conversationId, conversationId)),
    ).toEqual([]);
  });

  it('refuses a category, status or sender the product does not know', async () => {
    await expect(
      createSupportTicket(db, { tenantId: 'oxy', category: 'gossip' as never, subject: 'x' }, [], {
        action: 'handoff_created',
      }),
    ).rejects.toThrow();
  });
});

describe('a confirm-gated support write, on the real approval rails', () => {
  const conversationId = () => `conversation-${randomUUID().slice(0, 12)}`;

  function context(userId: string, conversation: string, account = fakeAccount(userId)) {
    const ctx: SupportToolContext = {
      tenant: { ...({} as SupportToolContext['tenant']) },
      locale: 'en',
      conversationId: conversation,
      sessionId: 'session-0001',
      aiNoticeVersion: '2027-01-v1',
      clientContext: null,
      actor: { userId, name: 'Ada', username: 'ada', email: 'ada@example.test' },
      account: account.port,
      history: [{ role: 'user', content: 'cancel my plan' }],
      store: store(),
      admitHandoff: async () => true,
    };
    return { ctx, account };
  }

  async function tenantContext(userId: string, conversation: string) {
    const { findSupportTenant } = await import('../tenants.js');
    const built = context(userId, conversation);
    const tenant = findSupportTenant('oxy');
    if (!tenant) throw new Error('oxy tenant');
    // The approval rails are for a tenant that turns the account tools on; Oxy's assistant does not.
    built.ctx.tenant = { ...tenant, accountTools: true };
    return built;
  }

  const draft = async (userId: string, conversation: string) => {
    const { ctx, account } = await tenantContext(userId, conversation);
    const gate = supportApprovalGate({
      tenantId: 'oxy',
      oxyUserId: userId,
      conversationId: conversation,
      userMessages: ['cancel my plan'],
      requestText: 'cancel my plan',
    });
    const { tools } = buildSupportTools(ctx, gate);
    const result = await tools.support_cancel_subscription?.execute?.(
      { sourceId: 'sub_own_1', reason: 'too expensive' },
      { toolCallId: 'call-1', messages: [] },
    );
    return { gate, result, account, ctx };
  };

  const requestOf = (id: string) => ({ user: { id, username: 'ada' } }) as unknown as Request;

  it('saves a frozen draft with a preview of real facts, and runs nothing', async () => {
    const userId = randomUUID();
    const conversation = conversationId();
    const { gate, result, account } = await draft(userId, conversation);
    expect(result).toMatchObject({ status: 'awaiting_approval' });
    expect(account.calls.map((call) => call.method)).toEqual(['subscriptions']);
    const row = gate.current;
    expect(row).toMatchObject({
      oxyUserId: userId,
      agentId: 'support:oxy',
      origin: 'chat',
      conversationId: conversation,
      toolName: 'support_cancel_subscription',
      status: 'pending',
    });
    expect(row?.args).toEqual({
      sourceId: 'sub_own_1',
      plan: 'Oxy Plus',
      endsOn: '2027-02-01T00:00:00.000Z',
      reason: 'too expensive',
    });
    expect(row?.preview.fields.map((field) => field.name)).toEqual([
      'sourceId',
      'plan',
      'endsOn',
      'reason',
    ]);
    // The widget finds it the way it finds every draft.
    expect((await getActionApproval(db, userId, row?.id ?? ''))?.id).toBe(row?.id);
  });

  it('is the same draft when the same message is retried', async () => {
    const userId = randomUUID();
    const conversation = conversationId();
    const first = await draft(userId, conversation);
    const second = await draft(userId, conversation);
    expect(second.gate.current?.id).toBe(first.gate.current?.id);
  });

  it('runs once, as the person, after they approve; nobody else can decide it', async () => {
    const userId = randomUUID();
    const { gate, account } = await draft(userId, conversationId());
    const id = gate.current?.id ?? '';

    expect(await decideActionApproval(db, randomUUID(), id, 'approved')).toBeNull();
    const approved = await decideActionApproval(db, userId, id, 'approved');
    expect(approved?.status).toBe('approved');

    const settled = await executeSupportApproval(
      db,
      requestOf(userId),
      approved as NonNullable<typeof approved>,
      store(),
      account.port,
    );
    expect(settled.status).toBe('executed');
    const cancels = account.calls.filter((call) => call.method === 'cancelSubscription');
    expect(cancels).toHaveLength(1);
    expect(cancels[0]?.args[0]).toBe('sub_own_1');
    // The approval's own idempotency key is the provider's action id.
    expect(cancels[0]?.args[1]).toBe(settled.idempotencyKey);

    const again = await executeSupportApproval(
      db,
      requestOf(userId),
      settled,
      store(),
      account.port,
    );
    expect(again.status).toBe('executed');
    expect(account.calls.filter((call) => call.method === 'cancelSubscription')).toHaveLength(1);
  });

  it('never runs a draft its owner rejected', async () => {
    const userId = randomUUID();
    const { gate, account } = await draft(userId, conversationId());
    const rejected = await decideActionApproval(db, userId, gate.current?.id ?? '', 'rejected');
    expect(rejected?.status).toBe('rejected');
    const out = await executeSupportApproval(
      db,
      requestOf(userId),
      rejected as NonNullable<typeof rejected>,
      store(),
      account.port,
    );
    expect(out.status).toBe('rejected');
    expect(account.calls.filter((call) => call.method === 'cancelSubscription')).toHaveLength(0);
  });

  it('does not let another account’s request execute a draft', async () => {
    const userId = randomUUID();
    const { gate, account } = await draft(userId, conversationId());
    const approved = await decideActionApproval(db, userId, gate.current?.id ?? '', 'approved');
    const out = await executeSupportApproval(
      db,
      requestOf(randomUUID()),
      approved as NonNullable<typeof approved>,
      store(),
      account.port,
    );
    expect(out.status).toBe('approved');
    expect(account.calls.filter((call) => call.method === 'cancelSubscription')).toHaveLength(0);
  });

  it('closes a draft that was approved but never executed, never dispatching it blind', async () => {
    const userId = randomUUID();
    const { gate, account } = await draft(userId, conversationId());
    const approved = await decideActionApproval(db, userId, gate.current?.id ?? '', 'approved');
    // Inside the approving request's grace, the worker leaves it.
    await expect(
      closeOrphanedSupportApproval(db, approved as NonNullable<typeof approved>, new Date()),
    ).rejects.toThrow('still being executed');
    await closeOrphanedSupportApproval(
      db,
      approved as NonNullable<typeof approved>,
      new Date(Date.now() + 10 * 60_000),
    );
    const closed = await getActionApproval(db, userId, gate.current?.id ?? '');
    expect(closed).toMatchObject({ status: 'failed' });
    expect(closed?.error).toContain('Ask again');
    expect(account.calls.filter((call) => call.method === 'cancelSubscription')).toHaveLength(0);
    expect(await claimActionExecution(db, approved as NonNullable<typeof approved>)).toBeNull();
  });
});

describe('POST /support/handoff, end to end on Postgres', () => {
  it('persists the ticket, the transcript, the notice version and the audit entry', async () => {
    const { default: express } = await import('express');
    const { createSupportRouter } = await import('../../../routes/support.js');
    const app = express();
    app.use('/support', createSupportRouter());
    const server = await new Promise<import('node:http').Server>((resolve) => {
      const started = app.listen(0, '127.0.0.1', () => resolve(started));
    });
    try {
      const { port } = server.address() as import('node:net').AddressInfo;
      const conversationId = `conversation-${randomUUID().slice(0, 12)}`;
      const res = await fetch(`http://127.0.0.1:${port}/support/handoff`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'X-Support-Tenant': 'oxy',
          Origin: 'https://oxy.so',
        },
        body: JSON.stringify({
          tenantId: 'oxy',
          locale: 'en',
          aiNoticeVersion: '2027-01-v1',
          sessionId: 'session-pg-0001',
          conversationId,
          email: 'visitor@example.test',
          reason: 'I need a person',
          transcript: [
            { role: 'user', content: 'Help' },
            { role: 'assistant', content: 'I am an AI assistant. How can I help?' },
            { role: 'user', content: 'A person please' },
          ],
        }),
      });
      expect(res.status).toBe(200);
      const body = (await res.json()) as { ok: boolean; ticketId: string; status: string };
      expect(body).toMatchObject({ ok: true, status: 'open', conversationId });
      const ticket = await findSupportTicket(db, 'oxy', body.ticketId);
      expect(ticket).toMatchObject({
        requesterEmail: 'visitor@example.test',
        aiNoticeVersion: '2027-01-v1',
        conversationId,
        status: 'open',
        channel: 'widget',
      });
      expect(
        (await listSupportMessages(db, 'oxy', body.ticketId)).map((m) => [m.senderType, m.body]),
      ).toEqual([
        ['customer', 'Help'],
        ['ai', 'I am an AI assistant. How can I help?'],
        ['customer', 'A person please'],
      ]);
      expect(await listSupportAuditLogs(db, 'oxy', body.ticketId)).toMatchObject([
        { action: 'handoff_created', aiNoticeVersion: '2027-01-v1', conversationId },
      ]);
    } finally {
      await new Promise<void>((resolve) => server.close(() => resolve()));
    }
  });
});
