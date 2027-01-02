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
import { ipKeyGenerator, rateLimit } from 'express-rate-limit';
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
import { log } from '../lib/logger.js';
import {
  boundMessages,
  hostedSupportModel,
  runSupportTurn,
  SupportInputError,
  type SupportModelFactory,
} from '../lib/support/runtime.js';
import { oxyAccountPort, type SupportAccountPort } from '../lib/support/oxy-account.js';
import { admitSupportRequest, type SupportRateSubject } from '../lib/support/rate-limit.js';
import {
  findSupportTenant,
  isKnownSupportOrigin,
  type SupportTenant,
  tenantAllowsOrigin,
} from '../lib/support/tenants.js';
import type { SupportActor, SupportStore } from '../lib/support/tools.js';
import { untrustedPlainText } from '../lib/untrusted-text.js';
import { authenticateToken } from '../middleware/auth.js';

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
  allowedHeaders: ['Content-Type', 'Authorization', 'Accept', 'X-Support-Tenant'],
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

function fail(res: Response, status: number, error: string, message: string, extra = {}) {
  res.status(status).json({ error, message, ...extra });
}

function retryAfter(res: Response, seconds: number) {
  res.setHeader('Retry-After', String(seconds));
  fail(res, 429, 'rate_limited', 'Too many requests. Try again later.', {
    retryAfterSeconds: seconds,
  });
}

/** The tenant a request names, whose origins admit the browser that sent it. */
function resolveTenant(req: Request, res: Response, bodyTenant: string): SupportTenant | null {
  const header = req.get('x-support-tenant');
  const tenant = findSupportTenant(header ?? bodyTenant);
  if (!tenant || (header !== undefined && header !== bodyTenant)) {
    fail(res, 400, 'unknown_tenant', 'This support widget is not set up for that product.');
    return null;
  }
  const origin = req.get('origin');
  if (origin !== undefined && !tenantAllowsOrigin(tenant, origin)) {
    fail(res, 403, 'origin_not_allowed', 'This site may not embed that product’s support.');
    return null;
  }
  return tenant;
}

/**
 * The person behind the request, or `null` for a visitor. A credential that is present must be
 * valid (`authenticateToken` answers 401 itself); one that is not a person's is refused.
 */
const identify: RequestHandler = (req, res, next) => {
  const presented = req.headers.authorization;
  if (presented === undefined) return next();
  if (!/^Bearer\s+\S+$/i.test(presented) || /^Bearer\s+oxy_sk_/i.test(presented)) {
    fail(res, 401, 'invalid_credential', 'Sign in again to continue.');
    return;
  }
  authenticateToken(req, res, (error?: unknown) => {
    if (error) return next(error);
    if (!req.user?.id || req.serviceApp || req.channelContext) {
      fail(res, 401, 'invalid_credential', 'Sign in again to continue.');
      return;
    }
    next();
  });
};

function nameOf(user: NonNullable<Request['user']>): string | null {
  const name = user.name;
  if (typeof name === 'string') return name;
  if (name && typeof name === 'object') {
    const { displayName, full } = name as { displayName?: unknown; full?: unknown };
    if (typeof displayName === 'string') return displayName;
    if (typeof full === 'string') return full;
  }
  return null;
}

/** The actor is the verified account and nothing a body or a model says. */
function actorOf(req: Request): SupportActor | null {
  const user = req.user;
  if (!user?.id) return null;
  return {
    userId: user.id,
    name: nameOf(user),
    username: typeof user.username === 'string' ? user.username : null,
    email: typeof user.email === 'string' ? user.email : null,
  };
}

function subjectsOf(
  req: Request,
  actor: SupportActor | null,
  sessionId: string,
): SupportRateSubject[] {
  if (actor) return [{ kind: 'user', id: actor.userId }];
  return [
    { kind: 'ip', id: req.ip ?? 'unknown' },
    { kind: 'session', id: sessionId },
  ];
}

/**
 * A coarse ceiling per address, before anything else is done for the request: it covers the
 * credential check (`identify`) and the body work, which the finer pacing below (per session, per
 * account, daily; `lib/support/rate-limit.ts`, shared across tasks) only reaches after. It is
 * per process and generous on purpose: a shared office address is many people, and what it must
 * stop is a flood, not a busy NAT.
 */
function addressCeiling(limit: number) {
  return rateLimit({
    windowMs: 60_000,
    limit,
    standardHeaders: 'draft-7',
    legacyHeaders: false,
    keyGenerator: (req) => ipKeyGenerator(req.ip ?? ''),
    handler: (_req, res) => retryAfter(res, 60),
  });
}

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

  router.get('/embed.js', serveEmbed(deps.embedCandidates));

  router.use(supportCors);
  router.use(express.json({ limit: '256kb' }));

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

        try {
          const result = await runSupportTurn(
            {
              tenant,
              actor,
              account: actor ? (deps.account ?? oxyAccountPort)(req, actor.userId) : null,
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
          if (result.approval) {
            stream.event('alia.approval', {
              approvalId: result.approval.id,
              conversationId,
              ...result.approval,
            });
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

        const transcript = body.transcript
          .filter((message) => message.content.length <= limits.maxMessageChars)
          .map((message) => ({
            senderType: message.role === 'user' ? ('customer' as const) : ('ai' as const),
            senderId: message.role === 'user' ? (actor?.userId ?? null) : null,
            senderName: message.role === 'user' ? (actor?.name ?? null) : 'AI assistant',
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
