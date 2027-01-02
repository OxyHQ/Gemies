/**
 * Customer support, answered by a gemie (`@oxyhq/support`, `packages/support/README.md`).
 *
 * | Route | Who |
 * | --- | --- |
 * | `GET /support/embed.js` | anyone: the widget's `<script>` |
 * | `POST /support/chat` | a signed-in person, or a visitor with no account |
 * | `POST /support/handoff` | the same: a request for a human teammate |
 *
 * ## Why this is not `/alia/chat`
 *
 * A signed-out visitor may talk to support, and ONLY here. `/alia/chat` and
 * `/v1/chat/completions` stay authenticated and metered per account (ADR 0004; pinned by
 * `routes/__tests__/inference-boundary.test.ts`, which also fails if anything but those two mounts
 * `handleChatCompletions`). This route reaches inference through `lib/support/runtime.ts`, a loop of
 * its own, so a visitor cannot reach the generic handler and the generic handler cannot be
 * weakened for the sake of a visitor. What stands in for a credit balance is in
 * `lib/support/rate-limit.ts` and the tenant's bounds (`lib/support/tenants.ts`): burst and daily
 * caps per address and per session, and hard caps on what is read and what is written.
 *
 * ## Who the actor is
 *
 * With an `Authorization` header the request goes through Oxy's auth middleware: a bad token is a
 * 401, never a quiet downgrade to anonymous. The actor is then `req.user.id` and nothing else;
 * there is no `userId` anywhere in a body or a tool input. Service tokens and app keys are not
 * people and are refused.
 */
import { createHash, randomUUID } from 'node:crypto';
import { existsSync, readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import cors from 'cors';
import express, {
  type NextFunction,
  type Request,
  type RequestHandler,
  type Response,
  Router,
} from 'express';
import { z } from 'zod';
import { getDb } from '../db/index.js';
import { createSupportTicket, insertSupportAuditLog } from '../db/support/supportRepository.js';
import { createSupportInboundEmailRouter } from './support-inbound-email.js';
import { createSupportStaffRouter, type SupportStaffDeps } from './support-staff.js';
import { createSupportTicketsRouter } from './support-tickets.js';
import { hashTicketToken, newTicketToken } from '../lib/support/ticket-access.js';
import { log } from '../lib/logger.js';
import {
  boundMessages,
  hostedSupportModel,
  runSupportTurn,
  SupportInputError,
  type SupportModelFactory,
} from '../lib/support/runtime.js';
import { oxyAccountPort, type SupportAccountPort } from '../lib/support/oxy-account.js';
import { admitSupportRequest } from '../lib/support/rate-limit.js';
import {
  budgetExhausted,
  hasVisitorSession,
  offTopicStrikes,
  recordOffTopic,
  spendTokens,
} from '../lib/support/policy.js';
import { supportMessage } from '../lib/support/messages.js';
import {
  createSupportSession,
  SESSION_TTL_SECONDS,
  type TurnstileFetch,
  verificationConfigured,
  verifyTurnstile,
} from '../lib/support/session.js';
import { checkTopic } from '../lib/support/topic-guard.js';
import {
  findSupportTenant,
  isKnownSupportOrigin,
  SUPPORT_GEMIE_NAME,
} from '../lib/support/tenants.js';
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
 * `/v1`'s CORS (`index.ts`), because the widget sends it with the approval reads and decisions.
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
    'X-Support-Session',
    'X-Support-Ticket-Token',
  ],
  maxAge: 7200,
  optionsSuccessStatus: 204,
});

/* -------------------------------------------------------------------------- */
/*  The widget script                                                          */
/* -------------------------------------------------------------------------- */

const EMBED_CANDIDATES = [
  // The bundle (`packages/api/dist/index.js`, and the Docker image's `/app/packages/api/dist`).
  fileURLToPath(new URL('../../support/dist/embed.global.js', import.meta.url)),
  // The source tree (`packages/api/src/routes/support.ts`), under tests and `bun run dev`.
  fileURLToPath(new URL('../../../support/dist/embed.global.js', import.meta.url)),
];

let embed: { body: Buffer; etag: string } | null = null;

/** The built `@oxyhq/support` script, read once it exists. `null` when this build does not ship it. */
export function readEmbedScript(candidates: readonly string[] = EMBED_CANDIDATES) {
  if (embed) return embed;
  const file = candidates.find((candidate) => existsSync(candidate));
  if (!file) return null;
  const body = readFileSync(file);
  embed = { body, etag: `"${createHash('sha256').update(body).digest('hex').slice(0, 32)}"` };
  return embed;
}

