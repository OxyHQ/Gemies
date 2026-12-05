/**
 * The calls gemies place and receive (docs/calls-api.md): one row per call, and what was said in it.
 *
 * `voice_calls` is a different thing: the person's live voice SESSION. A gemie's call that is
 * answered in the app runs on one, named by `voice_call_id`.
 */

import { sql } from 'drizzle-orm';
import {
  boolean,
  doublePrecision,
  foreignKey,
  index,
  integer,
  jsonb,
  pgTable,
  primaryKey,
  text,
  uniqueIndex,
} from 'drizzle-orm/pg-core';
import { createdAt, generatedId, inList, timestamptz, updatedAt } from '@oxy.so/db';
import {
  CALL_AUDIT_ACTORS,
  CALL_AUDIT_EVENTS,
  CALL_CHANNELS,
  CALL_DIRECTIONS,
  CALL_END_REASONS,
  CALL_PROVIDERS,
  CALL_SPEAKERS,
  SIP_CARRIERS,
  SIP_TRUNK_DIRECTIONS,
  CALL_STATUSES,
  LIVE_CALL_STATUSES,
  type CallAuditActor,
  type CallAuditEvent,
  type CallChannel,
  type CallDirection,
  type CallEndReason,
  type CallProviderId,
  type CallSpeaker,
  type CallStatus,
} from '../../domain/call';
import { checkOneOf } from './columns';

/**
 * A credit hold as it is stored (a `CreditReservation` without its function). Opaque here: only
 * `lib/calls/phone-billing.ts` reads it, and this schema must not reach the code that charges.
 */
export type StoredCreditReservation = Readonly<Record<string, unknown>>;

