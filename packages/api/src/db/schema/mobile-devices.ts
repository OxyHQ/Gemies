import { createdAt, generatedId, timestamptz } from '@oxy.so/db';
import { boolean, index, jsonb, pgTable, text } from 'drizzle-orm/pg-core';
import { DEVICE_CAPABILITIES, type DeviceCapability } from '../../domain/mobile-device';
import { checkOneOf } from './columns';

export const mobileDevices = pgTable(
  'mobile_devices',
  {
    id: text().primaryKey(),
    ownerId: text().notNull(),
    keyHash: text().notNull(),
    name: text().notNull(),
    model: text().notNull(),
    os: text().notNull(),
    agentIds: text().array().notNull().default([]),
    capabilities: text().array().$type<DeviceCapability[]>().notNull().default([]),
    lastSeenAt: timestamptz().notNull().defaultNow(),
    createdAt: createdAt(),
  },
  (t) => [index('mobile_devices_owner_idx').on(t.ownerId)],
);

// An action is delivered at most once. Expiry retires an abandoned request even after a replica restart.
export const mobileDeviceActions = pgTable(
  'mobile_device_actions',
  {
    id: generatedId(),
    deviceId: text()
      .notNull()
      .references(() => mobileDevices.id, { onDelete: 'cascade' }),
    agentId: text().notNull(),
    capability: text({ enum: DEVICE_CAPABILITIES }).notNull(),
    input: jsonb().$type<Record<string, unknown>>().notNull(),
    claimedAt: timestamptz(),
    ok: boolean(),
    result: jsonb().$type<unknown>(),
    createdAt: createdAt(),
    expiresAt: timestamptz().notNull(),
  },
  (t) => [
    index('mobile_device_actions_queue_idx').on(t.deviceId, t.claimedAt, t.createdAt),
    index('mobile_device_actions_expiry_idx').on(t.expiresAt),
    checkOneOf('mobile_device_action_capability', t.capability, DEVICE_CAPABILITIES),
  ],
);
