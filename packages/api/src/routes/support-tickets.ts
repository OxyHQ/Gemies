/**
 * A customer's way back into a request for a person: read what the team answered, and answer.
 *
 * | Route | Who |
 * | --- | --- |
 * | `GET /support/tickets` | a signed-in person: their own open requests |
 * | `GET /support/tickets/:id/messages?after=` | the request's customer |
 * | `POST /support/tickets/:id/messages` | the request's customer |
 *
 * "The request's customer" is decided by `lib/support/ticket-access.ts`: the signed-in account that
 * opened it, or the holder of the secret a visitor was given. A session id, an address, another
 * account and a request opened by email are all the same 404 as a request that does not exist.
 * Internal notes and system lines are never selected (`listCustomerMessages`), and the view
 * (`customerMessage`) carries no ids of staff.
 */
import express, { type NextFunction, type Request, type Response, Router } from 'express';
import { z } from 'zod';
import { getDb } from '../db/index.js';
import {
  addCustomerMessage,
  findSupportTicket,
  lastCustomerMessage,
  listCustomerMessages,
  listOwnSupportTickets,
  SupportTicketClosedError,
  SupportTicketMissingError,
  type SupportTicket,
} from '../db/support/supportRepository.js';
import {
  actorOf,
  addressCeiling,
  fail,
  identify,
  resolveTenant,
  retryAfter,
} from '../lib/support/http.js';
import { admitSupportRequest } from '../lib/support/rate-limit.js';
import type { SupportTenant } from '../lib/support/tenants.js';
import { customerMayAccess } from '../lib/support/ticket-access.js';
import { customerMessage, customerTicket } from '../lib/support/views.js';
import { untrustedMultilineText } from '../lib/untrusted-text.js';

const idShape = /^[A-Za-z0-9_-]{8,80}$/;
const PAGE = 50;

const sendBody = z.object({
  body: z.string().min(1).max(4_000),
  clientRequestId: z.string().regex(idShape).optional(),
});

function encodeAfter(message: { createdAt: Date; id: string }): string {
  return Buffer.from(JSON.stringify([message.createdAt.toISOString(), message.id])).toString(
    'base64url',
  );
}

function decodeAfter(value: unknown): { at: Date; id: string } | null | 'invalid' {
  if (value === undefined || value === '') return null;
  if (typeof value !== 'string' || value.length > 300) return 'invalid';
  try {
    const parsed: unknown = JSON.parse(Buffer.from(value, 'base64url').toString('utf8'));
    if (!Array.isArray(parsed) || typeof parsed[0] !== 'string' || typeof parsed[1] !== 'string') {
      return 'invalid';
    }
    const at = new Date(parsed[0]);
    return Number.isNaN(at.getTime()) ? 'invalid' : { at, id: parsed[1] };
  } catch {
    return 'invalid';
  }
}

