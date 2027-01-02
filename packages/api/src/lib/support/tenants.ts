/**
 * The tenants of Gemies customer support.
 *
 * One backend serves many products' widgets (`@oxyhq/support`, `X-Support-Tenant`). A tenant is a
 * row of this registry, in code: what is its help centre, who answers its email, which browser
 * origins may embed its widget, and how much the assistant may spend on a turn. Nothing here is
 * configured from the environment: a tenant is added by a reviewed change, and its limits are
 * code constants like every other limit in this API.
 *
 * `powerLevel` is a Kaana power level, never a model id (`docs/model-abstraction.mdx`).
 */
import type { PowerLevel } from '../models/power-levels.js';

export interface SupportLimits {
  /** Messages of the conversation the assistant reads: the newest ones. */
  maxMessages: number;
  /** One message's length, in characters. Longer is refused, not truncated. */
  maxMessageChars: number;
  /** All the messages together, in characters. */
  maxTotalChars: number;
  /** The answer's size, in tokens, across the whole tool loop. */
  maxOutputTokens: number;
  /** Tool-loop steps in one turn. */
  maxSteps: number;
  /** Requests per minute, per address and per session (anonymous) or per account (signed in). */
  perMinute: number;
  /** Requests per day, with the same keys. */
  perDay: number;
  /** The Kaana power level the assistant runs at for this audience. */
  powerLevel: PowerLevel;
  /** Requests for a person per address (visitor) or account (signed in) per day. */
  handoffsPerDay: number;
}

export interface SupportTenant {
  id: string;
  name: string;
  /** The help centre's API (`GET /api/help`); articles are read-only and public. */
  helpCentreApiUrl: string;
  /** Where an article lives for a reader: `<helpCentreArticleUrl>/<slug>`. */
  helpCentreArticleUrl: string;
  /** The tenant's public status (`GET /api/status`). */
  statusApiUrl: string;
  supportEmail: string;
  /** Exact origins that may embed the widget; localhost is added outside production. */
  allowedOrigins: readonly string[];
  anonymous: SupportLimits;
  signedIn: SupportLimits;
}

const OXY: SupportTenant = {
  id: 'oxy',
  name: 'Oxy',
  helpCentreApiUrl: 'https://website-api.oxy.so/api/help',
  helpCentreArticleUrl: 'https://oxy.so/help',
  statusApiUrl: 'https://website-api.oxy.so/api/status',
  supportEmail: 'support@oxy.so',
  allowedOrigins: [
    'https://oxy.so',
    'https://www.oxy.so',
    'https://mention.org',
    'https://gemies.ai',
  ],
  anonymous: {
    maxMessages: 12,
    maxMessageChars: 1_500,
    maxTotalChars: 8_000,
    maxOutputTokens: 600,
    maxSteps: 3,
    perMinute: 6,
    perDay: 60,
    // Nobody pays for a visitor's turn, so it runs on the cheapest level.
    powerLevel: 'instant',
    handoffsPerDay: 5,
  },
  signedIn: {
    maxMessages: 24,
    maxMessageChars: 4_000,
    maxTotalChars: 24_000,
    maxOutputTokens: 1_200,
    maxSteps: 6,
    perMinute: 20,
    perDay: 400,
    powerLevel: 'auto',
    handoffsPerDay: 10,
  },
};

const TENANTS: ReadonlyMap<string, SupportTenant> = new Map([[OXY.id, OXY]]);

/** Every tenant, for the lanes that find one by something other than its id (a mail's recipient). */
export function supportTenants(): readonly SupportTenant[] {
  return [...TENANTS.values()];
}

export function findSupportTenant(id: unknown): SupportTenant | null {
  return typeof id === 'string' ? (TENANTS.get(id) ?? null) : null;
}

const LOCAL_ORIGIN = /^http:\/\/(?:localhost|127\.0\.0\.1)(?::\d{1,5})?$/;

function allowsLocalOrigins(): boolean {
  return process.env.NODE_ENV !== 'production';
}

/** Whether a browser origin may call `/support/*` at all (a preflight names no tenant). */
export function isKnownSupportOrigin(origin: string): boolean {
  if (allowsLocalOrigins() && LOCAL_ORIGIN.test(origin)) return true;
  for (const tenant of TENANTS.values()) if (tenant.allowedOrigins.includes(origin)) return true;
  return false;
}

/** Whether `origin` may embed this tenant's widget. */
export function tenantAllowsOrigin(tenant: SupportTenant, origin: string): boolean {
  if (allowsLocalOrigins() && LOCAL_ORIGIN.test(origin)) return true;
  return tenant.allowedOrigins.includes(origin);
}
