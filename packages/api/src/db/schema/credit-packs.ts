/**
 * One-time credit-pack orders. Oxy sells them on its own merchant and says when
 * one is paid; this row is what makes the grant happen exactly once.
 */
import { createdAt, generatedId, timestamptz, updatedAt } from '@oxy.so/db';
import { sql } from 'drizzle-orm';
import { bigint, check, index, integer, pgTable, text, uniqueIndex } from 'drizzle-orm/pg-core';
import { CREDIT_PACK_CLOSED_REASONS, CREDIT_PACK_ORDER_STATUSES } from '../../domain/credit-pack';
import { checkOneOf } from './columns';

export const creditPackOrders = pgTable(
  'credit_pack_orders',
  {
    /** Also the order's operation key at Oxy. */
    id: generatedId(),
    /** An Oxy account. No foreign key: Oxy owns identity. */
    oxyUserId: text().notNull(),
    /** The client's key for one press of "pay": a retry resumes the same order. */
    requestId: text().notNull(),
    packId: text().notNull(),
    packVersion: integer().notNull(),
    credits: integer().notNull(),
    /** Tax-inclusive euro cents, as the buyer reviewed them. */
    amountMinorUnits: bigint({ mode: 'number' }).notNull(),
    currency: text().notNull().default('eur'),
    /** The billing country the buyer declared. */
    country: text().notNull(),
    /** Which consent wording the buyer accepted, and when. */
    consentTextVersion: text().notNull(),
    consentedAt: timestamptz().notNull(),
    /**
     * The gemie whose phone credit this order tops up (docs/calls-api.md, "Paying for a gemie's
     * phone"); null: the buyer's own credits, as always. The credits go to that gemie's lot, not to
     * the buyer's balance, and only its owner may name it.
     */
    targetAgentId: text(),
    status: text({ enum: CREDIT_PACK_ORDER_STATUSES }).notNull().default('pending'),
    closedReason: text({ enum: CREDIT_PACK_CLOSED_REASONS }),
    /** When the credits were added to the balance. */
    fulfilledAt: timestamptz(),
    /** When the sweep may next ask Oxy about a pending order. */
    nextCheckAt: timestamptz().notNull(),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (t) => [
    uniqueIndex('credit_pack_orders_user_request_key').on(t.oxyUserId, t.requestId),
    index('credit_pack_orders_user_created_idx').on(t.oxyUserId, t.createdAt.desc()),
    index('credit_pack_orders_pending_idx').on(t.nextCheckAt).where(sql`${t.status} = 'pending'`),
    checkOneOf('credit_pack_orders_status_check', t.status, CREDIT_PACK_ORDER_STATUSES),
    checkOneOf(
      'credit_pack_orders_closed_reason_check',
      t.closedReason,
      CREDIT_PACK_CLOSED_REASONS,
    ),
    check('credit_pack_orders_amount_check', sql`${t.credits} > 0 and ${t.amountMinorUnits} > 0`),
    check(
      'credit_pack_orders_state_check',
      sql`(${t.status} = 'fulfilled') = (${t.fulfilledAt} is not null) and (${t.status} = 'closed') = (${t.closedReason} is not null)`,
    ),
  ],
);
