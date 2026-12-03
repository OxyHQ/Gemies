/** Credit-pack orders (`db/schema/credit-packs.ts`). */
import { and, desc, eq, lte } from 'drizzle-orm';
import type { Executor } from '../index';
import { creditPackOrders } from '../schema/credit-packs';
import type { CreditPackClosedReason } from '../../domain/credit-pack';

export type CreditPackOrderRow = typeof creditPackOrders.$inferSelect;

export async function findCreditPackOrder(
  db: Executor,
  oxyUserId: string,
  by: { id: string } | { requestId: string },
): Promise<CreditPackOrderRow | null> {
  const [row] = await db
    .select()
    .from(creditPackOrders)
    .where(
      and(
        eq(creditPackOrders.oxyUserId, oxyUserId),
        'id' in by ? eq(creditPackOrders.id, by.id) : eq(creditPackOrders.requestId, by.requestId),
      ),
    );
  return row ?? null;
}

/** `null` when the buyer already holds an order for this request id. */
export async function insertCreditPackOrder(
  db: Executor,
  values: typeof creditPackOrders.$inferInsert,
): Promise<CreditPackOrderRow | null> {
  const [row] = await db
    .insert(creditPackOrders)
    .values(values)
    .onConflictDoNothing({ target: [creditPackOrders.oxyUserId, creditPackOrders.requestId] })
    .returning();
  return row ?? null;
}

/** Remove an order Oxy refused outright: it never existed there. */
export async function deletePendingCreditPackOrder(db: Executor, id: string): Promise<void> {
  await db
    .delete(creditPackOrders)
    .where(and(eq(creditPackOrders.id, id), eq(creditPackOrders.status, 'pending')));
}

export async function selectRecentCreditPackOrders(
  db: Executor,
  oxyUserId: string,
  limit: number,
): Promise<CreditPackOrderRow[]> {
  return db
    .select()
    .from(creditPackOrders)
    .where(eq(creditPackOrders.oxyUserId, oxyUserId))
    .orderBy(desc(creditPackOrders.createdAt))
    .limit(limit);
}

export async function selectDueCreditPackOrders(
  db: Executor,
  now: Date,
  limit: number,
): Promise<CreditPackOrderRow[]> {
  return db
    .select()
    .from(creditPackOrders)
    .where(and(eq(creditPackOrders.status, 'pending'), lte(creditPackOrders.nextCheckAt, now)))
    .orderBy(creditPackOrders.nextCheckAt)
    .limit(limit);
}

/** Take one due order for this process until `until`. */
export async function claimDueCreditPackOrder(
  db: Executor,
  id: string,
  now: Date,
  until: Date,
): Promise<boolean> {
  const rows = await db
    .update(creditPackOrders)
    .set({ nextCheckAt: until })
    .where(
      and(
        eq(creditPackOrders.id, id),
        eq(creditPackOrders.status, 'pending'),
        lte(creditPackOrders.nextCheckAt, now),
      ),
    )
    .returning({ id: creditPackOrders.id });
  return rows.length > 0;
}

/** The pending → fulfilled transition; only its winner may grant the credits. */
export async function markCreditPackOrderFulfilled(
  db: Executor,
  id: string,
  now: Date,
): Promise<boolean> {
  const rows = await db
    .update(creditPackOrders)
    .set({ status: 'fulfilled', fulfilledAt: now })
    .where(and(eq(creditPackOrders.id, id), eq(creditPackOrders.status, 'pending')))
    .returning({ id: creditPackOrders.id });
  return rows.length > 0;
}

export async function closeCreditPackOrder(
  db: Executor,
  id: string,
  closedReason: CreditPackClosedReason,
): Promise<void> {
  await db
    .update(creditPackOrders)
    .set({ status: 'closed', closedReason })
    .where(and(eq(creditPackOrders.id, id), eq(creditPackOrders.status, 'pending')));
}
