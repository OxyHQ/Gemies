/**
 * The human side of support: the inbox the people behind `support@oxy.so` and the support chat work in.
 *
 * `/support/staff/*`, called from Oxy's admin with the staff member's own Oxy session.
 *
 * ## Who may
 *
 * Whoever holds Oxy's operator key `support.operate` on the Gemies application (oxy ADR 0056: the
 * key is declared in Oxy's first-party registry and follows the owning organization's owner and
 * admin roles; nothing here keeps a list of people). It is asked of Oxy with the request's own
 * verified session, and a write asks afresh, so a removed admin stops writing at once. A person
 * without the key gets the 404 of a route that does not exist; an Oxy that cannot answer is a 503,
 * never a "no". A service token, an app key or a channel is not a person and is refused.
 *
 * ## Tenant isolation
 *
 * The tenant is in the path and every query filters by it (`db/support/supportRepository.ts`), so a
 * ticket id of one product is a 404 under another's. The key is the application's, not a tenant's:
 * today every tenant is served by the same team.
 *
 * ## What it never does
 *
 * Internal notes are only ever returned here. Decisions (a refund, an account deletion) are
 * recorded with the reviewer and the time the server saw; nothing is executed. A reply is written
 * by a person and is the only thing mailed.
 */
import { OxyAppPermissionError } from '@oxy.so/core/server';
import express, {
  type NextFunction,
  type Request,
  type RequestHandler,
  type Response,
  Router,
} from 'express';
import { z } from 'zod';
import type { OxyAppPermissions } from '@oxy.so/core/server';
import { getDb } from '../db/index.js';
import {
  addInternalNote,
  addStaffReply,
  assignSupportTicket,
  countSupportTickets,
  findSupportTicket,
  InvalidCursorError,
  listSupportAuditLogs,
  listSupportDecisions,
  listSupportMessages,
  listSupportTickets,
  recordSupportDecision,
  setSupportTicketStatus,
  SupportTicketMissingError,
  ticketMessageCount,
  type SupportStaffActor,
} from '../db/support/supportRepository.js';
import {
  SUPPORT_CATEGORIES,
  SUPPORT_CHANNELS,
  SUPPORT_DECISION_KINDS,
  SUPPORT_DECISION_OUTCOMES,
  SUPPORT_STAFF_PERMISSION,
  SUPPORT_STATUSES,
  type SupportStatus,
} from '../domain/support.js';
import { wakeEffectWorker } from '../lib/effects/worker.js';
import { oxyAccountOfHandle } from '../lib/agent-identity.js';
import { log } from '../lib/logger.js';
import { oxy } from '../lib/oxy.js';
import { actorOf, addressCeiling, fail, identify } from '../lib/support/http.js';
import { newSupportMessageId } from '../lib/support/mail.js';
import { findSupportTenant, type SupportTenant, supportTenants } from '../lib/support/tenants.js';
import {
  staffAuditEntry,
  staffDecision,
  staffMessage,
  staffTicketDetail,
  staffTicketSummary,
} from '../lib/support/views.js';
import { untrustedMultilineText } from '../lib/untrusted-text.js';

export interface SupportStaffDeps {
  /** What the person behind the request holds for this application. Oxy's, unless a test says otherwise. */
  permissions?: (
    req: Request,
    options: { fresh: boolean },
  ) => Promise<Pick<OxyAppPermissions, 'has'>>;
  /** The account behind a handle, for assigning by username. */
  resolveHandle?: (username: string) => Promise<{ id: string } | null>;
}

const clientRequestId = z
  .string()
  .regex(/^[A-Za-z0-9_-]{8,80}$/)
  .optional();
const messageBody = z.string().min(1).max(10_000);
const statuses = z.enum(SUPPORT_STATUSES);

const listQuery = z.object({
  status: z.string().optional(),
  category: z.enum(SUPPORT_CATEGORIES).optional(),
  channel: z.enum(SUPPORT_CHANNELS).optional(),
  assignee: z.string().max(80).optional(),
  awaiting: z.literal('staff').optional(),
  q: z.string().trim().max(200).optional(),
  limit: z.coerce.number().int().min(1).max(100).default(25),
  cursor: z.string().max(400).optional(),
});

const replyBody = z.object({ body: messageBody, clientRequestId });
const assignBody = z.object({
  assignee: z.union([
    z.literal('me'),
    z.null(),
    z.object({
      username: z
        .string()
        .trim()
        .regex(/^[A-Za-z0-9_.-]{1,64}$/),
    }),
  ]),
});
const statusBody = z.object({ status: statuses });
const decisionBody = z
  .object({
    kind: z.enum(SUPPORT_DECISION_KINDS),
    outcome: z.enum(SUPPORT_DECISION_OUTCOMES),
    note: z.string().min(1).max(2_000),
    amountMinor: z.number().int().positive().max(1_000_000_000).optional(),
    currency: z
      .string()
      .regex(/^[A-Z]{3}$/)
      .optional(),
  })
  .refine(
    (decision) =>
      decision.amountMinor === undefined
        ? decision.currency === undefined
        : decision.currency !== undefined &&
          decision.kind === 'refund' &&
          decision.outcome === 'approved',
    { message: 'An amount belongs to an approved refund, with its currency.' },
  );

