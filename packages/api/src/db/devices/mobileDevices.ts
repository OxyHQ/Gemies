import { and, arrayContains, asc, eq, getTableColumns, gt, isNotNull, isNull } from 'drizzle-orm';
import type { ApiDatabase, Executor } from '../index.js';
import {
  mobileDevices as devices,
  mobileDeviceActions as actions,
} from '../schema/mobile-devices.js';
import type { DeviceCapability } from '../../domain/mobile-device.js';

const { keyHash: _key, ownerId: _owner, ...publicColumns } = getTableColumns(devices);
const owned = (owner: string, id: string) => and(eq(devices.ownerId, owner), eq(devices.id, id));
const paired = (owner: string, id: string, hash: string) =>
  and(owned(owner, id), eq(devices.keyHash, hash));
type Device = Pick<typeof devices.$inferSelect, keyof typeof publicColumns>;
type Grants = Pick<Device, 'agentIds' | 'capabilities'>;
export type Registration = Pick<Device, 'id' | 'name' | 'model' | 'os' | 'capabilities'>;

export async function listMobileDevices(db: Executor, owner: string) {
  return db
    .select(publicColumns)
    .from(devices)
    .where(eq(devices.ownerId, owner))
    .orderBy(asc(devices.createdAt));
}

export async function registerMobileDevice(
  db: Executor,
  owner: string,
  hash: string,
  device: Registration,
) {
  const { name, model, os } = device;
  const [registered] = await db
    .insert(devices)
    .values({ ...device, ownerId: owner, keyHash: hash })
    .onConflictDoUpdate({
      target: devices.id,
      set: { name, model, os, lastSeenAt: new Date() },
      setWhere: paired(owner, device.id, hash),
    })
    .returning(publicColumns);
  return registered;
}

export async function setMobileGrants(
  db: ApiDatabase,
  owner: string,
  id: string,
  hash: string,
  grants: Grants,
) {
  return db.transaction(async (tx) => {
    const [device] = await tx
      .update(devices)
      .set(grants)
      .where(paired(owner, id, hash))
      .returning(publicColumns);
    if (!device) return;
    // A queued or in-flight request belongs to the earlier grant snapshot.
    await tx.delete(actions).where(eq(actions.deviceId, id));
    return device;
  });
}

export async function unlinkMobileDevice(db: Executor, owner: string, id: string) {
  const removed = await db.delete(devices).where(owned(owner, id)).returning({ id: devices.id });
  return removed.length === 1;
}

export async function nextMobileAction(db: ApiDatabase, owner: string, id: string, hash: string) {
  return db.transaction(async (tx) => {
    const now = new Date();
    const [device] = await tx
      .select({ lastSeenAt: devices.lastSeenAt })
      .from(devices)
      .where(paired(owner, id, hash))
      .for('update');
    if (!device) return undefined;
    if (now.getTime() - device.lastSeenAt.getTime() >= 30_000) {
      await tx.update(devices).set({ lastSeenAt: now }).where(eq(devices.id, id));
    }
    // Claim once, including across replicas. A lost response must never open a dialer twice.
    const [next] = await tx
      .select({
        id: actions.id,
        agentId: actions.agentId,
        capability: actions.capability,
        input: actions.input,
      })
      .from(actions)
      .where(and(eq(actions.deviceId, id), isNull(actions.claimedAt), gt(actions.expiresAt, now)))
      .orderBy(asc(actions.createdAt))
      .limit(1);
    if (!next) return null;
    await tx.update(actions).set({ claimedAt: now }).where(eq(actions.id, next.id));
    return next;
  });
}

export async function answerMobileAction(
  db: ApiDatabase,
  owner: string,
  id: string,
  hash: string,
  actionId: string,
  ok: boolean,
  result: unknown,
) {
  return db.transaction(async (tx) => {
    const [device] = await tx
      .select({ id: devices.id })
      .from(devices)
      .where(paired(owner, id, hash))
      .for('share');
    if (!device) return undefined;
    const updated = await tx
      .update(actions)
      .set({ ok, result })
      .where(
        and(
          eq(actions.deviceId, id),
          eq(actions.id, actionId),
          isNull(actions.ok),
          gt(actions.expiresAt, new Date()),
          isNotNull(actions.claimedAt),
        ),
      )
      .returning({ id: actions.id });
    return updated.length === 1;
  });
}

const reachable = (owner: string, agentId: string) =>
  and(
    eq(devices.ownerId, owner),
    arrayContains(devices.agentIds, [agentId]),
    gt(devices.lastSeenAt, new Date(Date.now() - 90_000)),
  );
export function devicesForAgent(db: Executor, owner: string, agentId: string) {
  return db
    .select({ id: devices.id, name: devices.name, capabilities: devices.capabilities })
    .from(devices)
    .where(reachable(owner, agentId));
}

export async function enqueueMobileAction(
  db: ApiDatabase,
  owner: string,
  agentId: string,
  id: string,
  capability: DeviceCapability,
  input: Record<string, unknown>,
  expiresAt: Date,
) {
  return db.transaction(async (tx) => {
    const [device] = await tx
      .select({ id: devices.id })
      .from(devices)
      .where(
        and(
          reachable(owner, agentId),
          eq(devices.id, id),
          arrayContains(devices.capabilities, [capability]),
        ),
      )
      .for('share');
    if (!device) return undefined;
    const [action] = await tx
      .insert(actions)
      .values({ deviceId: id, agentId, capability, input, expiresAt })
      .returning({ id: actions.id });
    return action?.id;
  });
}
export async function getMobileActionResult(db: Executor, id: string) {
  const [row] = await db
    .select({ ok: actions.ok, result: actions.result })
    .from(actions)
    .where(eq(actions.id, id));
  return row;
}
export async function retireMobileAction(db: Executor, id: string) {
  await db.delete(actions).where(eq(actions.id, id));
}
