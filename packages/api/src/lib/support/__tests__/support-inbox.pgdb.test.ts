/**
 * The human side of customer support on a REAL Postgres, through the real routers:
 * the staff inbox (permission, tenant isolation, replies, notes, assignment, decisions), the
 * customer's way back into a ticket, and mail in and out. Oxy (who holds the operator key, who
 * is calling, who sends mail) is the only thing faked.
 */
import type { Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import express from 'express';
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { closePostgres, connectPostgres, getDb, type ApiDatabase } from '../../../db/index.js';
import {
  createSupportTicket,
  listSupportAuditLogs,
  listSupportMessages,
} from '../../../db/support/supportRepository.js';
import { drainEffects } from '../../effects/worker.js';
import { resetLocalWindows } from '../../sliding-window-limiter.js';
import { type OutgoingSupportMail, setSupportMailPort, SupportMailError } from '../mail.js';
import { resetSupportRateLimits } from '../rate-limit.js';

vi.mock('../../logger.js', () => {
  const child = { info: vi.fn(), warn: vi.fn(), error: vi.fn(), debug: vi.fn() };
  return { createLogger: () => child, log: new Proxy({}, { get: () => child }) };
});
vi.mock('../../realtime/conversations.js', () => ({
  publishConversation: vi.fn(async () => undefined),
}));
vi.mock('../../../middleware/auth.js', () => ({
  // `Bearer user:<id>` is a person; `Bearer service` a service token; anything else, refused by Oxy.
  authenticateToken: (
    req: { headers: { authorization?: string }; user?: unknown; serviceApp?: unknown },
    res: { status: (code: number) => { json: (body: unknown) => void } },
    next: () => void,
  ) => {
    const token = req.headers.authorization?.replace(/^Bearer\s+/i, '') ?? '';
    if (token.startsWith('user:')) {
      const id = token.split(':')[1];
      req.user = {
        id,
        username: `u_${id}`,
        email: `${id}@example.test`,
        name: { displayName: `Name of ${id}` },
      };
      return next();
    }
    if (token === 'service') {
      req.serviceApp = { appId: 'svc' };
      req.user = { id: 'acting-as' };
      return next();
    }
    res.status(401).json({ error: 'unauthorized' });
  },
}));

import { createSupportRouter, databaseSupportStore } from '../../../routes/support.js';
import { OXY_INBOX_APPLICATION_ID } from '../../../routes/support-inbound-email.js';

const ORIGIN = 'https://oxy.so';
let db: ApiDatabase;
let server: Server;
let base: string;
const sent: OutgoingSupportMail[] = [];

beforeAll(async () => {
  const connected = connectPostgres(process.env.DATABASE_URL);
  if (!connected) throw new Error('No test database');
  db = connected;
  const app = express();
  app.use(
    '/support',
    createSupportRouter({
      model: async () => {
        throw new Error('no model here');
      },
      store: databaseSupportStore(),
      staff: {
        permissions: async (req) => ({
          has: () => {
            const id = (req as { user?: { id?: string } }).user?.id ?? '';
            if (id === 'oxy-down') throw new Error('Oxy could not answer');
            return id.startsWith('staff');
          },
        }),
        resolveHandle: async (username) => (username === 'grace' ? { id: 'staff-grace' } : null),
      },
      authenticateInbound: (req, res, next) => {
        const token = req.headers.authorization?.replace(/^Bearer\s+/i, '') ?? '';
        if (token === 'service:inbox') {
          Object.assign(req, {
            serviceApp: { appId: OXY_INBOX_APPLICATION_ID, authority: 'first_party' },
          });
          return next();
        }
        if (token === 'service:other') {
          Object.assign(req, { serviceApp: { appId: 'someone-else', authority: 'first_party' } });
          return next();
        }
        res.status(401).json({ error: 'unauthorized' });
      },
    }),
  );
  await new Promise<void>((resolve) => {
    server = app.listen(0, '127.0.0.1', () => resolve());
  });
  base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
});

afterAll(async () => {
  await new Promise<void>((resolve) => server.close(() => resolve()));
  setSupportMailPort(null);
  await closePostgres();
});

beforeEach(() => {
  sent.length = 0;
  setSupportMailPort({
    async send(mail) {
      sent.push(mail);
    },
  });
  resetLocalWindows();
  resetSupportRateLimits();
});

// biome-ignore lint/suspicious/noExplicitAny: a test reads whatever shape the route answered
type Answer = Record<string, any>;

async function call(
  path: string,
  init: { method?: string; token?: string; body?: unknown; headers?: Record<string, string> } = {},
) {
  const res = await fetch(`${base}/support${path}`, {
    method: init.method ?? (init.body === undefined ? 'GET' : 'POST'),
    headers: {
      'Content-Type': 'application/json',
      'X-Support-Tenant': 'oxy',
      Origin: ORIGIN,
      ...(init.token ? { Authorization: `Bearer ${init.token}` } : {}),
      ...init.headers,
    },
    ...(init.body === undefined ? {} : { body: JSON.stringify(init.body) }),
  });
  const text = await res.text();
  return { status: res.status, body: text ? (JSON.parse(text) as Answer) : ({} as Answer) };
}

const staff = (id = 'staff-ada') => `user:${id}`;

let counter = 0;
async function widgetTicket(over: Partial<Parameters<typeof createSupportTicket>[1]> = {}) {
  counter += 1;
  return createSupportTicket(
    db,
    {
      tenantId: 'oxy',
      conversationId: `conversation-${counter}`,
      sessionId: `session-${counter}`,
      userId: null,
      requesterEmail: `visitor${counter}@example.test`,
      category: 'general',
      subject: `Help requested: question ${counter}`,
      ...over,
    },
    [
      { senderType: 'customer', body: 'Hello, I need a person' },
      { senderType: 'ai', senderName: 'AI assistant', body: 'I will ask a teammate.' },
    ],
    { action: 'handoff_created' },
  );
}

describe('who may use the staff inbox', () => {
  it('asks for a session, then for the operator key, and says nothing else to anyone else', async () => {
    const ticket = await widgetTicket();
    expect((await call('/staff/oxy/tickets')).status).toBe(401);
    // A signed-in person without the key gets the 404 of a route that is not there.
    expect((await call('/staff/oxy/tickets', { token: 'user:customer-1' })).status).toBe(404);
    expect(
      (await call(`/staff/oxy/tickets/${ticket.id}`, { token: 'user:customer-1' })).status,
    ).toBe(404);
    expect(
      (
        await call(`/staff/oxy/tickets/${ticket.id}/reply`, {
          token: 'user:customer-1',
          body: { body: 'hi' },
        })
      ).status,
    ).toBe(404);
    expect((await call('/staff/oxy/tickets', { token: staff() })).status).toBe(200);
    // A service token is not a person.
    expect((await call('/staff/oxy/tickets', { token: 'service' })).status).toBe(401);
  });

  it('says "Oxy could not answer" as a 503, never as "not staff"', async () => {
    expect((await call('/staff/oxy/tickets', { token: 'user:oxy-down' })).status).toBe(503);
    expect((await call('/staff/me', { token: 'user:oxy-down' })).status).toBe(503);
  });

  it('answers /me for a visitor, a non-staff person and a staff member', async () => {
    expect((await call('/staff/me')).body).toMatchObject({ userId: null, isStaff: false });
    expect((await call('/staff/me', { token: 'user:customer-1' })).body).toEqual({
      userId: 'customer-1',
      isStaff: false,
      permission: 'support.operate',
    });
    const me = await call('/staff/me', { token: staff() });
    expect(me.body).toMatchObject({
      isStaff: true,
      tenants: [{ id: 'oxy', supportEmail: 'support@oxy.so' }],
    });
  });
});

describe('tenant isolation', () => {
  it('never shows a ticket of one tenant under another, or under an unknown one', async () => {
    const other = await widgetTicket({ tenantId: 'another-product' });
    const mine = await widgetTicket();
    const list = await call('/staff/oxy/tickets?limit=100', { token: staff() });
    const ids = list.body.tickets.map((t: { id: string }) => t.id);
    expect(ids).toContain(mine.id);
    expect(ids).not.toContain(other.id);
    expect((await call(`/staff/oxy/tickets/${other.id}`, { token: staff() })).status).toBe(404);
    expect(
      (await call(`/staff/oxy/tickets/${other.id}/notes`, { token: staff(), body: { body: 'x' } }))
        .status,
    ).toBe(404);
    expect(
      (
        await call(`/staff/oxy/tickets/${other.id}/status`, {
          token: staff(),
          body: { status: 'closed' },
        })
      ).status,
    ).toBe(404);
    expect((await call('/staff/another-product/tickets', { token: staff() })).status).toBe(404);
  });
});

describe('the inbox list', () => {
  it('filters, counts and pages by latest activity', async () => {
    const a = await widgetTicket({ category: 'billing', subject: 'Invoice 100% wrong' });
    const b = await widgetTicket({ category: 'refund' });
    await call(`/staff/oxy/tickets/${b.id}/assign`, { token: staff(), body: { assignee: 'me' } });
    await call(`/staff/oxy/tickets/${a.id}/status`, {
      token: staff(),
      body: { status: 'resolved' },
    });

    const billing = await call('/staff/oxy/tickets?category=billing', { token: staff() });
    expect(billing.body.tickets.map((t: { id: string }) => t.id)).toEqual([a.id]);
    // `%` in a search is the person's character, not a wildcard.
    const percent = await call(`/staff/oxy/tickets?q=${encodeURIComponent('100%')}`, {
      token: staff(),
    });
    expect(percent.body.tickets.map((t: { id: string }) => t.id)).toEqual([a.id]);
    const mine = await call('/staff/oxy/tickets?assignee=me&status=open,pending', {
      token: staff(),
    });
    expect(mine.body.tickets.map((t: { id: string }) => t.id)).toEqual([b.id]);
    expect(mine.body.counts.resolved).toBeGreaterThanOrEqual(1);
    expect(mine.body.tickets[0]).toMatchObject({
      channel: 'widget',
      identity: 'unverified',
      messageCount: 2,
    });

    const first = await call('/staff/oxy/tickets?limit=1', { token: staff() });
    expect(first.body.tickets).toHaveLength(1);
    expect(first.body.nextCursor).toEqual(expect.any(String));
    const second = await call(`/staff/oxy/tickets?limit=1&cursor=${first.body.nextCursor}`, {
      token: staff(),
    });
    expect(second.body.tickets[0].id).not.toBe(first.body.tickets[0].id);
    expect((await call('/staff/oxy/tickets?cursor=garbage', { token: staff() })).status).toBe(400);
    expect((await call('/staff/oxy/tickets?status=nope', { token: staff() })).status).toBe(400);
  });
});

describe('replying, noting, assigning, closing, deciding', () => {
  it('mails a reply once, threads it, and never mails or shows a note to the customer', async () => {
    const ticket = await widgetTicket();
    const reply = await call(`/staff/oxy/tickets/${ticket.id}/reply`, {
      token: staff(),
      body: { body: 'Hi, this is Ada from support.', clientRequestId: 'request-0001' },
    });
    expect(reply.status).toBe(201);
    expect(reply.body.message).toMatchObject({
      senderType: 'staff',
      internal: false,
      emailDelivery: 'pending',
    });
    expect(reply.body.ticket).toMatchObject({
      status: 'pending',
      awaitingStaff: false,
      assigneeId: 'staff-ada',
    });

    // The same click twice is one message and one mail.
    const again = await call(`/staff/oxy/tickets/${ticket.id}/reply`, {
      token: staff(),
      body: { body: 'Hi, this is Ada from support.', clientRequestId: 'request-0001' },
    });
    expect(again.status).toBe(200);
    expect(again.body.message.id).toBe(reply.body.message.id);

    const note = await call(`/staff/oxy/tickets/${ticket.id}/notes`, {
      token: staff(),
      body: { body: 'Internal: looks like a duplicate charge' },
    });
    expect(note.body.message).toMatchObject({ internal: true, emailDelivery: 'none' });

    const drained = await drainEffects(db);
    expect(drained.processed).toBeGreaterThanOrEqual(1);
    expect(sent).toHaveLength(1);
    expect(sent[0]).toMatchObject({
      from: 'support@oxy.so',
      to: { address: ticket.requesterEmail },
      subject: `Re: ${ticket.subject}`,
      text: 'Hi, this is Ada from support.',
    });
    expect(sent[0]?.messageId).toMatch(/^<[0-9a-f-]{36}@oxy\.so>$/);
    expect(sent.some((mail) => mail.text.includes('Internal'))).toBe(false);

    const detail = await call(`/staff/oxy/tickets/${ticket.id}`, { token: staff() });
    const replyRow = detail.body.messages.find(
      (m: { id: string }) => m.id === reply.body.message.id,
    );
    expect(replyRow.emailDelivery).toBe('sent');
    expect(detail.body.messages.filter((m: { internal: boolean }) => m.internal)).toHaveLength(1);
    expect(detail.body.audit.map((a: { action: string }) => a.action)).toEqual(
      expect.arrayContaining(['handoff_created', 'staff_reply', 'staff_note']),
    );
  });

  it('keeps a reply queued when Oxy is down, and marks a refused address failed for good', async () => {
    const ticket = await widgetTicket();
    const reply = await call(`/staff/oxy/tickets/${ticket.id}/reply`, {
      token: staff(),
      body: { body: 'Answer one' },
    });
    setSupportMailPort({
      async send() {
        throw new SupportMailError('down', false);
      },
    });
    const failed = await drainEffects(db);
    expect(failed.failed).toBeGreaterThanOrEqual(1);
    const [stillPending] = (await listSupportMessages(db, 'oxy', ticket.id)).filter(
      (m) => m.id === reply.body.message.id,
    );
    expect(stillPending?.emailDelivery).toBe('pending');

    const second = await widgetTicket();
    const refused = await call(`/staff/oxy/tickets/${second.id}/reply`, {
      token: staff(),
      body: { body: 'Answer two' },
    });
    setSupportMailPort({
      async send() {
        throw new SupportMailError('suppressed', true);
      },
    });
    await drainEffects(db);
    const rows = await listSupportMessages(db, 'oxy', second.id);
    expect(rows.find((m) => m.id === refused.body.message.id)?.emailDelivery).toBe('failed');
  });

  it('assigns to me, to a username and to nobody, and changes status with its audit', async () => {
    const ticket = await widgetTicket();
    const path = `/staff/oxy/tickets/${ticket.id}`;
    expect(
      (await call(`${path}/assign`, { token: staff(), body: { assignee: 'me' } })).body.ticket,
    ).toMatchObject({
      assigneeId: 'staff-ada',
    });
    expect(
      (await call(`${path}/assign`, { token: staff(), body: { assignee: { username: 'grace' } } }))
        .body.ticket,
    ).toMatchObject({
      assigneeId: 'staff-grace',
      assigneeName: '@grace',
    });
    expect(
      (await call(`${path}/assign`, { token: staff(), body: { assignee: { username: 'nobody' } } }))
        .status,
    ).toBe(404);
    expect(
      (await call(`${path}/assign`, { token: staff(), body: { assignee: null } })).body.ticket
        .assigneeId,
    ).toBeNull();
    const closed = await call(`${path}/status`, { token: staff(), body: { status: 'closed' } });
    expect(closed.body.ticket).toMatchObject({ status: 'closed' });
    expect(closed.body.ticket.resolvedAt).toEqual(expect.any(String));
    const reopened = await call(`${path}/status`, { token: staff(), body: { status: 'open' } });
    expect(reopened.body.ticket.resolvedAt).toBeNull();
    const audit = await listSupportAuditLogs(db, 'oxy', ticket.id);
    expect(audit.filter((a) => a.action === 'status_changed').map((a) => a.metadata)).toEqual([
      { from: 'open', to: 'closed' },
      { from: 'closed', to: 'open' },
    ]);
    expect(
      (await call(`${path}/status`, { token: staff(), body: { status: 'deleted' } })).status,
    ).toBe(400);
  });

  it('records a decision with the reviewer and time the server saw, and executes nothing', async () => {
    const ticket = await widgetTicket({ category: 'refund' });
    const path = `/staff/oxy/tickets/${ticket.id}/decisions`;
    const decided = await call(path, {
      token: staff('staff-ada'),
      // Whatever a body says about who reviewed, the session decides.
      body: {
        kind: 'refund',
        outcome: 'approved',
        note: 'Charged twice, confirmed in Peable',
        amountMinor: 1299,
        currency: 'EUR',
        reviewerId: 'someone-else',
      },
    });
    expect(decided.status).toBe(201);
    expect(decided.body.decision).toMatchObject({
      kind: 'refund',
      outcome: 'approved',
      amountMinor: 1299,
      currency: 'EUR',
      reviewerId: 'staff-ada',
      reviewerName: 'Name of staff-ada',
    });
    expect(Date.parse(decided.body.decision.decidedAt)).toBeGreaterThan(Date.now() - 60_000);
    // An amount belongs to an approved refund.
    expect(
      (
        await call(path, {
          token: staff(),
          body: {
            kind: 'account_deletion',
            outcome: 'approved',
            note: 'ok',
            amountMinor: 5,
            currency: 'EUR',
          },
        })
      ).status,
    ).toBe(400);
    expect(
      (
        await call(path, {
          token: staff(),
          body: { kind: 'refund', outcome: 'denied', note: 'no' },
        })
      ).status,
    ).toBe(201);
    const detail = await call(`/staff/oxy/tickets/${ticket.id}`, { token: staff() });
    expect(detail.body.decisions).toHaveLength(2);
    expect(
      detail.body.audit.find((a: { action: string }) => a.action === 'decision_recorded').metadata,
    ).toMatchObject({
      kind: 'refund',
      identity: 'unverified',
    });
    expect(sent).toHaveLength(0);
  });
});

describe('the customer coming back', () => {
  it('lets a visitor in with their secret only, and keeps notes out', async () => {
    const handoff = await call('/handoff', {
      body: {
        tenantId: 'oxy',
        locale: 'en',
        aiNoticeVersion: '2027-01-v1',
        sessionId: 'session-visitor-1',
        conversationId: 'conversation-visitor-1',
        email: 'Visitor@Example.test',
        reason: 'Need help',
        transcript: [{ role: 'user', content: 'Hello' }],
      },
    });
    const { ticketId, ticketToken } = handoff.body;
    expect(ticketToken).toEqual(expect.any(String));
    const stored = await call(`/staff/oxy/tickets/${ticketId}`, { token: staff() });
    expect(JSON.stringify(stored.body)).not.toContain(ticketToken);

    await call(`/staff/oxy/tickets/${ticketId}/reply`, {
      token: staff(),
      body: { body: 'We are on it.' },
    });
    await call(`/staff/oxy/tickets/${ticketId}/notes`, {
      token: staff(),
      body: { body: 'secret staff note' },
    });

    const path = `/tickets/${ticketId}/messages`;
    const ok = await call(path, { headers: { 'X-Support-Ticket-Token': ticketToken } });
    expect(ok.status).toBe(200);
    expect(
      ok.body.messages.map((m: { senderType: string; body: string }) => [m.senderType, m.body]),
    ).toEqual([
      ['customer', 'Hello'],
      ['staff', 'We are on it.'],
    ]);
    expect(JSON.stringify(ok.body)).not.toContain('secret staff note');
    expect(ok.body.messages[1].senderName).toBe('Name of staff-ada');
    expect(Object.keys(ok.body.messages[1]).sort()).toEqual([
      'body',
      'createdAt',
      'id',
      'senderName',
      'senderType',
    ]);

    // The widget's session id, a wrong secret, no secret and another account open nothing.
    expect(
      (await call(path, { headers: { 'X-Support-Ticket-Token': 'A'.repeat(43) } })).status,
    ).toBe(404);
    expect(
      (await call(path, { headers: { 'X-Support-Ticket-Token': 'session-visitor-1' } })).status,
    ).toBe(404);
    expect((await call(path)).status).toBe(404);
    expect((await call(path, { token: 'user:someone-else' })).status).toBe(404);
    // Another tenant's header is not a way in.
    expect(
      (
        await call(path, {
          headers: { 'X-Support-Ticket-Token': ticketToken, 'X-Support-Tenant': 'nope' },
        })
      ).status,
    ).toBe(400);

    // Only what is new, by cursor.
    const next = await call(`${path}?after=${ok.body.nextCursor}`, {
      headers: { 'X-Support-Ticket-Token': ticketToken },
    });
    expect(next.body.messages).toEqual([]);
    await call(`/staff/oxy/tickets/${ticketId}/reply`, {
      token: staff(),
      body: { body: 'One more thing.' },
    });
    const fresh = await call(`${path}?after=${ok.body.nextCursor}`, {
      headers: { 'X-Support-Ticket-Token': ticketToken },
    });
    expect(fresh.body.messages.map((m: { body: string }) => m.body)).toEqual(['One more thing.']);

    // They answer; the ticket is the team's again.
    const answered = await call(path, {
      body: { body: 'Thanks!', clientRequestId: 'customer-req-1' },
      headers: { 'X-Support-Ticket-Token': ticketToken },
    });
    expect(answered.status).toBe(201);
    const detail = await call(`/staff/oxy/tickets/${ticketId}`, { token: staff() });
    expect(detail.body.ticket).toMatchObject({ status: 'open', awaitingStaff: true });
    // A closed ticket stays closed for the customer.
    await call(`/staff/oxy/tickets/${ticketId}/status`, {
      token: staff(),
      body: { status: 'closed' },
    });
    expect(
      (
        await call(path, {
          body: { body: 'Hello?' },
          headers: { 'X-Support-Ticket-Token': ticketToken },
        })
      ).status,
    ).toBe(409);
  });

  it("reaches a signed-in person's ticket as that account and nobody else", async () => {
    const handoff = await call('/handoff', {
      token: 'user:customer-7',
      body: {
        tenantId: 'oxy',
        locale: 'en',
        aiNoticeVersion: '2027-01-v1',
        sessionId: 'session-signed-7',
        transcript: [{ role: 'user', content: 'Help' }],
      },
    });
    expect(handoff.body.ticketToken).toBeNull();
    const id = handoff.body.ticketId;
    const detail = await call(`/staff/oxy/tickets/${id}`, { token: staff() });
    expect(detail.body.ticket).toMatchObject({
      identity: 'account',
      userId: 'customer-7',
      requesterEmail: 'customer-7@example.test',
    });
    expect((await call(`/tickets/${id}/messages`, { token: 'user:customer-7' })).status).toBe(200);
    expect((await call(`/tickets/${id}/messages`, { token: 'user:customer-8' })).status).toBe(404);
    expect((await call(`/tickets/${id}/messages`)).status).toBe(404);
    const mine = await call('/tickets', { token: 'user:customer-7' });
    expect(mine.body.tickets.map((t: { id: string }) => t.id)).toEqual([id]);
    expect((await call('/tickets', { token: 'user:customer-8' })).body.tickets).toEqual([]);
    expect((await call('/tickets')).status).toBe(401);
  });
});

function inbound(over: Record<string, unknown> = {}, message: Record<string, unknown> = {}) {
  counter += 1;
  return {
    eventId: `event-${counter}:support_email`,
    to: 'support@oxy.so',
    receivedAt: new Date().toISOString(),
    message: {
      messageId: `<inbound-${counter}@mail.example.test>`,
      inReplyTo: null,
      references: [],
      from: { address: `person${counter}@example.test`, name: 'A Person' },
      subject: 'Cannot log in',
      text: 'I cannot log in to my account.\n\nPlease help.',
      headers: {},
      attachments: [{ filename: 'screenshot.png', contentType: 'image/png', size: 1234 }],
      ...message,
    },
    ...over,
  };
}

describe('mail in', () => {
  const post = (body: unknown, token = 'service:inbox') => call('/inbound-email', { token, body });

  it("is Oxy Inbox's and nobody else's", async () => {
    expect((await call('/inbound-email', { body: inbound() })).status).toBe(401);
    expect((await post(inbound(), 'service:other')).status).toBe(403);
    expect((await post(inbound(), 'user:staff-ada')).status).toBe(401);
  });

  it('opens an email ticket, once, with the sender as a claim and never as an account', async () => {
    const mail = inbound();
    const first = await post(mail);
    expect(first.status).toBe(200);
    expect(first.body).toMatchObject({ ok: true, created: true, duplicate: false });
    const again = await post(mail);
    expect(again.body).toMatchObject({
      ticketId: first.body.ticketId,
      created: false,
      duplicate: true,
    });

    const detail = await call(`/staff/oxy/tickets/${first.body.ticketId}`, { token: staff() });
    expect(detail.body.ticket).toMatchObject({
      channel: 'email',
      identity: 'unverified',
      userId: null,
      subject: 'Cannot log in',
      requesterName: 'A Person',
      awaitingStaff: true,
    });
    expect(detail.body.messages).toHaveLength(1);
    expect(detail.body.messages[0]).toMatchObject({
      senderType: 'customer',
      via: 'email',
      body: 'I cannot log in to my account.\n\nPlease help.',
      attachments: [{ filename: 'screenshot.png', contentType: 'image/png', size: 1234 }],
    });
    // Even the sender cannot reach an email ticket through the widget API, with any secret.
    expect(
      (
        await call(`/tickets/${first.body.ticketId}/messages`, {
          headers: { 'X-Support-Ticket-Token': 'A'.repeat(43) },
        })
      ).status,
    ).toBe(404);
  });

  it('threads a reply to our mail onto its ticket, from the same sender only', async () => {
    const opened = await post(
      inbound({}, { from: { address: 'Customer@Example.test', name: 'Cu' } }),
    );
    const ticketId = opened.body.ticketId;
    await call(`/staff/oxy/tickets/${ticketId}/reply`, {
      token: staff(),
      body: { body: 'What browser?' },
    });
    await drainEffects(db);
    const ours = sent.filter((mail) => mail.to.address === 'customer@example.test');
    expect(ours).toHaveLength(1);
    const ourId = ours[0]?.messageId as string;
    // The first mail's id is in References so the customer's client keeps one thread.
    expect(ours[0]?.references).toHaveLength(1);

    const reply = await post(
      inbound(
        {},
        {
          from: { address: 'customer@example.test', name: 'Cu' },
          inReplyTo: ourId,
          references: [ourId],
          subject: 'Re: Cannot log in',
          text: 'Firefox.',
        },
      ),
    );
    expect(reply.body).toMatchObject({ ticketId, created: false, threaded: true });
    const detail = await call(`/staff/oxy/tickets/${ticketId}`, { token: staff() });
    expect(detail.body.ticket).toMatchObject({ status: 'open', awaitingStaff: true });
    expect(detail.body.messages.at(-1)).toMatchObject({
      senderType: 'customer',
      via: 'email',
      body: 'Firefox.',
    });

    // Somebody else who has the Message-ID gets a ticket of their own, with a note for staff.
    const stranger = await post(
      inbound(
        {},
        {
          from: { address: 'stranger@example.test' },
          inReplyTo: ourId,
          references: [ourId],
          text: 'Injected text',
        },
      ),
    );
    expect(stranger.body).toMatchObject({ created: true, threaded: false });
    expect(stranger.body.ticketId).not.toBe(ticketId);
    const original = await call(`/staff/oxy/tickets/${ticketId}`, { token: staff() });
    expect(JSON.stringify(original.body)).not.toContain('Injected text');
    const strangerDetail = await call(`/staff/oxy/tickets/${stranger.body.ticketId}`, {
      token: staff(),
    });
    expect(
      strangerDetail.body.messages.find((m: { internal: boolean }) => m.internal).body,
    ).toContain(ticketId);
  });

  it('does not attach mail to a widget ticket by its sender address alone', async () => {
    const widget = await widgetTicket({ requesterEmail: 'same@example.test' });
    const unrelated = await post(
      inbound({}, { from: { address: 'same@example.test' }, subject: 'Another matter' }),
    );
    expect(unrelated.body).toMatchObject({ created: true, threaded: false });
    expect(unrelated.body.ticketId).not.toBe(widget.id);
    const theirs = await listSupportMessages(db, 'oxy', widget.id);
    expect(theirs.some((m) => m.via === 'email')).toBe(false);
  });

  it("answers a closed ticket's reply with a new ticket", async () => {
    const opened = await post(inbound());
    await call(`/staff/oxy/tickets/${opened.body.ticketId}/reply`, {
      token: staff(),
      body: { body: 'Done' },
    });
    await drainEffects(db);
    await call(`/staff/oxy/tickets/${opened.body.ticketId}/status`, {
      token: staff(),
      body: { status: 'closed' },
    });
    const requester = (await call(`/staff/oxy/tickets/${opened.body.ticketId}`, { token: staff() }))
      .body.ticket.requesterEmail;
    const ourId = sent.filter((mail) => mail.to.address === requester).at(-1)?.messageId as string;
    const reply = await post(
      inbound({}, { from: { address: requester }, inReplyTo: ourId, references: [ourId] }),
    );
    expect(reply.body).toMatchObject({ created: true, threaded: false });
  });

  it("sets machines' mail aside for the mailbox instead of opening tickets", async () => {
    const machine = [
      { headers: { 'auto-submitted': 'auto-replied' } },
      { headers: { precedence: 'bulk' } },
      { headers: { 'list-id': '<news.example.test>' } },
      { headers: { 'x-auto-response-suppress': 'All' } },
      { headers: { 'return-path': '<>' } },
      { headers: { 'content-type': 'multipart/report; report-type=delivery-status' } },
      { from: { address: 'mailer-daemon@example.test' } },
      { from: { address: 'support@oxy.so' } },
      { from: { address: 'support+billing@oxy.so' } },
    ];
    for (const message of machine) {
      const res = await post(inbound({}, message));
      expect(res.status).toBe(200);
      expect(res.body.ignored, JSON.stringify(message)).toEqual(
        expect.stringMatching(/auto_generated|own_address/),
      );
      expect(res.body.ticketId).toBeUndefined();
    }
    // `Auto-Submitted: no` is a person.
    expect((await post(inbound({}, { headers: { 'auto-submitted': 'no' } }))).body.created).toBe(
      true,
    );
  });

  it('refuses what it could never file, and paces one sender', async () => {
    expect((await post({ nope: true })).status).toBe(400);
    expect((await post(inbound({ to: 'sales@oxy.so' }))).status).toBe(422);
    const sender = { from: { address: 'flood@example.test' } };
    const results = [];
    for (let index = 0; index < 7; index += 1) results.push((await post(inbound({}, sender))).body);
    expect(results.filter((r) => r.created)).toHaveLength(5);
    expect(results.at(-1)).toMatchObject({ ok: true, ignored: 'rate_limited' });
  });

  it('accepts plus-addressed support mail for the tenant', async () => {
    expect((await post(inbound({ to: 'Support+billing@oxy.so' }))).body.created).toBe(true);
  });
});

describe('the database', () => {
  it('is the handle the routes use', () => {
    expect(getDb()).toBe(db);
  });
});