export const calls = pgTable(
  'calls',
  {
    id: text().primaryKey(),
    /** An `agents` row. No foreign key, like the other agent runtime tables. */
    agentId: text().notNull(),
    /** The gemie's name when the call was placed. */
    agentName: text(),
    /** The person the gemie calls for, and on `app` the person it calls. */
    oxyUserId: text().notNull(),
    channel: text({ enum: CALL_CHANNELS as unknown as [string, ...string[]] })
      .$type<CallChannel>()
      .notNull(),
    direction: text({ enum: CALL_DIRECTIONS as unknown as [string, ...string[]] })
      .$type<CallDirection>()
      .notNull(),
    status: text({ enum: CALL_STATUSES as unknown as [string, ...string[]] })
      .$type<CallStatus>()
      .notNull(),
    endReason: text({
      enum: CALL_END_REASONS as unknown as [string, ...string[]],
    }).$type<CallEndReason>(),
    /** E.164 numbers on the phone channels; null on `app`. */
    toNumber: text(),
    fromNumber: text(),
    purpose: text(),
    /** A client-visible conversation id (`conversations.conversation_id`). */
    conversationId: text(),
    /** The `voice_calls` row of the session that answered it. */
    voiceCallId: text(),
    ringExpiresAt: timestamptz(),
    /** BCP 47: what the person on a phone call speaks. */
    language: text(),
    /** The product voice the person chose when approving. */
    voice: text({ enum: ['male', 'female'] }),
    proposalExpiresAt: timestamptz(),
    approvedAt: timestamptz(),
    /**
     * The telephony provider the call runs on (`lib/calls/providers`), fixed when it is proposed;
     * null on `app`. Every later step reads it from here, never from the current selection.
     */
    provider: text({
      enum: CALL_PROVIDERS as unknown as [string, ...string[]],
    }).$type<CallProviderId>(),
    /** The telephone provider's id of the placed call. */
    providerCallSid: text(),
    /** The provider's price for a minute of this call in USD, read when it was approved. */
    usdPerMinute: doublePrecision(),
    billing: jsonb().$type<StoredCreditReservation>(),
    billedAt: timestamptz(),
    creditsCharged: integer(),
    /** Seconds the provider counts as the line being up, once it says so. */
    billableSeconds: integer(),
    /** What the call cost Gemies at the carrier, in USD, once the provider says so. */
    providerCostUsd: doublePrecision(),
    answeredAt: timestamptz(),
    endedAt: timestamptz(),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (t) => [
    /** At most one ringing or active call per person. */
    uniqueIndex('calls_one_live_per_user')
      .on(t.oxyUserId)
      .where(
        sql`${t.status} in (${sql.raw(inList(LIVE_CALL_STATUSES))}) and ${t.direction} = 'outbound'`,
      ),
    index('calls_inbound_live_idx')
      .on(t.agentId, t.createdAt)
      .where(sql`${t.direction} = 'inbound'`),
    uniqueIndex('calls_provider_call_sid_key')
      .on(t.provider, t.providerCallSid)
      .where(sql`${t.providerCallSid} is not null`),
    index('calls_oxy_user_created_at_idx').on(t.oxyUserId, t.createdAt),
    index('calls_live_idx')
      .on(t.status, t.ringExpiresAt)
      .where(sql`${t.status} in (${sql.raw(inList(LIVE_CALL_STATUSES))})`),
    index('calls_proposed_idx').on(t.proposalExpiresAt).where(sql`${t.status} = 'proposed'`),
    index('calls_unbilled_idx')
      .on(t.endedAt)
      .where(sql`${t.billing} is not null and ${t.billedAt} is null`),
    checkOneOf('calls_channel_check', t.channel, CALL_CHANNELS),
    checkOneOf('calls_direction_check', t.direction, CALL_DIRECTIONS),
    checkOneOf('calls_status_check', t.status, CALL_STATUSES),
    checkOneOf('calls_end_reason_check', t.endReason, CALL_END_REASONS),
    checkOneOf('calls_provider_check', t.provider, CALL_PROVIDERS),
  ],
);

export const callTranscriptEntries = pgTable(
  'call_transcript_entries',
  {
    callId: text().notNull(),
    /** The message the words are stored under, so a retried write adds nothing. */
    id: text().notNull(),
    /** The order they were said in. */
    seq: integer().notNull(),
    speaker: text({ enum: CALL_SPEAKERS as unknown as [string, ...string[]] })
      .$type<CallSpeaker>()
      .notNull(),
    text: text().notNull(),
    createdAt: createdAt(),
  },
  (t) => [
    primaryKey({ columns: [t.callId, t.id] }),
    foreignKey({ columns: [t.callId], foreignColumns: [calls.id] }).onDelete('cascade'),
    checkOneOf('call_transcript_entries_speaker_check', t.speaker, CALL_SPEAKERS),
  ],
);

/**
 * The number a person verified as theirs to call from (Twilio Verified Outgoing Caller IDs), and
 * the one being verified. One of each per person; a number belongs to one person.
 */
export const callCallerIds = pgTable(
  'call_caller_ids',
  {
    oxyUserId: text().primaryKey(),
    /** E.164, verified. */
    phoneNumber: text(),
    /** The provider's id of the verified caller ID. */
    providerSid: text(),
    verifiedAt: timestamptz(),
    /** E.164, waiting for the code to be entered. */
    pendingNumber: text(),
    /** Names the pending verification in the provider's callback URL. */
    verificationId: text(),
    pendingExpiresAt: timestamptz(),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (t) => [
    uniqueIndex('call_caller_ids_phone_number_key').on(t.phoneNumber),
    uniqueIndex('call_caller_ids_pending_number_key').on(t.pendingNumber),
    uniqueIndex('call_caller_ids_verification_id_key').on(t.verificationId),
  ],
);

/**
 * Who did what with a phone call or a number verification. Append-only, with no foreign key: it
 * outlives the call, its conversation and its gemie.
 */
export const callAuditEvents = pgTable(
  'call_audit_events',
  {
    id: generatedId(),
    oxyUserId: text().notNull(),
    callId: text(),
    agentId: text(),
    actor: text({ enum: CALL_AUDIT_ACTORS as unknown as [string, ...string[]] })
      .$type<CallAuditActor>()
      .notNull(),
    event: text({ enum: CALL_AUDIT_EVENTS as unknown as [string, ...string[]] })
      .$type<CallAuditEvent>()
      .notNull(),
    toNumber: text(),
    fromNumber: text(),
    purpose: text(),
    durationSeconds: integer(),
    /** The telephone provider's list price for it, in USD. */
    priceUsd: doublePrecision(),
    credits: integer(),
    /** A refusal code, a provider status or an end reason. */
    detail: text(),
    createdAt: createdAt(),
  },
  (t) => [
    index('call_audit_events_person_idx').on(t.oxyUserId, t.createdAt),
    index('call_audit_events_call_idx').on(t.callId),
    index('call_audit_events_number_idx').on(t.event, t.toNumber, t.createdAt),
    checkOneOf('call_audit_events_actor_check', t.actor, CALL_AUDIT_ACTORS),
    checkOneOf('call_audit_events_event_check', t.event, CALL_AUDIT_EVENTS),
  ],
);

/**
 * The telephone number a gemie has of its own: at most one each (docs/calls-api.md, "A gemie's own
 * number"). Nothing reads or writes it yet: the channel is switched off, and a number is only ever
 * bought by hand, with approval.
 */
export const gemieCallNumbers = pgTable(
  'gemie_call_numbers',
  {
    /** An `agents` row. */
    agentId: text().primaryKey(),
    /** E.164. */
    phoneNumber: text().notNull(),
    /** The telephone provider's id of the number. */
    providerSid: text().notNull(),
    /**
     * The provider this number's calls run on, when it is not the country's or the default
     * (`lib/calls/providers/selection.ts`). Null: the country's, else LiveKit.
     */
    provider: text({
      enum: CALL_PROVIDERS as unknown as [string, ...string[]],
    }).$type<CallProviderId>(),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (t) => [
    uniqueIndex('gemie_call_numbers_phone_number_key').on(t.phoneNumber),
    checkOneOf('gemie_call_numbers_provider_check', t.provider, CALL_PROVIDERS),
  ],
);

/**
 * Which countries paid telephone calls are switched on for, and on which provider
 * (docs/calls-api.md, "Switching a country on"). A country with no row, or `pstn_enabled = false`,
 * has no phone calls for anybody, in either direction: the code, the metering and the top-ups are
 * ready, and turning a country on is a change to this row. Never configuration, never code.
 */
export const callCountries = pgTable(
  'call_countries',
  {
    /** ISO 3166-1 alpha-2, upper case. */
    country: text().primaryKey(),
    pstnEnabled: boolean().notNull().default(false),
    /** The provider this country's calls prefer; null: the default (LiveKit). */
    provider: text({
      enum: CALL_PROVIDERS as unknown as [string, ...string[]],
    }).$type<CallProviderId>(),
    /** Why it is as it is, for whoever flips it. */
    notes: text(),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (t) => [checkOneOf('call_countries_provider_check', t.provider, CALL_PROVIDERS)],
);

/**
 * A LiveKit SIP trunk and the carrier behind it: data, not environment (docs/calls-api.md,
 * "Wiring a carrier into LiveKit"). The routing lookup reads these rows: a call's country and
 * destination type pick the enabled outbound trunk with the lowest priority that serves them, and
 * the next one when a trunk is not there. NOTHING is seeded: with no enabled row there is no LiveKit
 * route and the provider answers `not_configured`.
 */
export const sipTrunks = pgTable(
  'sip_trunks',
  {
    id: generatedId(),
    /** The telephony provider this trunk belongs to. Only `livekit` has trunks. */
    provider: text({ enum: ['livekit'] })
      .notNull()
      .default('livekit'),
    /** The carrier behind it, for routing and for cost. */
    carrier: text({ enum: SIP_CARRIERS as unknown as [string, ...string[]] })
      .$type<(typeof SIP_CARRIERS)[number]>()
      .notNull(),
    direction: text({ enum: SIP_TRUNK_DIRECTIONS as unknown as [string, ...string[]] })
      .$type<(typeof SIP_TRUNK_DIRECTIONS)[number]>()
      .notNull(),
    /** LiveKit's id for the trunk (`ST_…`). */
    livekitTrunkId: text().notNull(),
    /** ISO country codes it serves; empty: any. */
    countries: text().array().notNull().default(sql`'{}'::text[]`),
    /** `landline`, `mobile`; empty: both. Inbound is never a destination type of an outbound trunk. */
    destinationTypes: text().array().notNull().default(sql`'{}'::text[]`),
    /** E.164 numbers this trunk presents as the caller (outbound) or receives (inbound). */
    numbers: text().array().notNull().default(sql`'{}'::text[]`),
    /** Lowest first. */
    priority: integer().notNull().default(100),
    /** Off until somebody turns it on. */
    enabled: boolean().notNull().default(false),
    /** The carrier's price for a minute on this trunk, USD, when it is known. */
    carrierUsdPerMinute: doublePrecision(),
    notes: text(),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (t) => [
    uniqueIndex('sip_trunks_livekit_trunk_id_key').on(t.livekitTrunkId),
    index('sip_trunks_route_idx').on(t.direction, t.priority).where(sql`${t.enabled}`),
    checkOneOf('sip_trunks_carrier_check', t.carrier, SIP_CARRIERS),
    checkOneOf('sip_trunks_direction_check', t.direction, SIP_TRUNK_DIRECTIONS),
  ],
);

/**
 * The LiveKit dispatch rule that puts an inbound call in a room of its own, one room per call.
 * Its rule is `individual` with this prefix; nothing here routes a call to anybody but that room.
 */
export const sipDispatchRules = pgTable(
  'sip_dispatch_rules',
  {
    /** LiveKit's id for the rule (`SDR_…`). */
    livekitDispatchRuleId: text().primaryKey(),
    /** What the rule's rooms are named after: `<prefix><random>`. */
    roomPrefix: text().notNull(),
    enabled: boolean().notNull().default(false),
    notes: text(),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (t) => [uniqueIndex('sip_dispatch_rules_room_prefix_key').on(t.roomPrefix)],
);
