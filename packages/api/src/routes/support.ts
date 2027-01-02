/**
 * Customer support beside the chat (`docs/customer-support.md`).
 *
 * | Route | Who |
 * | --- | --- |
 * | `POST /support/session` | a visitor with no account, once: a Turnstile check for a short session |
 * | `POST /support/handoff` | a visitor or a signed-in person: a request for a human teammate |
 * | `/support/tickets`, `/support/staff`, `/support/inbound-email` | the ticket's two sides, and its mail |
 *
 * The old widget's `GET /support/embed.js` and `POST /support/chat` are temporary and live in
 * `support-legacy.ts`.
 *
 * The conversation itself is not here. A support gemie is a gemie: people and visitors talk to her on
 * the ordinary `/v1` routes, and what is different about her turns is `lib/support/guarded-entry.ts`
 * (ADR 0054).
 *
 * ## Who the actor is
 *
 * With an `Authorization` header the request goes through Oxy's auth middleware: a bad token is a
 * 401, never a quiet downgrade to anonymous. The actor is then `req.user.id` and nothing else;
 * there is no `userId` anywhere in a body or a tool input. Service tokens and app keys are not
 * people and are refused. A visitor's support session is not a credential here either
 * (`middleware/support-principal.ts` refuses it): a handoff needs none.
 */
import cors from 'cors';
import express, {
  type NextFunction,
  type Request,
  type RequestHandler,
  type Response,
  Router,
} from 'express';
import { z } from 'zod';
import { createSupportInboundEmailRouter } from './support-inbound-email.js';
import {
  createSupportLegacyChatRouter,
  legacyMessageChars,
  serveEmbed,
  type SupportLegacyDeps,
} from './support-legacy.js';
import { createSupportStaffRouter, type SupportStaffDeps } from './support-staff.js';
import { createSupportTicketsRouter } from './support-tickets.js';
import { hashTicketToken, newTicketToken } from '../lib/support/ticket-access.js';
import { admitSupportRequest } from '../lib/support/rate-limit.js';
import {
  createSupportSession,
  SESSION_TTL_SECONDS,
  type TurnstileFetch,
  verificationConfigured,
  verifyTurnstile,
} from '../lib/support/session.js';
import { databaseSupportStore } from '../lib/support/store.js';
import { isKnownSupportOrigin, SUPPORT_GEMIE_NAME } from '../lib/support/tenants.js';
import type { SupportStore } from '../lib/support/tools.js';
import { untrustedPlainText } from '../lib/untrusted-text.js';
import {
  actorOf,
  addressCeiling,
  fail,
  identify,
  resolveTenant,
  retryAfter,
  subjectsOf,
} from '../lib/support/http.js';

/* -------------------------------------------------------------------------- */
/*  CORS                                                                       */
/* -------------------------------------------------------------------------- */

/**
 * The browsers that may call `/support/*`: the tenants' own sites (and localhost outside
 * production). A preflight names no tenant, so this admits the union; the request itself is then
 * checked against ITS tenant's origins (`resolveTenant`). `X-Support-Tenant` is also listed on
 * `/v1`'s CORS (`index.ts`), because a visitor's chat sends it there.
 */
export const supportCors: RequestHandler = cors({
  origin: (origin, callback) =>
    callback(null, origin === undefined || isKnownSupportOrigin(origin)),
  methods: ['GET', 'POST', 'OPTIONS'],
  allowedHeaders: [
    'Content-Type',
    'Authorization',
    'Accept',
    'X-Support-Tenant',
    'X-Support-Ticket-Token',
  ],
  maxAge: 7200,
  optionsSuccessStatus: 204,
});

/* -------------------------------------------------------------------------- */
/*  Requests                                                                   */
/* -------------------------------------------------------------------------- */

const tenantIdSchema = z.string().regex(/^[A-Za-z0-9_-]{1,40}$/);
const localeSchema = z
  .string()
  .regex(/^[A-Za-z]{2,3}(?:[-_][A-Za-z0-9]{2,8}){0,3}$/)
  .max(35)
  .default('en');
