/**
 * The calls gemies place and receive (docs/calls-api.md): one row per call, and what was said in it.
 *
 * `voice_calls` is a different thing: the person's live voice SESSION. A gemie's call that is
 * answered in the app runs on one, named by `voice_call_id`.
 */

import { sql } from 'drizzle-orm';
import {
  bigint,
  boolean,
  check,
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
    /**
     * What the carrier vouched for about the caller's number on an inbound call (STIR/SHAKEN):
     * `A`, `B`, `C`, or `none`. Only `A` ever unlocks anything (`lib/calls/inbound-elevation.ts`).
     */
    callerAttestation: text(),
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
    /**
     * `active`: it answers and calls. `fee_failed`: the monthly line fee could not be taken and the
     * number is flagged, so it neither calls nor answers until it is paid. `cancelled`: the owner
     * cancelled the line and it stops renewing. Nothing here releases a number at a carrier.
     */
    lineStatus: text({ enum: ['active', 'fee_failed', 'cancelled'] })
      .notNull()
      .default('active'),
    /** The line is paid for until this instant; the renewal job charges the next month at it. */
    linePaidThrough: timestamptz(),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (t) => [
    check(
      'gemie_call_numbers_line_status_check',
      sql`${t.lineStatus} in ('active', 'fee_failed', 'cancelled')`,
    ),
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
    /**
     * Calling a number in this country needs that number's own opt-in to calls from THAT gemie
     * (`call_consents`), because the law treats an AI voice as an artificial voice (the US: TCPA, FCC
     * 2024). It holds whether or not `pstn_enabled` is on: switching a country on never bypasses it.
     */
    requiresOutboundConsent: boolean().notNull().default(false),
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

/* ------------------------- paying for a gemie's phone ------------------------- */

/**
 * What a minute of a gemie's phone, or a month of its line, is sold for and what it costs
 * (docs/calls-api.md, "Paying for a gemie's phone"). A rate is never edited: a change is a new row
 * with a later `effective_from`, so what a person agreed to stays on the record, and a change to a
 * price people already pay takes effect 30 days after it is written (`lib/calls/rates-admin.ts`).
 *
 * Retail is EUR, VAT-included, in micro-euros; the three costs are USD micro-dollars. The margin
 * guard compares the retail price NET of VAT to the cost in EUR (`domain/phone-billing.ts`).
 */
export const callRates = pgTable(
  'call_rates',
  {
    id: generatedId(),
    /** `usage`: per minute. `line_fee`: per month. */
    kind: text({ enum: ['usage', 'line_fee'] }).notNull(),
    provider: text({ enum: CALL_PROVIDERS as unknown as [string, ...string[]] })
      .$type<CallProviderId>()
      .notNull(),
    /** The carrier behind the route, for the record and for cost. */
    carrier: text(),
    /** ISO country: where the destination (usage) or the number (line fee) is. */
    country: text().notNull(),
    /** `landline`, `mobile`, `inbound`; null on a line fee. */
    destinationType: text({ enum: ['landline', 'mobile', 'inbound'] }),
    retailEurMicros: bigint({ mode: 'number' }).notNull(),
    costPlatformUsdMicros: integer().notNull().default(0),
    costVoiceModelUsdMicros: integer().notNull().default(0),
    costCarrierUsdMicros: integer().notNull().default(0),
    /** `proposal`: a placeholder awaiting Nate's price. `active`: a price he set. */
    status: text({ enum: ['proposal', 'active'] })
      .notNull()
      .default('proposal'),
    effectiveFrom: timestamptz().notNull(),
    notes: text(),
    createdAt: createdAt(),
  },
  (t) => [
    uniqueIndex('call_rates_version_key').on(
      t.kind,
      t.provider,
      t.country,
      sql`coalesce(${t.destinationType}, '')`,
      t.effectiveFrom,
    ),
    index('call_rates_lookup_idx').on(
      t.kind,
      t.provider,
      t.country,
      t.destinationType,
      t.effectiveFrom,
    ),
    check('call_rates_kind_check', sql`${t.kind} in ('usage', 'line_fee')`),
    check('call_rates_status_check', sql`${t.status} in ('proposal', 'active')`),
    check(
      'call_rates_destination_check',
      sql`(${t.kind} = 'line_fee' and ${t.destinationType} is null) or (${t.kind} = 'usage' and ${t.destinationType} in ('landline', 'mobile', 'inbound'))`,
    ),
    check('call_rates_positive_check', sql`${t.retailEurMicros} > 0`),
  ],
);

/** VAT per country, as a fraction. Only the margin guard reads it: the checkout charges the tax. */
export const callVatRates = pgTable('call_vat_rates', {
  country: text().primaryKey(),
  rate: doublePrecision().notNull(),
  notes: text(),
  updatedAt: updatedAt(),
});

/** Exchange rates, as data, updated by hand: nothing here reads a live rate. */
export const callFxRates = pgTable(
  'call_fx_rates',
  {
    base: text().notNull(),
    quote: text().notNull(),
    /** `quote` per one `base`. */
    rate: doublePrecision().notNull(),
    notes: text(),
    updatedAt: updatedAt(),
  },
  (t) => [primaryKey({ columns: [t.base, t.quote] })],
);

/** Small settings of the phone feature, by key (`min_margin`). */
export const callSettings = pgTable('call_settings', {
  key: text().primaryKey(),
  value: jsonb().notNull(),
  notes: text(),
  updatedAt: updatedAt(),
});

/** Numbers Gemie phone never dials, by country: digits only, without a country code. */
export const emergencyNumbers = pgTable(
  'emergency_numbers',
  {
    /** ISO country, or `*` for every country. */
    country: text().notNull(),
    digits: text().notNull(),
    notes: text(),
  },
  (t) => [primaryKey({ columns: [t.country, t.digits] })],
);

/** The mutex and the settings of one gemie's phone: one row per gemie, locked by every ledger write. */
export const gemiePhoneAccounts = pgTable('gemie_phone_accounts', {
  agentId: text().primaryKey(),
  ownerOxyUserId: text().notNull(),
  /** The owner's monthly limit on what this gemie's phone draws from its credit; null: none. */
  spendCapCredits: integer(),
  createdAt: createdAt(),
  updatedAt: updatedAt(),
});

/**
 * One top-up of a gemie's phone credit: a credit-pack order bought for this gemie. Consumed oldest
 * first, at the price it was bought at.
 */
export const gemiePhoneLots = pgTable(
  'gemie_phone_lots',
  {
    id: generatedId(),
    agentId: text().notNull(),
    ownerOxyUserId: text().notNull(),
    /** The credit-pack order that bought it: one lot per order. */
    orderId: text().notNull(),
    credits: integer().notNull(),
    remaining: integer().notNull(),
    /** What a credit of it is worth, in micro-euros, VAT-included, from the pack's price. */
    microsPerCredit: integer().notNull(),
    amountMinorUnits: bigint({ mode: 'number' }).notNull(),
    currency: text().notNull().default('eur'),
    /** The rates that applied when it was bought, as the buyer saw them. */
    ratesSnapshot: jsonb().notNull(),
    purchasedAt: timestamptz().notNull(),
    createdAt: createdAt(),
  },
  (t) => [
    uniqueIndex('gemie_phone_lots_order_key').on(t.orderId),
    index('gemie_phone_lots_agent_idx').on(t.agentId, t.purchasedAt),
    check(
      'gemie_phone_lots_remaining_check',
      sql`${t.remaining} >= 0 and ${t.remaining} <= ${t.credits}`,
    ),
  ],
);

/** What a call (or a line fee) has set aside: allowance seconds, and credits from lots. */
export const gemiePhoneHolds = pgTable(
  'gemie_phone_holds',
  {
    id: text().primaryKey(),
    agentId: text().notNull(),
    /** The call it is for. One hold per call. */
    callId: text().notNull(),
    status: text({ enum: ['held', 'settled', 'released'] }).notNull(),
    /** Seconds of the plan's allowance set aside, and the period they were taken in. */
    allowanceSeconds: integer().notNull().default(0),
    periodStart: timestamptz().notNull(),
    /** Total credits set aside across lots. */
    creditsHeld: integer().notNull().default(0),
    createdAt: createdAt(),
    settledAt: timestamptz(),
  },
  (t) => [
    uniqueIndex('gemie_phone_holds_call_key').on(t.callId),
    index('gemie_phone_holds_open_idx').on(t.createdAt).where(sql`${t.status} = 'held'`),
    check('gemie_phone_holds_status_check', sql`${t.status} in ('held', 'settled', 'released')`),
  ],
);

export const gemiePhoneHoldLots = pgTable(
  'gemie_phone_hold_lots',
  {
    holdId: text().notNull(),
    lotId: text().notNull(),
    credits: integer().notNull(),
  },
  (t) => [
    primaryKey({ columns: [t.holdId, t.lotId] }),
    check('gemie_phone_hold_lots_credits_check', sql`${t.credits} >= 0`),
  ],
);

/** Every movement of a gemie's phone credit, append-only. `dedup_key` makes a replay a no-op. */
export const gemiePhoneLedger = pgTable(
  'gemie_phone_ledger',
  {
    id: generatedId(),
    agentId: text().notNull(),
    ownerOxyUserId: text().notNull(),
    kind: text({ enum: ['top_up', 'usage', 'line_fee', 'allowance'] }).notNull(),
    /** Credits added (positive) or spent (negative). */
    credits: integer().notNull(),
    lotId: text(),
    callId: text(),
    seconds: integer(),
    eurMicros: bigint({ mode: 'number' }),
    /** What the owner reads: "Gemie phone credit", "Gemie phone usage", "Gemie phone line (monthly)". */
    description: text().notNull(),
    dedupKey: text().notNull(),
    createdAt: createdAt(),
  },
  (t) => [
    uniqueIndex('gemie_phone_ledger_dedup_key').on(t.dedupKey),
    index('gemie_phone_ledger_agent_idx').on(t.agentId, t.createdAt),
    check(
      'gemie_phone_ledger_kind_check',
      sql`${t.kind} in ('top_up', 'usage', 'line_fee', 'allowance')`,
    ),
  ],
);

/** What a gemie's phone used in one calendar month (UTC): allowance seconds and credits spent. */
export const gemiePhonePeriods = pgTable(
  'gemie_phone_periods',
  {
    agentId: text().notNull(),
    periodStart: timestamptz().notNull(),
    allowanceSecondsUsed: integer().notNull().default(0),
    creditsSpent: integer().notNull().default(0),
  },
  (t) => [
    primaryKey({ columns: [t.agentId, t.periodStart] }),
    check(
      'gemie_phone_periods_check',
      sql`${t.allowanceSecondsUsed} >= 0 and ${t.creditsSpent} >= 0`,
    ),
  ],
);

/* ------------------------- who is calling, and what they may hear ------------------------- */

/**
 * What a gemie's phone does with callers, at three levels that inherit downwards: the gemie, its
 * group (its space) and its owner's defaults. A column left null is "ask the next level up".
 */
export const phonePolicies = pgTable(
  'phone_policies',
  {
    scopeKind: text({ enum: ['gemie', 'group', 'owner'] }).notNull(),
    /** The gemie's id, the space's id, or the owner's account id. */
    scopeId: text().notNull(),
    ownerOxyUserId: text().notNull(),
    accessMode: text({ enum: ['owner_only', 'public', 'mixed'] }),
    trustedNumbersEnabled: boolean(),
    /** When the owner acknowledged that caller numbers can be spoofed, and which wording. */
    trustedAcknowledgedAt: timestamptz(),
    trustedNoticeVersion: text(),
    perCallerMemory: boolean(),
    recording: text({ enum: ['off', 'on'] }),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (t) => [
    primaryKey({ columns: [t.scopeKind, t.scopeId] }),
    index('phone_policies_owner_idx').on(t.ownerOxyUserId),
    check('phone_policies_scope_check', sql`${t.scopeKind} in ('gemie', 'group', 'owner')`),
    check(
      'phone_policies_mode_check',
      sql`${t.accessMode} is null or ${t.accessMode} in ('owner_only', 'public', 'mixed')`,
    ),
    check(
      'phone_policies_recording_check',
      sql`${t.recording} is null or ${t.recording} in ('off', 'on')`,
    ),
  ],
);

/** A number its owner proved they hold (an SMS code entered in the app). Null `agent_id`: every gemie of the owner. */
export const phoneTrustedNumbers = pgTable(
  'phone_trusted_numbers',
  {
    id: generatedId(),
    ownerOxyUserId: text().notNull(),
    agentId: text(),
    phoneNumber: text().notNull(),
    verifiedAt: timestamptz().notNull(),
    revokedAt: timestamptz(),
    revokedReason: text(),
    createdAt: createdAt(),
  },
  (t) => [
    uniqueIndex('phone_trusted_numbers_active_key')
      .on(t.ownerOxyUserId, sql`coalesce(${t.agentId}, '')`, t.phoneNumber)
      .where(sql`${t.revokedAt} is null`),
    index('phone_trusted_numbers_number_idx').on(t.phoneNumber).where(sql`${t.revokedAt} is null`),
  ],
);

/** A one-time code sent to a number: to trust it, or to let a caller hear what is stored about them. */
export const phoneChallenges = pgTable(
  'phone_challenges',
  {
    id: generatedId(),
    purpose: text({ enum: ['trusted_number', 'caller_check', 'consent'] }).notNull(),
    ownerOxyUserId: text().notNull(),
    agentId: text(),
    callId: text(),
    phoneNumber: text().notNull(),
    /** Never the code: a salted scrypt hash of it. */
    codeHash: text().notNull(),
    salt: text().notNull(),
    expiresAt: timestamptz().notNull(),
    attempts: integer().notNull().default(0),
    consumedAt: timestamptz(),
    createdAt: createdAt(),
  },
  (t) => [
    index('phone_challenges_number_idx').on(t.phoneNumber, t.createdAt),
    index('phone_challenges_owner_idx').on(t.ownerOxyUserId, t.createdAt),
    index('phone_challenges_call_idx').on(t.callId).where(sql`${t.callId} is not null`),
    check(
      'phone_challenges_purpose_check',
      sql`${t.purpose} in ('trusted_number', 'caller_check', 'consent')`,
    ),
  ],
);

/** Every decision to give an inbound call the gemie's private side, or not to. Append-only. */
export const phoneUnlocks = pgTable(
  'phone_unlocks',
  {
    id: generatedId(),
    callId: text().notNull(),
    agentId: text().notNull(),
    dataControllerOwnerId: text().notNull(),
    callerNumber: text(),
    attestation: text().notNull(),
    /** `full`: the private side was opened. `public`: it was not, and `reason` says why. */
    outcome: text({ enum: ['full', 'public'] }).notNull(),
    reason: text().notNull(),
    /** The owner said "not me": the number was removed and this is flagged. */
    flaggedAt: timestamptz(),
    createdAt: createdAt(),
  },
  (t) => [
    uniqueIndex('phone_unlocks_call_key').on(t.callId),
    index('phone_unlocks_owner_idx').on(t.dataControllerOwnerId, t.createdAt),
    check('phone_unlocks_outcome_check', sql`${t.outcome} in ('full', 'public')`),
  ],
);

/**
 * What a gemie keeps about a CALLER, in their own words (per-caller memory, a switch per gemie).
 * Personal data of a person who is not the owner: the owner is the data controller and Oxy the
 * processor, so each row names the owner (`data_controller_owner_id`) and can be exported and deleted
 * by them. `topic`/`preference` personalise; the other kinds are personal data and are read back to a
 * caller only once they have proved they hold the number (an SMS code during the call).
 */
export const phoneCallerRecords = pgTable(
  'phone_caller_records',
  {
    id: generatedId(),
    agentId: text().notNull(),
    dataControllerOwnerId: text().notNull(),
    groupId: text(),
    callerNumber: text().notNull(),
    kind: text({
      enum: ['topic', 'preference', 'name', 'order', 'address', 'appointment', 'contact'],
    }).notNull(),
    content: text().notNull(),
    callId: text(),
    createdAt: createdAt(),
  },
  (t) => [
    index('phone_caller_records_caller_idx').on(t.agentId, t.callerNumber, t.createdAt),
    index('phone_caller_records_owner_idx').on(t.dataControllerOwnerId),
    check(
      'phone_caller_records_kind_check',
      sql`${t.kind} in ('topic', 'preference', 'name', 'order', 'address', 'appointment', 'contact')`,
    ),
  ],
);

/** A message a caller left for the owner. Same ownership as caller records. */
export const phoneMessages = pgTable(
  'phone_messages',
  {
    id: generatedId(),
    agentId: text().notNull(),
    dataControllerOwnerId: text().notNull(),
    groupId: text(),
    callerNumber: text(),
    callerName: text(),
    text: text().notNull(),
    callId: text(),
    readAt: timestamptz(),
    createdAt: createdAt(),
  },
  (t) => [
    index('phone_messages_owner_idx').on(t.dataControllerOwnerId, t.createdAt),
    index('phone_messages_agent_idx').on(t.agentId, t.createdAt),
  ],
);

/**
 * A number's opt-in to being called by one gemie (docs/calls-api.md, "Consent to be called"). Scope:
 * **one number, one gemie.** A number that agreed to hear from one gemie has agreed to nothing about
 * another, so each row names the gemie and its owner (the data controller). Only the recipient can
 * create one (`source`): they called the gemie first, or they confirmed in the signed-in app with
 * a number they proved they hold. Nobody grants it for somebody else. Revoking is immediate and final
 * for that row; a new opt-in is a new row, and the old ones stay as the record.
 */
export const callConsents = pgTable(
  'call_consents',
  {
    id: generatedId(),
    /** E.164: the number that agreed to be called. */
    destinationNumber: text().notNull(),
    agentId: text().notNull(),
    ownerOxyUserId: text().notNull(),
    source: text({ enum: ['inbound_call', 'app_confirm'] }).notNull(),
    grantedAt: timestamptz().notNull(),
    /** How it was given: the inbound call's id, or the account that confirmed and how it proved the number. */
    evidence: jsonb().notNull(),
    revokedAt: timestamptz(),
    revokedReason: text(),
    createdAt: createdAt(),
  },
  (t) => [
    uniqueIndex('call_consents_active_key')
      .on(t.destinationNumber, t.agentId)
      .where(sql`${t.revokedAt} is null`),
    index('call_consents_number_idx').on(t.destinationNumber),
    index('call_consents_owner_idx').on(t.ownerOxyUserId, t.createdAt),
    check('call_consents_source_check', sql`${t.source} in ('inbound_call', 'app_confirm')`),
  ],
);
