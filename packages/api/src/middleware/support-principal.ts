/**
 * The anonymous support principal (ADR 0054): a logged-out visitor talking to a support gemie through
 * the ordinary chat engine, and nothing else.
 *
 * `POST /support/session` mints the token after a Turnstile check (`lib/support/session.ts`). The
 * visitor's SDK sends it as `Authorization: Bearer <token>` with `X-Support-Tenant` on the same `/v1`
 * routes a signed-in chat uses. This gate is the ONE place that reads it:
 *
 *  - **It decides by route, before anything else.** A request carrying a visitor's token to a route
 *    outside {@link VISITOR_ROUTES} is refused here, whatever that route would have done. A route added
 *    tomorrow is refused without anybody remembering to say so.
 *  - **It never looks like a person.** What it leaves on the request is `req.supportPrincipal`. There is
 *    no `req.user`, no account id and no session, so code that asks "who is this person?" gets nobody.
 *  - **The token goes no further.** It is removed from the request, so no Oxy verifier, log or proxy
 *    after this line ever sees it, and it cannot be exchanged for anything.
 *
 * It is mounted in `index.ts` before the API-wide rate limit (which would hand the bearer to Oxy). With
 * the token gone that limit counts the visitor per address, like any anonymous caller.
 */
import { ipKeyGenerator, rateLimit } from 'express-rate-limit';
import type { NextFunction, Request, RequestHandler, Response } from 'express';
import { readSupportSession, SUPPORT_TOKEN_PREFIX } from '../lib/support/session.js';
import { findSupportTenant, tenantAllowsOrigin } from '../lib/support/tenants.js';

/** A verified visitor of one tenant. Not a user: nothing may treat `id` as an Oxy account. */
export interface SupportPrincipal {
  /** `support-visitor:<random>`, the owner of this visitor's conversations. */
  readonly id: string;
  readonly tenantId: string;
  /** The only gemie it may reach. */
  readonly agentId: string;
  /** The page's session id the challenge was passed for; a rate-limit subject. */
  readonly sessionId: string;
}

declare global {
  // biome-ignore lint/style/noNamespace: Express/global type augmentation requires `declare global { namespace Express }`.
  namespace Express {
    interface Request {
      /** Set only by `supportPrincipalGate`, and never together with `user`. */
      supportPrincipal?: SupportPrincipal;
    }
  }
}

interface VisitorRoute {
  readonly method: 'GET' | 'POST';
  readonly path: RegExp;
  /** Why a visitor needs it. */
  readonly why: string;
}

/** Gemies, conversations and turns are all named by UUIDs; a word (`/collections`) is another route. */
const ID = '[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}';

/**
 * Everything a visitor may call. What the SDK's chat with one gemie asks for, and nothing beside it:
 * no sharing, votes, reactions, renames, deletions, approvals, host tools, audio or files.
 */
export const VISITOR_ROUTES: readonly VisitorRoute[] = [
  {
    method: 'GET',
    path: new RegExp(`^/v1/agents/(${ID})/profile$`),
    why: 'who the gemie is: her name, character and colour',
  },
  {
    method: 'GET',
    path: new RegExp(`^/v1/agents/(${ID})/features$`),
    why: 'the SDK reads it when a chat opens; every gated feature is answered as locked',
  },
  {
    method: 'POST',
    path: /^\/v1\/conversations\/new$/,
    why: 'start a conversation with her',
  },
  {
    method: 'GET',
    path: /^\/v1\/conversations$/,
    why: "list this visitor's own conversations",
  },
  {
    method: 'GET',
    path: new RegExp(`^/v1/conversations/${ID}$`),
    why: "read one of this visitor's own conversations",
  },
  {
    method: 'POST',
    path: new RegExp(`^/v1/conversations/${ID}/read$`),
    why: 'mark it read, which the SDK does when it is shown',
  },
  { method: 'POST', path: /^\/v1\/chat\/completions$/, why: 'talk to her' },
  {
    method: 'POST',
    path: new RegExp(`^/v1/chat/turns/${ID}/cancel$`),
    why: 'stop an answer',
  },
  {
    method: 'GET',
    path: new RegExp(`^/v1/chat/turns/${ID}/stream$`),
    why: 'pick a dropped answer up again',
  },
];

/** The route a visitor's request names, or `null`: the default is no. */
export function visitorRoute(method: string, path: string): VisitorRoute | null {
  return VISITOR_ROUTES.find((route) => route.method === method && route.path.test(path)) ?? null;
}

const BEARER = new RegExp(`^Bearer\\s+${SUPPORT_TOKEN_PREFIX}`, 'i');