/** Test seam: forget the script read so far. */
export function resetEmbedScript(): void {
  embed = null;
}

function serveEmbed(candidates?: readonly string[]): RequestHandler {
  return (req, res) => {
    const script = readEmbedScript(candidates);
    if (!script) {
      log.general.error('support: packages/support/dist/embed.global.js is not in this build');
      res.status(404).json({ error: 'embed_unavailable' });
      return;
    }
    res.setHeader('Content-Type', 'application/javascript; charset=utf-8');
    res.setHeader('Cache-Control', 'public, max-age=300');
    // Any site may load the script; what it sends back is `/support/chat`'s own CORS.
    res.setHeader('Access-Control-Allow-Origin', '*');
    res.setHeader('Cross-Origin-Resource-Policy', 'cross-origin');
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('ETag', script.etag);
    if (req.headers['if-none-match'] === script.etag) {
      res.status(304).end();
      return;
    }
    res.status(200).send(script.body);
  };
}

/* -------------------------------------------------------------------------- */
/*  The support gemie's avatar                                                 */
/* -------------------------------------------------------------------------- */

const ASSET_DIRECTORIES = [
  // The bundle (`packages/api/dist/index.js`, and the Docker image's `/app/packages/api/dist`).
  fileURLToPath(new URL('../assets/support/', import.meta.url)),
  // The source tree (`packages/api/src/routes/support.ts`), under tests and `bun run dev`.
  fileURLToPath(new URL('../../assets/support/', import.meta.url)),
];

const avatars = new Map<string, Buffer>();

/** A tenant's avatar image, read once. `null` when this build does not ship it. */
export function readAvatar(file: string, directories: readonly string[] = ASSET_DIRECTORIES) {
  const cached = avatars.get(file);
  if (cached) return cached;
  const directory = directories.find((candidate) => existsSync(`${candidate}${file}`));
  if (!directory) return null;
  const body = readFileSync(`${directory}${file}`);
  avatars.set(file, body);
  return body;
}

/** Test seam. */
export function resetAvatars(): void {
  avatars.clear();
}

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