const oxyPermissions: NonNullable<SupportStaffDeps['permissions']> = (req, options) =>
  oxy.appPermissionsFor(req, options);

function staffOf(req: Request): SupportStaffActor | null {
  const actor = actorOf(req);
  return actor ? { userId: actor.userId, name: actor.name ?? actor.username } : null;
}

export function createSupportStaffRouter(deps: SupportStaffDeps = {}): Router {
  const router = Router();
  const permissions = deps.permissions ?? oxyPermissions;
  const resolveHandle = deps.resolveHandle ?? oxyAccountOfHandle;
  const ceiling = addressCeiling(300);

  router.use(ceiling);
  router.use(express.json({ limit: '128kb' }));
  // A staff answer is personal: no cache, anywhere.
  router.use((_req, res, next) => {
    res.setHeader('Cache-Control', 'no-store');
    next();
  });

  /** 503 for an Oxy that could not answer; the person's own 404/401 otherwise. */
  async function heldBy(req: Request, res: Response, fresh: boolean): Promise<boolean | null> {
    try {
      return (await permissions(req, { fresh })).has(SUPPORT_STAFF_PERMISSION);
    } catch (error) {
      if (!(error instanceof OxyAppPermissionError))
        log.general.error({ err: error }, 'Support staff check failed');
      fail(
        res,
        503,
        'permission_check_unavailable',
        'Oxy could not confirm your access. Try again.',
      );
      return null;
    }
  }

  const requireStaff: RequestHandler = async (req, res, next) => {
    if (!req.user?.id) {
      fail(res, 401, 'authentication_required', 'Sign in to continue.');
      return;
    }
    const held = await heldBy(req, res, req.method !== 'GET' && req.method !== 'HEAD');
    if (held === null) return;
    if (!held) {
      fail(res, 404, 'not_found', 'Not found.');
      return;
    }
    next();
  };

  // The one route that answers a signed-out or non-staff person with a 200, so an admin page can
  // tell "sign in" from "no access" from "Oxy is unavailable" without sniffing error shapes.
  router.get('/me', identify, async (req, res, next) => {
    try {
      const actor = actorOf(req);
      if (!actor) {
        res.json({ userId: null, isStaff: false, permission: SUPPORT_STAFF_PERMISSION });
        return;
      }
      const held = await heldBy(req, res, false);
      if (held === null) return;
      res.json({
        userId: actor.userId,
        isStaff: held,
        permission: SUPPORT_STAFF_PERMISSION,
        ...(held
          ? {
              tenants: supportTenants().map(({ id, name, supportEmail }) => ({
                id,
                name,
                supportEmail,
              })),
            }
          : {}),
      });
    } catch (error) {
      next(error);
    }
  });

  function tenantOf(req: Request, res: Response): SupportTenant | null {
    const tenant = findSupportTenant(req.params.tenant);
    if (!tenant) fail(res, 404, 'not_found', 'Not found.');
    return tenant;
  }

  const route = '/:tenant/tickets';
  type Handler = (
    req: Request,
    res: Response,
    tenant: SupportTenant,
    staff: SupportStaffActor,
  ) => Promise<void>;
  /** identify + permission + tenant + body guard, then the handler; every failure is an answer. */
  const guarded = (handler: Handler): RequestHandler[] => [
    identify,
    requireStaff,
    async (req: Request, res: Response, next: NextFunction) => {
      try {
        const tenant = tenantOf(req, res);
        if (!tenant) return;
        const staff = staffOf(req);
        if (!staff) return fail(res, 401, 'authentication_required', 'Sign in to continue.');
        await handler(req, res, tenant, staff);
      } catch (error) {
        if (error instanceof SupportTicketMissingError)
          return fail(res, 404, 'not_found', 'Not found.');
        if (error instanceof InvalidCursorError)
          return fail(res, 400, 'invalid_cursor', error.message);
        next(error);
      }
    },
  ];

  const invalid = (res: Response) =>
    fail(res, 400, 'invalid_request', 'The request is not what the inbox expects.');

  router.get(
    route,
    ...guarded(async (req, res, tenant, staff) => {
      const query = listQuery.safeParse(req.query);
      if (!query.success) return invalid(res);
      const q = query.data;
      const wanted = q.status
        ? q.status.split(',').map((status) => statuses.safeParse(status.trim()))
        : [];
      if (wanted.some((status) => !status.success)) return invalid(res);
      const db = getDb();
      const assignee =
        q.assignee === 'me'
          ? { userId: staff.userId }
          : q.assignee === 'unassigned'
            ? ('unassigned' as const)
            : q.assignee
              ? { userId: q.assignee }
              : undefined;
      const page = await listSupportTickets(db, tenant.id, {
        statuses: wanted.flatMap((status) => (status.success ? [status.data] : [])),
        ...(q.category ? { category: q.category } : {}),
        ...(q.channel ? { channel: q.channel } : {}),
        ...(assignee ? { assignee } : {}),
        ...(q.awaiting ? { awaitingStaff: true } : {}),
        ...(q.q ? { query: q.q } : {}),
        limit: q.limit,
        cursor: q.cursor ?? null,
      });
      res.json({
        tickets: page.tickets.map((ticket) => staffTicketSummary(ticket, ticket.messageCount)),
        nextCursor: page.nextCursor,
        counts: await countSupportTickets(db, tenant.id),
      });
    }),
  );

  router.get(
    `${route}/:id`,
    ...guarded(async (req, res, tenant) => {
      const db = getDb();
      const ticket = await findSupportTicket(db, tenant.id, String(req.params.id));
      if (!ticket) return fail(res, 404, 'not_found', 'Not found.');
      const [messages, decisions, audit, count] = await Promise.all([
        listSupportMessages(db, tenant.id, ticket.id),
        listSupportDecisions(db, tenant.id, ticket.id),
        listSupportAuditLogs(db, tenant.id, ticket.id),
        ticketMessageCount(db, tenant.id, ticket.id),
      ]);
      res.json({
        ticket: staffTicketDetail(ticket, count),
        messages: messages.map(staffMessage),
        decisions: decisions.map(staffDecision),
        audit: audit.map(staffAuditEntry),
      });
    }),
  );

  router.post(
    `${route}/:id/reply`,
    ...guarded(async (req, res, tenant, staff) => {
      const body = replyBody.safeParse(req.body);
      if (!body.success) return invalid(res);
      const text = untrustedMultilineText(body.data.body, 10_000);
      if (text === '') return invalid(res);
      const db = getDb();
      const ticket = await findSupportTicket(db, tenant.id, String(req.params.id));
      if (!ticket) return fail(res, 404, 'not_found', 'Not found.');
      const result = await addStaffReply(db, {
        tenantId: tenant.id,
        ticketId: ticket.id,
        staff,
        body: text,
        clientRequestId: body.data.clientRequestId ?? null,
        emailMessageId: ticket.requesterEmail ? newSupportMessageId(tenant.supportEmail) : null,
      });
      if (!result.replayed) wakeEffectWorker();
      res.status(result.replayed ? 200 : 201).json({
        message: staffMessage(result.message),
        ticket: staffTicketSummary(
          result.ticket,
          await ticketMessageCount(db, tenant.id, ticket.id),
        ),
      });
    }),
  );

  router.post(
    `${route}/:id/notes`,
    ...guarded(async (req, res, tenant, staff) => {
      const body = replyBody.safeParse(req.body);
      if (!body.success) return invalid(res);
      const text = untrustedMultilineText(body.data.body, 10_000);
      if (text === '') return invalid(res);
      const message = await addInternalNote(getDb(), {
        tenantId: tenant.id,
        ticketId: String(req.params.id),
        staff,
        body: text,
        clientRequestId: body.data.clientRequestId ?? null,
      });
      res.status(201).json({ message: staffMessage(message) });
    }),
  );

  router.post(
    `${route}/:id/assign`,
    ...guarded(async (req, res, tenant, staff) => {
      const body = assignBody.safeParse(req.body);
      if (!body.success) return invalid(res);
      let assignee: { userId: string; name: string | null } | null = null;
      if (body.data.assignee === 'me') assignee = { userId: staff.userId, name: staff.name };
      else if (body.data.assignee !== null) {
        const { username } = body.data.assignee;
        const account = await resolveHandle(username);
        if (!account)
          return fail(res, 404, 'unknown_assignee', 'No Oxy account has that username.');
        assignee = { userId: account.id, name: `@${username}` };
      }
      const db = getDb();
      const ticket = await assignSupportTicket(db, {
        tenantId: tenant.id,
        ticketId: String(req.params.id),
        by: staff,
        assignee,
      });
      res.json({
        ticket: staffTicketSummary(ticket, await ticketMessageCount(db, tenant.id, ticket.id)),
      });
    }),
  );

  router.post(
    `${route}/:id/status`,
    ...guarded(async (req, res, tenant, staff) => {
      const body = statusBody.safeParse(req.body);
      if (!body.success) return invalid(res);
      const db = getDb();
      const ticket = await setSupportTicketStatus(db, {
        tenantId: tenant.id,
        ticketId: String(req.params.id),
        by: staff,
        status: body.data.status as SupportStatus,
      });
      res.json({
        ticket: staffTicketSummary(ticket, await ticketMessageCount(db, tenant.id, ticket.id)),
      });
    }),
  );

  router.post(
    `${route}/:id/decisions`,
    ...guarded(async (req, res, tenant, staff) => {
      const body = decisionBody.safeParse(req.body);
      if (!body.success) return invalid(res);
      const note = untrustedMultilineText(body.data.note, 2_000);
      if (note === '') return invalid(res);
      const decision = await recordSupportDecision(getDb(), {
        tenantId: tenant.id,
        ticketId: String(req.params.id),
        kind: body.data.kind,
        outcome: body.data.outcome,
        note,
        amountMinor: body.data.amountMinor ?? null,
        currency: body.data.currency ?? null,
        reviewer: staff,
      });
      res.status(201).json({ decision: staffDecision(decision) });
    }),
  );

  return router;
}
