/**
 * What every `/support/*` route shares: how an error is answered, which tenant a request names,
 * who the person behind it is, and the per-address ceiling. Split from `routes/support.ts` so the
 * staff and ticket routers use the same ones without importing each other.
 */
import { ipKeyGenerator, rateLimit } from 'express-rate-limit';
import type { Request, RequestHandler, Response } from 'express';
import { authenticateToken } from '../../middleware/auth.js';
import type { SupportRateSubject } from './rate-limit.js';
import { findSupportTenant, type SupportTenant, tenantAllowsOrigin } from './tenants.js';
import type { SupportActor } from './tools.js';

export function fail(res: Response, status: number, error: string, message: string, extra = {}) {
  res.status(status).json({ error, message, ...extra });
}

export function retryAfter(res: Response, seconds: number) {
  res.setHeader('Retry-After', String(seconds));
  fail(res, 429, 'rate_limited', 'Too many requests. Try again later.', {
    retryAfterSeconds: seconds,
  });
}

/** The tenant a request names, whose origins admit the browser that sent it. */
export function resolveTenant(
  req: Request,
  res: Response,
  bodyTenant: string,
): SupportTenant | null {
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
export const identify: RequestHandler = (req, res, next) => {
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

export function nameOf(user: NonNullable<Request['user']>): string | null {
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
export function actorOf(req: Request): SupportActor | null {
  const user = req.user;
  if (!user?.id) return null;
  return {
    userId: user.id,
    name: nameOf(user),
    username: typeof user.username === 'string' ? user.username : null,
    email: typeof user.email === 'string' ? user.email : null,
  };
}

export function subjectsOf(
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
export function addressCeiling(limit: number) {
  return rateLimit({
    windowMs: 60_000,
    limit,
    standardHeaders: 'draft-7',
    legacyHeaders: false,
    keyGenerator: (req) => ipKeyGenerator(req.ip ?? ''),
    handler: (_req, res) => retryAfter(res, 60),
  });
}
