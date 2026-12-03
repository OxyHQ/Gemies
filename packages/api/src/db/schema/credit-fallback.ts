/** Daily platform-funded fallback spend, per account and per device hash. */
import { sql } from 'drizzle-orm';
import { pgTable, text, integer, date, primaryKey, check } from 'drizzle-orm/pg-core';
import { checkOneOf } from './columns';
import { CREDIT_FALLBACK_SCOPES } from '../../domain/credit-fallback';

export const creditFallbackUsage = pgTable(
  'credit_fallback_usage',
  {
    scope: text({ enum: CREDIT_FALLBACK_SCOPES }).notNull(),
    /** The Oxy account id, or the keyed hash of the caller's address — never the address. */
    subject: text().notNull(),
    /** The UTC day the budget covers; a new day is a new row, so nothing is reset by a job. */
    day: date({ mode: 'string' }).notNull(),
    creditsUsed: integer().notNull().default(0),
  },
  (t) => [
    primaryKey({ columns: [t.scope, t.subject, t.day] }),
    checkOneOf('credit_fallback_usage_scope_check', t.scope, CREDIT_FALLBACK_SCOPES),
    check('credit_fallback_usage_used_check', sql`${t.creditsUsed} >= 0`),
  ],
);