export function createSupportTicketsRouter(): Router {
  const router = Router();
  const readCeiling = addressCeiling(240);
  const writeCeiling = addressCeiling(30);
  router.use(express.json({ limit: '32kb' }));
  // Whoever is reading is reading their own mail: nothing here is cacheable.
  router.use((_req, res, next) => {
    res.setHeader('Cache-Control', 'no-store');
    next();
  });

  function tenantOf(req: Request, res: Response): SupportTenant | null {
    const header = req.get('x-support-tenant');
    if (header === undefined) {
      fail(res, 400, 'unknown_tenant', 'This support widget is not set up for that product.');
      return null;
    }
    return resolveTenant(req, res, header);
  }

  /** The ticket, when this caller is its customer; otherwise the same 404 for every reason. */
  async function ownTicket(
    req: Request,
    res: Response,
    tenant: SupportTenant,
  ): Promise<SupportTicket | null> {
    const id = String(req.params.id);
    const ticket = idShape.test(id) ? await findSupportTicket(getDb(), tenant.id, id) : null;
    const token = req.get('x-support-ticket-token') ?? undefined;
    if (!ticket || !customerMayAccess(ticket, { userId: actorOf(req)?.userId ?? null, token })) {
      fail(res, 404, 'not_found', 'Not found.');
      return null;
    }
    return ticket;
  }

  router.get(
    '/',
    readCeiling,
    identify,
    async (req: Request, res: Response, next: NextFunction) => {
      try {
        const tenant = tenantOf(req, res);
        if (!tenant) return;
        const actor = actorOf(req);
        if (!actor)
          return fail(res, 401, 'authentication_required', 'Sign in to see your requests.');
        const tickets = await listOwnSupportTickets(getDb(), tenant.id, actor.userId, 5);
        res.json({ tickets: tickets.map(customerTicket) });
      } catch (error) {
        next(error);
      }
    },
  );

  router.get(
    '/:id/messages',
    readCeiling,
    identify,
    async (req: Request, res: Response, next: NextFunction) => {
      try {
        const tenant = tenantOf(req, res);
        if (!tenant) return;
        const latest = req.query.after === 'latest';
        const after = latest ? null : decodeAfter(req.query.after);
        if (after === 'invalid')
          return fail(res, 400, 'invalid_cursor', 'That cursor is not one support issued.');
        const ticket = await ownTicket(req, res, tenant);
        if (!ticket) return;
        // `after=latest`: the widget already shows the conversation, and only wants what comes next.
        const messages = latest
          ? []
          : await listCustomerMessages(getDb(), tenant.id, ticket.id, after, PAGE);
        const last = latest
          ? await lastCustomerMessage(getDb(), tenant.id, ticket.id)
          : messages[messages.length - 1];
        res.json({
          ticket: customerTicket(ticket),
          messages: messages.map((message) => customerMessage(message, `${tenant.name} Support`)),
          nextCursor: last ? encodeAfter(last) : latest ? null : (req.query.after ?? null),
          hasMore: messages.length === PAGE,
        });
      } catch (error) {
        next(error);
      }
    },
  );

  router.post(
    '/:id/messages',
    writeCeiling,
    identify,
    async (req: Request, res: Response, next: NextFunction) => {
      try {
        const tenant = tenantOf(req, res);
        if (!tenant) return;
        const parsed = sendBody.safeParse(req.body);
        if (!parsed.success)
          return fail(res, 400, 'invalid_request', 'The request is not what support expects.');
        const ticket = await ownTicket(req, res, tenant);
        if (!ticket) return;
        const actor = actorOf(req);
        const limits = actor ? tenant.signedIn : tenant.anonymous;
        const admission = await admitSupportRequest(
          'ticket_message',
          actor
            ? [{ kind: 'user', id: actor.userId }]
            : [
                { kind: 'ip', id: req.ip ?? 'unknown' },
                { kind: 'ticket', id: ticket.id },
              ],
          { perMinute: 6, perDay: limits.perDay },
        );
        if (!admission.allowed) return retryAfter(res, admission.retryAfterSeconds);
        const text = untrustedMultilineText(parsed.data.body, 4_000);
        if (text === '')
          return fail(res, 400, 'invalid_request', 'The request is not what support expects.');
        const result = await addCustomerMessage(getDb(), {
          tenantId: tenant.id,
          ticketId: ticket.id,
          body: text,
          userId: actor?.userId ?? null,
          name: actor?.name ?? null,
          clientRequestId: parsed.data.clientRequestId ?? null,
        });
        res.status(201).json({
          message: customerMessage(result.message, `${tenant.name} Support`),
          ticket: customerTicket(result.ticket),
        });
      } catch (error) {
        if (error instanceof SupportTicketClosedError) {
          return fail(res, 409, 'ticket_closed', 'This request is closed. Start a new one.');
        }
        if (error instanceof SupportTicketMissingError)
          return fail(res, 404, 'not_found', 'Not found.');
        next(error);
      }
    },
  );

  return router;
}