const chatBodySchema = z.object({
  tenantId: tenantIdSchema,
  locale: localeSchema,
  aiNoticeVersion: noticeSchema,
  messages: z.array(wireMessageSchema).min(1).max(200),
  clientContext: z.string().max(500).optional(),
  sessionId: idSchema,
  conversationId: idSchema.optional(),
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
  model: SupportModelFactory;
  store: SupportStore;
  /** The account port for the person behind a request. Oxy's, unless a test says otherwise. */
  account?: (req: Request, userId: string) => SupportAccountPort;
  /** The script candidates, for a test. */
  embedCandidates?: readonly string[];
  fetcher?: Parameters<typeof runSupportTurn>[0]['fetcher'];
  /** Staff inbox seams, for a test. */
  staff?: SupportStaffDeps;
  /** Cloudflare's `siteverify`, for a test. */
  turnstileFetch?: TurnstileFetch;
  /** Where the tenants' avatar images are, for a test. */
  assetCandidates?: readonly string[];
  /** Oxy's service-identity check for `/support/inbound-email`, for a test. */
  authenticateInbound?: RequestHandler;
}

export function databaseSupportStore(): SupportStore {
  return {
    createTicket: (ticket, transcript, audit) =>
      createSupportTicket(getDb(), ticket, transcript, audit),
    audit: (entry) => insertSupportAuditLog(getDb(), entry),
  };
}

const defaultDeps = (): SupportRouterDeps => ({
  model: hostedSupportModel,
  store: databaseSupportStore(),
});

function sse(res: Response) {
  res.status(200);
  res.setHeader('Content-Type', 'text/event-stream; charset=utf-8');
  res.setHeader('Cache-Control', 'no-cache, no-transform');
  res.setHeader('Connection', 'keep-alive');
  res.setHeader('X-Accel-Buffering', 'no');
  res.flushHeaders();
  return {
    event(name: string, data: unknown) {
      res.write(`event: ${name}\ndata: ${JSON.stringify(data)}\n\n`);
    },
    data(data: unknown) {
      res.write(`data: ${typeof data === 'string' ? data : JSON.stringify(data)}\n\n`);
    },
  };
}

export function createSupportRouter(deps: SupportRouterDeps = defaultDeps()): Router {
  const router = Router();
  const { store } = deps;
  // One budget per router, not per process: each has its own counters.
  const chatCeiling = addressCeiling(120);
  const handoffCeiling = addressCeiling(30);
  const sessionCeiling = addressCeiling(20);

  router.get('/embed.js', serveEmbed(deps.embedCandidates));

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

  // Who the assistant is: the one source of the widget's name, avatar and accent, so a rename in
  // `SUPPORT_GEMIE_NAME` reaches every open page. Public and cacheable: it says nothing private.
  router.get('/identity', (req: Request, res: Response) => {
    const tenantId = typeof req.query.tenantId === 'string' ? req.query.tenantId : '';
    const tenant = resolveTenant(req, res, tenantId);
    if (!tenant) return;
    res.setHeader('Cache-Control', 'public, max-age=300');
    res.json({
      tenantId: tenant.id,
      gemie: {
        name: SUPPORT_GEMIE_NAME,
        avatarUrl: `${req.protocol}://${req.get('host')}/support/avatar/${tenant.id}.png`,
        accentColor: tenant.gemie.accentColor,
      },
      verification:
        verificationConfigured(tenant) && tenant.turnstileSiteKey
          ? { provider: 'turnstile', siteKey: tenant.turnstileSiteKey }
          : null,
    });
  });

  // The avatar image: committed with the API (`packages/api/assets/support/`), shown by any page
  // that embeds the widget.
  router.get('/avatar/:tenantId.png', (req: Request, res: Response) => {
    const tenant = findSupportTenant(req.params.tenantId);
    const image = tenant ? readAvatar(tenant.gemie.avatarFile, deps.assetCandidates) : null;
    if (!image) {
      res.status(404).json({ error: 'avatar_unavailable' });
      return;
    }
    res.setHeader('Content-Type', 'image/png');
    res.setHeader('Cache-Control', 'public, max-age=86400');
    res.setHeader('Cross-Origin-Resource-Policy', 'cross-origin');
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.status(200).send(image);
  });

  // A logged-out visitor proves they are a browser a person is using (Cloudflare Turnstile) and
  // gets a short-lived session for this tenant, origin and widget session (`lib/support/session.ts`).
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
    '/chat',
    chatCeiling,
    identify,
    async (req: Request, res: Response, next: NextFunction) => {
      try {
        const parsed = chatBodySchema.safeParse(req.body);
        if (!parsed.success) {
          return fail(res, 400, 'invalid_request', 'The request is not what support expects.');
        }
        const body = parsed.data;
        const tenant = resolveTenant(req, res, body.tenantId);
        if (!tenant) return;

        const actor = actorOf(req);
        const limits = actor ? tenant.signedIn : tenant.anonymous;

        let messages: ReturnType<typeof boundMessages>;
        try {
          messages = boundMessages(body.messages, limits);
        } catch (error) {
          if (error instanceof SupportInputError) {
            return fail(
              res,
              error.code === 'bad_order' || error.code === 'no_messages' ? 400 : 413,
              error.code,
              error.message,
            );
          }
          throw error;
        }

        // A visitor must have passed the challenge (`POST /support/session`); a person is known.
        if (!actor && !(await hasVisitorSession(req, tenant, body.sessionId))) {
          return fail(
            res,
            401,
            'session_required',
            'Verify that you are human to start a conversation.',
          );
        }

        const admission = await admitSupportRequest(
          'chat',
          subjectsOf(req, actor, body.sessionId),
          {
            perMinute: limits.perMinute,
            perDay: limits.perDay,
          },
        );
        if (!admission.allowed) return retryAfter(res, admission.retryAfterSeconds);

        const conversationId = body.conversationId ?? `support_${randomUUID().replaceAll('-', '')}`;
        const controller = new AbortController();
        res.on('close', () => controller.abort());

        // The notice version shown is recorded before the model is asked anything: a turn that
        // fails or is abandoned still happened, and what the person was told is on the record.
        await store
          .audit({
            tenantId: tenant.id,
            conversationId,
            userId: actor?.userId ?? null,
            action: 'chat_turn',
            aiNoticeVersion: body.aiNoticeVersion,
            metadata: {
              signedIn: actor !== null,
              locale: body.locale,
              messages: messages.length,
              sessionId: body.sessionId,
            },
          })
          .catch((err: unknown) =>
            log.general.error({ err }, 'Support could not audit a chat turn'),
          );

        const stream = sse(res);
        stream.event('alia.conversation', { conversationId });
        const id = `chatcmpl-${randomUUID()}`;
        const created = Math.floor(Date.now() / 1000);
        const chunk = (delta: Record<string, unknown>, finish: string | null) => ({
          id,
          object: 'chat.completion.chunk',
          created,
          model: 'support',
          choices: [{ index: 0, delta, finish_reason: finish }],
        });

        /** A reply the service itself gives, with no model behind it. */
        const say = (text: string) => {
          stream.data(chunk({ content: text }, null));
          stream.data(chunk({}, 'stop'));
          stream.data('[DONE]');
          res.end();
        };
        const words = { name: SUPPORT_GEMIE_NAME, email: tenant.supportEmail };
        const subjects = subjectsOf(req, actor, body.sessionId);

        try {
          // Limits first, each answered without spending a token.
          const userTurns = body.messages.filter((message) => message.role === 'user').length;
          if (userTurns > limits.maxTurns)
            return say(supportMessage('turnLimit', body.locale, words));
          if (await budgetExhausted(tenant)) {
            log.general.warn({ tenant: tenant.id }, 'support.budget.refused: the day is spent');
            stream.event('alia.error', {
              error: {
                code: 'support_budget_exhausted',
                message: supportMessage('busy', body.locale, words),
              },
            });
            stream.data(chunk({ content: supportMessage('busy', body.locale, words) }, null));
            stream.data(chunk({}, 'stop'));
            stream.data('[DONE]');
            res.end();
            return;
          }
          if ((await offTopicStrikes(subjects)) >= tenant.offTopic.blockAt) {
            return say(supportMessage('offTopic', body.locale, words));
          }

          // The scope lock: a tiny separate check before the assistant is asked anything.
          const guard = await checkTopic({
            model: await deps.model(limits.powerLevel, actor?.userId),
            tenantName: tenant.name,
            assistantName: SUPPORT_GEMIE_NAME,
            messages,
            signal: controller.signal,
          });
          await spendTokens(tenant, guard.tokens);
          if (guard.verdict === 'off_topic') {
            const { strikes, flagged } = await recordOffTopic(tenant, subjects, {
              conversationId,
            });
            await store
              .audit({
                tenantId: tenant.id,
                conversationId,
                userId: actor?.userId ?? null,
                action: flagged ? 'abuse_flag' : 'off_topic_refused',
                aiNoticeVersion: body.aiNoticeVersion,
                metadata: { strikes, sessionId: body.sessionId },
              })
              .catch((err: unknown) =>
                log.general.error({ err }, 'Support could not audit a refusal'),
              );
            return say(supportMessage('offTopic', body.locale, words));
          }

          const result = await runSupportTurn(
            {
              tenant,
              actor,
              account:
                actor && tenant.accountTools
                  ? (deps.account ?? oxyAccountPort)(req, actor.userId)
                  : null,
              locale: body.locale,
              aiNoticeVersion: body.aiNoticeVersion,
              clientContext: body.clientContext
                ? untrustedPlainText(body.clientContext, 200) || null
                : null,
              sessionId: body.sessionId,
              conversationId,
              messages,
              store,
              admitHandoff: async () =>
                (
                  await admitSupportRequest('handoff', subjectsOf(req, actor, body.sessionId), {
                    perMinute: 5,
                    perDay: limits.handoffsPerDay,
                  })
                ).allowed,
              ...(deps.fetcher ? { fetcher: deps.fetcher } : {}),
              signal: controller.signal,
            },
            deps.model,
            { text: (delta) => stream.data(chunk({ content: delta }, null)) },
          );
          await spendTokens(tenant, result.totalTokens);
          if (result.approval) {
            stream.event('alia.approval', {
              approvalId: result.approval.id,
              conversationId,
              ...result.approval,
            });
          }
          for (const handoff of result.handoffs) {
            stream.event('alia.handoff', { ...handoff, conversationId });
          }
          for (const name of new Set(result.toolsCalled)) {
            await store
              .audit({
                tenantId: tenant.id,
                conversationId,
                userId: actor?.userId ?? null,
                action: 'tool_call',
                toolName: name,
                aiNoticeVersion: body.aiNoticeVersion,
              })
              .catch((err: unknown) =>
                log.general.error({ err }, 'Support could not audit a tool'),
              );
          }
          stream.data(chunk({}, 'stop'));
          stream.data('[DONE]');
        } catch (error) {
          if (!controller.signal.aborted) {
            log.general.error(
              { err: error, tenant: tenant.id, conversationId },
              'Support turn failed',
            );
            stream.event('alia.error', {
              error: {
                code: 'support_unavailable',
                message: 'The assistant could not finish its answer.',
              },
            });
          }
        }
        res.end();
      } catch (error) {
        if (res.headersSent) {
          res.end();
          return;
        }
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

        // A visitor's way back into the ticket: shown once, kept by the widget for the tab, stored hashed.
        const ticketToken = actor ? null : newTicketToken();
        const transcript = body.transcript
          .filter((message) => message.content.length <= limits.maxMessageChars)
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
