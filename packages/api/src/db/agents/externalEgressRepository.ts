/**
 * The opt-in to route a person's gemies' browser through one of their computers, and its audit
 * (ADR 0053). Every write is scoped to the owner: one person cannot switch, or read, another's.
 */
import { randomUUID } from 'node:crypto';
import { and, eq, gte, isNull, ne, sql } from 'drizzle-orm';
import { EGRESS_CONSENT_VERSION, type EgressDisableReason } from '../../domain/external-agent.js';
import type { ApiDatabase, Executor } from '../index.js';
import { externalComputerEgress, externalEgressEvents } from '../schema/external-agents.js';

/** A link's computer: the pairing it came from, or itself when it was paired on its own. */
export function computerIdOf(link: { agentId: string; machineId: string | null }): string {
  return link.machineId ?? link.agentId;
}

export type ComputerEgressRow = typeof externalComputerEgress.$inferSelect;

/** Switched on, under the wording this Gemies asks for now. */
export function egressActive(
  row: Pick<ComputerEgressRow, 'disabledAt' | 'consentVersion'> | undefined,
): boolean {
  return (
    row !== undefined && row.disabledAt === null && row.consentVersion === EGRESS_CONSENT_VERSION
  );
}

export async function listComputerEgress(
  db: ApiDatabase,
  ownerOxyUserId: string,
): Promise<ComputerEgressRow[]> {
  return db
    .select()
    .from(externalComputerEgress)
    .where(eq(externalComputerEgress.ownerOxyUserId, ownerOxyUserId));
}

/** The computer this person's browser leaves through, or `undefined`: routing is off. */
export async function findActiveEgress(
  db: ApiDatabase,
  ownerOxyUserId: string,
): Promise<ComputerEgressRow | undefined> {
  const [row] = await db
    .select()
    .from(externalComputerEgress)
    .where(
      and(
        eq(externalComputerEgress.ownerOxyUserId, ownerOxyUserId),
        isNull(externalComputerEgress.disabledAt),
      ),
    )
    .limit(1);
  return egressActive(row) ? row : undefined;
}

async function recordEvent(
  db: Executor,
  event: {
    ownerOxyUserId: string;
    computerId: string;
    kind: 'enabled' | 'disabled' | 'session';
    reason?: EgressDisableReason;
    bytesUp?: number;
    bytesDown?: number;
    connections?: number;
  },
): Promise<void> {
  await db.insert(externalEgressEvents).values({ id: randomUUID(), ...event });
}

/**
 * Records the person's consent for a computer and switches routing on there, switching it off on
 * any other of theirs. Returns the computers it was switched off on, whose tunnels must close.
 * Refused (`null`) when the computer's row belongs to someone else.
 */
export async function enableComputerEgress(
  db: ApiDatabase,
  input: { ownerOxyUserId: string; computerId: string; now: Date },
): Promise<{ switchedOff: string[] } | null> {
  const { ownerOxyUserId, computerId, now } = input;
  return db.transaction(async (tx) => {
    const others = await tx
      .update(externalComputerEgress)
      .set({ disabledAt: now })
      .where(
        and(
          eq(externalComputerEgress.ownerOxyUserId, ownerOxyUserId),
          ne(externalComputerEgress.computerId, computerId),
          isNull(externalComputerEgress.disabledAt),
        ),
      )
      .returning({ computerId: externalComputerEgress.computerId });
    const written = await tx
      .insert(externalComputerEgress)
      .values({
        computerId,
        ownerOxyUserId,
        consentVersion: EGRESS_CONSENT_VERSION,
        consentAt: now,
      })
      .onConflictDoUpdate({
        target: externalComputerEgress.computerId,
        set: { consentVersion: EGRESS_CONSENT_VERSION, consentAt: now, disabledAt: null },
        setWhere: eq(externalComputerEgress.ownerOxyUserId, ownerOxyUserId),
      })
      .returning({ computerId: externalComputerEgress.computerId });
    if (written.length === 0) return null;
    for (const other of others) {
      await recordEvent(tx, {
        ownerOxyUserId,
        computerId: other.computerId,
        kind: 'disabled',
        reason: 'switched',
      });
    }
    await recordEvent(tx, { ownerOxyUserId, computerId, kind: 'enabled' });
    return { switchedOff: others.map((row) => row.computerId) };
  });
}

/** Switches routing off for a computer. True when it was on. */
export async function disableComputerEgress(
  db: ApiDatabase,
  input: { ownerOxyUserId: string; computerId: string; reason: EgressDisableReason; now: Date },
): Promise<boolean> {
  const rows = await db
    .update(externalComputerEgress)
    .set({ disabledAt: input.now })
    .where(
      and(
        eq(externalComputerEgress.ownerOxyUserId, input.ownerOxyUserId),
        eq(externalComputerEgress.computerId, input.computerId),
        isNull(externalComputerEgress.disabledAt),
      ),
    )
    .returning({ computerId: externalComputerEgress.computerId });
  if (rows.length === 0) return false;
  await recordEvent(db, {
    ownerOxyUserId: input.ownerOxyUserId,
    computerId: input.computerId,
    kind: 'disabled',
    reason: input.reason,
  });
  return true;
}

/** What one routed session carried. */
export async function recordEgressSession(
  db: ApiDatabase,
  input: {
    ownerOxyUserId: string;
    computerId: string;
    bytesUp: number;
    bytesDown: number;
    connections: number;
  },
): Promise<void> {
  await recordEvent(db, { ...input, kind: 'session' });
}

/** The bytes a computer carried in the sessions recorded since `since`, both directions. */
export async function egressBytesSince(
  db: ApiDatabase,
  computerId: string,
  since: Date,
): Promise<number> {
  const [row] = await db
    .select({
      total: sql<string>`coalesce(sum(${externalEgressEvents.bytesUp} + ${externalEgressEvents.bytesDown}), 0)`,
    })
    .from(externalEgressEvents)
    .where(
      and(
        eq(externalEgressEvents.computerId, computerId),
        gte(externalEgressEvents.createdAt, since),
      ),
    );
  return Number(row?.total ?? 0);
}
