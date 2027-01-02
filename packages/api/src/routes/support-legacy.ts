/**
 * TEMPORARY: the lane the old support widget uses, kept until oxy.so runs the Gemies SDK's dialog.
 *
 * | Route | Who |
 * | --- | --- |
 * | `GET /support/embed.js` | anyone: the widget's `<script>` (`packages/support`) |
 * | `POST /support/chat` | a signed-in person, or a visitor with no account and no session |
 *
 * The website switches after this API is deployed, and support must not go dark in between. So both
 * answer exactly as they did before Oxana became an ordinary gemie (ADR 0054): the same widget, the
 * same engine (`lib/support-legacy/`) and the same bounds. A visitor here passes no Turnstile check;
 * what stands in for it is what always did, the burst and daily caps per address and per session
 * (`lib/support/rate-limit.ts`) and the bounds in `lib/support-legacy/tenants.ts`. Nothing new may use
 * this lane. The commit that added it is reverted as a whole to remove it
 * (`docs/customer-support.md`, "The old widget lane").
 */
import { createHash, randomUUID } from 'node:crypto';
import { existsSync, readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import {
  type NextFunction,
  type Request,
  type RequestHandler,
  type Response,
  Router,
} from 'express';
import { z } from 'zod';
import { log } from '../lib/logger.js';
import {
  boundMessages,
  hostedSupportModel,
  runSupportTurn,
  SupportInputError,
  type SupportModelFactory,
} from '../lib/support-legacy/runtime.js';
import { findLegacySupportTenant } from '../lib/support-legacy/tenants.js';
import {
  actorOf,
  addressCeiling,
  fail,
  identify,
  resolveTenant,
  retryAfter,
  subjectsOf,
} from '../lib/support/http.js';
import { oxyAccountPort, type SupportAccountPort } from '../lib/support/oxy-account.js';
import { admitSupportRequest } from '../lib/support/rate-limit.js';
import type { SupportStore } from '../lib/support/tools.js';
import { untrustedPlainText } from '../lib/untrusted-text.js';

const EMBED_CANDIDATES = [
  // The bundle (`packages/api/dist/index.js`, and the Docker image's `/app/packages/api/dist`).
  fileURLToPath(new URL('../../support/dist/embed.global.js', import.meta.url)),
  // The source tree (`packages/api/src/routes/support-legacy.ts`), under tests and `bun run dev`.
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

/** `GET /support/embed.js`, mounted before the tenants' CORS: any site may load the script. */
export function serveEmbed(candidates?: readonly string[]): RequestHandler {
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

/** Seams for a test. */
export interface SupportLegacyDeps {
  model?: SupportModelFactory;
  /** The account port for the person behind a request. Oxy's, unless a test says otherwise. */
  account?: (req: Request, userId: string) => SupportAccountPort;
  /** The script candidates. */
  embedCandidates?: readonly string[];
  fetcher?: Parameters<typeof runSupportTurn>[0]['fetcher'];
}

/** The longest message the old widget could send, so a hand-off from it keeps every one of them. */
export function legacyMessageChars(tenantId: string, signedIn: boolean): number {
  const tenant = findLegacySupportTenant(tenantId);
  return (signedIn ? tenant?.signedIn : tenant?.anonymous)?.maxMessageChars ?? 0;
}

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

/** `POST /support/chat`, mounted after the tenants' CORS and the JSON parser. */
export function createSupportLegacyChatRouter(
  store: SupportStore,
  deps: SupportLegacyDeps = {},
): Router {
  const router = Router();
  const chatCeiling = addressCeiling(120);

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
        const current = resolveTenant(req, res, body.tenantId);
        if (!current) return;
        const tenant = findLegacySupportTenant(current.id);
        if (!tenant) {
          return fail(res, 400, 'unknown_tenant', 'Support is not set up for that product.');
        }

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
            deps.model ?? hostedSupportModel,
            { text: (delta) => stream.data(chunk({ content: delta }, null)) },
          );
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

  return router;
}