const noticeSchema = z.string().regex(/^[A-Za-z0-9._-]{1,40}$/);
const idSchema = z.string().regex(/^[A-Za-z0-9_-]{8,80}$/);

const wireMessageSchema = z.object({
  role: z.enum(['user', 'assistant']),
  content: z.string(),
});

const sessionBodySchema = z.object({
  tenantId: tenantIdSchema,
  locale: localeSchema,
  sessionId: idSchema,
  turnstileToken: z.string().min(1).max(4_096),
});

const handoffBodySchema = z.object({
  tenantId: tenantIdSchema,
  locale: localeSchema,
  aiNoticeVersion: noticeSchema,
  clientContext: z.string().max(500).optional(),
  sessionId: idSchema,
  conversationId: idSchema.optional(),
  email: z.string().trim().toLowerCase().email().max(254).optional(),
  reason: z.string().trim().max(1_000).optional(),
  transcript: z.array(wireMessageSchema).max(30).default([]),
});

/* -------------------------------------------------------------------------- */
/*  The router                                                                 */
/* -------------------------------------------------------------------------- */

export interface SupportRouterDeps {
  store: SupportStore;
  /** Staff inbox seams, for a test. */
  staff?: SupportStaffDeps;
  /** Cloudflare's `siteverify`, for a test. */
  turnstileFetch?: TurnstileFetch;
  /** Oxy's service-identity check for `/support/inbound-email`, for a test. */
  authenticateInbound?: RequestHandler;
  /** The old widget's lane, for a test. Temporary (`support-legacy.ts`). */
  legacy?: SupportLegacyDeps;
}

const defaultDeps = (): SupportRouterDeps => ({
  store: databaseSupportStore(),
});