/** What one visitor request may carry. A signed-in client's 10 MB is not theirs. */
const MAX_BODY_BYTES = 256 * 1024;

const refuse = (res: Response, status: number, code: string, message: string) => {
  res.setHeader('Cache-Control', 'no-store');
  res.status(status).json({ error: { code, message, type: 'invalid_request_error' } });
};

const notSupported = (res: Response) =>
  refuse(res, 403, 'support_route_unsupported', 'A support session cannot be used here.');

const expired = (res: Response) =>
  refuse(res, 401, 'support_session_required', 'Verify that you are human to continue.');

/**
 * Per address, before the token is looked up. Generous on purpose, like every support ceiling: an
 * office is many people, and what each visitor may do is paced in the guarded entry.
 */
const addressCeiling = rateLimit({
  windowMs: 60_000,
  limit: 120,
  standardHeaders: 'draft-7',
  legacyHeaders: false,
  keyGenerator: (req) => ipKeyGenerator(req.ip ?? ''),
  handler: (_req, res) => {
    res.setHeader('Retry-After', '60');
    refuse(res, 429, 'rate_limited', 'Too many requests. Try again later.');
  },
});

/**
 * The same ceiling, named where a route hands a request to `visitorOr`: a route that lets a visitor
 * in carries its own pacing in its chain, beside the authorization it performs, so no reader of the
 * route (or scanner of it) has to know the gate ran first. It only counts visitors; an account's
 * request passes untouched and keeps the plan's own limit (`apiKeyRateLimit`).
 */
export const visitorRateLimit = rateLimit({
  windowMs: 60_000,
  limit: 120,
  standardHeaders: 'draft-7',
  legacyHeaders: false,
  skip: (req) => req.supportPrincipal === undefined,
  keyGenerator: (req) => ipKeyGenerator(req.ip ?? ''),
  handler: (_req, res) => {
    res.setHeader('Retry-After', '60');
    refuse(res, 429, 'rate_limited', 'Too many requests. Try again later.');
  },
});

async function admit(req: Request, res: Response, next: NextFunction): Promise<void> {
  const token = (req.headers.authorization ?? '').replace(/^Bearer\s+/i, '');
  // Whatever is decided below, the token stops here.
  delete req.headers.authorization;

  const path = req.originalUrl.split('?')[0] ?? '';
  const route = visitorRoute(req.method, path);
  if (route === null) return notSupported(res);

  const tenant = findSupportTenant(req.get('x-support-tenant'));
  const origin = req.get('origin');
  // A visitor is a browser page on the tenant's site: no origin is no visitor.
  if (tenant === null || origin === undefined || !tenantAllowsOrigin(tenant, origin)) {
    return expired(res);
  }
  const record = await readSupportSession(token, { tenantId: tenant.id, origin });
  if (record === null) return expired(res);

  // A route that names a gemie names hers. The same answer as a gemie that does not exist.
  const named = /^\/v1\/agents\/([^/]+)\//.exec(path)?.[1];
  if (named !== undefined && named !== tenant.gemie.agentId) {
    return refuse(res, 404, 'agent_unavailable', 'The selected agent is unavailable.');
  }

  if (req.method === 'POST') {
    const length = Number(req.get('content-length') ?? '0');
    // A length is only a bound when it is declared, and when the body is not going to be inflated.
    const unbounded =
      req.get('transfer-encoding') !== undefined || req.get('content-encoding') !== undefined;
    if (unbounded || !(length <= MAX_BODY_BYTES)) {
      return refuse(res, 413, 'request_too_large', 'The request is too large.');
    }
  }

  req.supportPrincipal = {
    id: record.principalId,
    tenantId: tenant.id,
    agentId: tenant.gemie.agentId,
    sessionId: record.sessionId,
  };
  next();
}

/** Mounted once, in `index.ts`. A request with any other credential, or none, is untouched. */
export const supportPrincipalGate: RequestHandler = (req, res, next) => {
  if (!BEARER.test(req.headers.authorization ?? '')) return next();
  void addressCeiling(req, res, (error?: unknown) => {
    if (error) return next(error);
    admit(req, res, next).catch(next);
  });
};

/**
 * `auth`, or a visitor the gate admitted to this exact route. Only for the routes of
 * {@link VISITOR_ROUTES}; everywhere else a visitor meets `auth` with no credential and is refused.
 */
export function visitorOr(auth: RequestHandler): RequestHandler {
  // Named for the census of every route's chain (`v1-compatibility-surface.test.ts`).
  return function visitorOrElse(req, res, next) {
    if (req.supportPrincipal) next();
    else auth(req, res, next);
  };
}
