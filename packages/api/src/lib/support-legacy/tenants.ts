/**
 * The old widget's tenants: the help centre it answers from and the bounds it has always had.
 *
 * TEMPORARY, like all of `lib/support-legacy/` (`docs/customer-support.md`, "The old widget lane").
 * Which origins may call support is the current registry's (`lib/support/tenants.ts`).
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

export function findLegacySupportTenant(id: string): SupportTenant | null {
  return TENANTS.get(id) ?? null;
}
