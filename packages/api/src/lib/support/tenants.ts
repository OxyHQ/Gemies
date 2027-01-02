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
import { type AvatarCharacter, avatarCharacterFor } from '@oxy.so/contracts';
import type { PowerLevel } from '../models/power-levels.js';

/**
 * The name of Oxy's support gemie. The ONE place it is written: the system prompt, the widget's
 * header, greeting and labels (served by `GET /support/identity`), the inbox's sender label and the
 * tests all read it from here, so renaming her is this line alone. Once her Oxy account exists the
 * account's own display name wins over this one (`routes/support.ts`, identity); this is what she is
 * called until then, and what a deployment that cannot reach Oxy falls back to.
 */
export const SUPPORT_GEMIE_NAME = 'Oxana';

/**
 * Oxana's `agents` row (migration 0215): an ordinary gemie, seeded the way Alia's was (0135) until
 * Oxy mints her account. Matched by this id, never by her name.
 */
export const OXANA_GEMIE_ID = '01a2d51f-01f7-759f-9ca5-06c6d1582b0d';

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
  /** User messages in one conversation. The next one is refused with a pointer to a person. */
  maxTurns: number;
  /** The Kaana power level the assistant runs at for this audience. */
  powerLevel: PowerLevel;
  /** Requests for a person per address (visitor) or account (signed in) per day. */
  handoffsPerDay: number;
}

export interface SupportTenant {
  id: string;
  name: string;
  /**
   * The public knowledge feed the assistant answers from (`lib/support/knowledge.ts`): every
   * published help article, newsroom article, product and legal page, plus the curated core about the
   * company. Read-only, published content only; `GET <url>/version` says when it changed.
   */
  knowledgeApiUrl: string;
  supportEmail: string;
  /** The support gemie of this tenant: one named, ordinary gemie. */
  gemie: {
    /** Its `agents` row. */
    agentId: string;
    /**
     * What she looks like, picked by the same mechanism as every gemie's (`avatarCharacterFor`, of
     * her id) and stored on her row (migration 0215). The Gemies apps draw it with Bloom's
     * `AgentAvatar`, painted in her account's colour.
     */
    character: AvatarCharacter;
    /** Her colour (an account's `User.color`, as a hex) for a surface that cannot draw the character. */
    accentColor: string;
  };
  /**
   * The tenant's Cloudflare Turnstile site key (public), or null while none exists. With no key,
   * or without the server's secret, a visitor cannot start an anonymous chat: there is no bypass,
   * and the widget offers the human inbox instead (`lib/support/session.ts`).
   */
  turnstileSiteKey: string | null;
  /**
   * Whether the assistant may read the signed-in person's own account and draft confirm-gated
   * changes (the `support_*` account tools). Off for Oxy: its assistant has the knowledge base and
   * the human handoff and nothing that costs or changes anything.
   */
  accountTools: boolean;
  /** Spend ceiling for the whole tenant per UTC day, in model tokens (input + output). */
  dailyTokenBudget: number;
  /** Refusals of off-topic requests per address or session per day: flagged at, blocked at. */
  offTopic: { flagAt: number; blockAt: number };
  /** Exact origins that may embed the widget; localhost is added outside production. */
  allowedOrigins: readonly string[];
  anonymous: SupportLimits;
  signedIn: SupportLimits;
}

const OXY: SupportTenant = {
  id: 'oxy',
  name: 'Oxy',
  knowledgeApiUrl: 'https://website-api.oxy.so/api/support/knowledge',
  supportEmail: 'support@oxy.so',
  gemie: {
    agentId: OXANA_GEMIE_ID,
    character: avatarCharacterFor(OXANA_GEMIE_ID),
    accentColor: '#7c3aed',
  },
  turnstileSiteKey: null,
  accountTools: false,
  dailyTokenBudget: 5_000_000,
  offTopic: { flagAt: 3, blockAt: 8 },
  allowedOrigins: [
    'https://oxy.so',
    'https://www.oxy.so',
    'https://mention.org',
    'https://gemies.ai',
  ],
  anonymous: {
    maxMessages: 10,
    maxMessageChars: 1_000,
    maxTotalChars: 6_000,
    maxOutputTokens: 500,
    maxSteps: 3,
    perMinute: 5,
    perDay: 40,
    maxTurns: 15,
    // Nobody pays for a visitor's turn, so it runs on the cheapest level.
    powerLevel: 'instant',
    handoffsPerDay: 5,
  },
  signedIn: {
    maxMessages: 20,
    maxMessageChars: 2_000,
    maxTotalChars: 16_000,
    maxOutputTokens: 800,
    maxSteps: 3,
    perMinute: 10,
    perDay: 150,
    maxTurns: 40,
    // Support answers from a knowledge base: the cheapest level is enough for a person too.
    powerLevel: 'instant',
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