export function createSupportRouter(deps: SupportRouterDeps = defaultDeps()): Router {
  const router = Router();
  const { store } = deps;
  // One budget per router, not per process: each has its own counters.
  const handoffCeiling = addressCeiling(30);
  const sessionCeiling = addressCeiling(20);

  router.get('/embed.js', serveEmbed(deps.legacy?.embedCandidates));

  // Server to server, from Oxy's mail server: not a browser route, so no CORS, and its own body limit.
  router.use(
    '/inbound-email',
    createSupportInboundEmailRouter(
      deps.authenticateInbound ? { authenticate: deps.authenticateInbound } : {},
    ),
  );

  router.use(supportCors);
  // The staff inbox and a customer's way back into a request (`support-staff.ts`, `support-tickets.ts`).
  router.use('/staff', createSupportStaffRouter(deps.staff));
  router.use('/tickets', createSupportTicketsRouter());
  router.use(express.json({ limit: '256kb' }));
  router.use(createSupportLegacyChatRouter(store, deps.legacy));

  // A logged-out visitor proves they are a browser a person is using (Cloudflare Turnstile) and
  // gets a short-lived session for this tenant, origin and page session (`lib/support/session.ts`).
  router.post(
    '/session',
    sessionCeiling,
    async (req: Request, res: Response, next: NextFunction) => {
      try {
        const parsed = sessionBodySchema.safeParse(req.body);
        if (!parsed.success) {
          return fail(res, 400, 'invalid_request', 'The request is not what support expects.');
        }
        const body = parsed.data;
        const tenant = resolveTenant(req, res, body.tenantId);
        if (!tenant) return;
        const origin = req.get('origin');
        if (origin === undefined) {
          return fail(res, 403, 'origin_not_allowed', 'Sessions are started from a browser page.');
        }
        if (!verificationConfigured(tenant)) {
          return fail(
            res,
            503,
            'verification_unavailable',
            'Verification is not available right now. Use the contact form or email.',
          );
        }
        const admission = await admitSupportRequest(
          'session',
          [
            { kind: 'ip', id: req.ip ?? 'unknown' },
            { kind: 'session', id: body.sessionId },
          ],
          { perMinute: 5, perDay: 30 },
        );
        if (!admission.allowed) return retryAfter(res, admission.retryAfterSeconds);
        const outcome = await verifyTurnstile(body.turnstileToken, req.ip, deps.turnstileFetch);
        if (outcome === 'unavailable') {
          return fail(
            res,
            503,
            'verification_unavailable',
            'Verification is not available right now. Use the contact form or email.',
          );
        }
        if (outcome === 'failed') {
          return fail(res, 400, 'verification_failed', 'The verification did not pass. Try again.');
        }
        const token = await createSupportSession({
          tenantId: tenant.id,
          origin,
          sessionId: body.sessionId,
        });
        res.status(200).json({ token, expiresInSeconds: SESSION_TTL_SECONDS });
      } catch (error) {
        next(error);
      }
    },
  );

  router.post(
    '/handoff',
    handoffCeiling,
    identify,
    async (req: Request, res: Response, next: NextFunction) => {
      try {
        const parsed = handoffBodySchema.safeParse(req.body);
        if (!parsed.success) {
          return fail(res, 400, 'invalid_request', 'The request is not what support expects.');
        }
        const body = parsed.data;
        const tenant = resolveTenant(req, res, body.tenantId);
        if (!tenant) return;

        const actor = actorOf(req);
        const email = actor ? actor.email : (body.email ?? null);
        if (!actor && !email) {
          return fail(
            res,
            400,
            'email_required',
            'Leave an email address so the team can write back.',
          );
        }

        const limits = actor ? tenant.signedIn : tenant.anonymous;
        const admission = await admitSupportRequest(
          'handoff',
          subjectsOf(req, actor, body.sessionId),
          { perMinute: 3, perDay: limits.handoffsPerDay },
        );
        if (!admission.allowed) return retryAfter(res, admission.retryAfterSeconds);

        // A visitor's way back into the ticket: shown once, kept by the page for the tab, stored hashed.
        const ticketToken = actor ? null : newTicketToken();
        const longest = Math.max(
          limits.maxMessageChars,
          legacyMessageChars(tenant.id, actor !== null),
        );
        const transcript = body.transcript
          .filter((message) => message.content.length <= longest)
          .map((message) => ({
            senderType: message.role === 'user' ? ('customer' as const) : ('ai' as const),
            senderId: message.role === 'user' ? (actor?.userId ?? null) : null,
            senderName:
              message.role === 'user' ? (actor?.name ?? null) : `${SUPPORT_GEMIE_NAME} (AI)`,
            body: message.content,
          }));
        const firstUser = body.transcript.find((message) => message.role === 'user')?.content;
        const reason = body.reason ? untrustedPlainText(body.reason, 1_000) : null;
        const subjectText = untrustedPlainText(reason ?? firstUser ?? '', 90);

        const ticket = await store.createTicket(
          {
            tenantId: tenant.id,
            conversationId: body.conversationId ?? null,
            sessionId: body.sessionId,
            userId: actor?.userId ?? null,
            requesterEmail: email,
            requesterName: actor?.name ?? null,
            category: 'general',
            subject: subjectText === '' ? 'Help requested' : `Help requested: ${subjectText}`,
            reason,
            aiNoticeVersion: body.aiNoticeVersion,
            locale: body.locale,
            clientContext: body.clientContext ? untrustedPlainText(body.clientContext, 200) : null,
            customerTokenHash: ticketToken ? hashTicketToken(ticketToken) : null,
          },
          transcript,
          {
            conversationId: body.conversationId ?? null,
            userId: actor?.userId ?? null,
            action: 'handoff_created',
            aiNoticeVersion: body.aiNoticeVersion,
            metadata: { channel: 'widget', via: 'handoff_endpoint', messages: transcript.length },
          },
        );
        res.status(200).json({
          ok: true,
          ticketId: ticket.id,
          status: 'open',
          ticketToken,
          ...(body.conversationId ? { conversationId: body.conversationId } : {}),
        });
      } catch (error) {
        next(error);
      }
    },
  );

  return router;
}

export default createSupportRouter();
