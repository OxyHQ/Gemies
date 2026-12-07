/**
 * A gemie's calls, as a client sees them (Gemies `docs/calls-api.md`).
 *
 * The server's copy is `packages/api/src/domain/call.ts`; the SDK does not depend on the API
 * package, so the shapes are restated here and `call-contract.test.ts` holds the two equal.
 *
 * Pure data: no React, no socket. A ringing call arrives as a `call` frame on the realtime
 * connection (`@gemies/sdk/realtime`) and is listed by `GET /calls?live=true`; it is answered by
 * opening the voice session with its id (`useVoiceRoom({ callId, conversationId, agentId })`).
 */

export const CALL_CHANNELS = ['app', 'phone', 'own_number'] as const;
export type CallChannel = (typeof CALL_CHANNELS)[number];

export const CALL_DIRECTIONS = ['outbound', 'inbound'] as const;
export type CallDirection = (typeof CALL_DIRECTIONS)[number];

export const CALL_STATUSES = [
  'proposed',
  'ringing',
  'active',
  'ended',
  'failed',
  'declined',
  'missed',
  'expired',
] as const;
export type CallStatus = (typeof CALL_STATUSES)[number];

export const CALL_END_REASONS = [
  'gemie_hangup',
  'conversation_ended',
  'user_hangup',
  'remote_hangup',
  'declined',
  'busy',
  'missed',
  'cancelled',
  'expired',
  'max_duration',
  'idle_timeout',
  'credits_exhausted',
  'moved_elsewhere',
  'server_shutdown',
  'error',
] as const;
export type CallEndReason = (typeof CALL_END_REASONS)[number];

export const CALL_PROVIDERS = ['livekit', 'twilio'] as const;
export type CallProvider = (typeof CALL_PROVIDERS)[number];

export const CALL_SPEAKERS = ['gemie', 'user', 'third_party'] as const;
export type CallSpeaker = (typeof CALL_SPEAKERS)[number];

export const CALL_ERROR_CODES = [
  'invalid_request',
  'not_found',
  'not_ringing',
  'not_live',
  'not_pending',
  'call_in_progress',
  'rate_limited',
  'voice_plan_required',
  'not_configured',
  'not_enabled',
  'caller_id_required',
  'number_not_allowed',
  'number_unavailable',
  'credits_exhausted',
  'provider_error',
  'pstn_not_enabled',
  'rate_not_available',
  'phone_credit_required',
  'phone_spend_cap_reached',
  'emergency_number_not_supported',
  'consent_required',
] as const;
export type CallErrorCode = (typeof CALL_ERROR_CODES)[number];

export const CALL_EVENTS = [
  'call.proposed',
  'call.ringing',
  'call.accepted',
  'call.declined',
  'call.missed',
  'call.ended',
  'call.failed',
  'call.expired',
] as const;
export type CallEventName = (typeof CALL_EVENTS)[number];

/** A call, as `GET /calls` and the `call` realtime frame carry it. */
export interface CallWire {
  readonly id: string;
  readonly channel: CallChannel;
  readonly direction: CallDirection;
  readonly status: CallStatus;
  readonly endReason: CallEndReason | null;
  /** The telephony provider a phone call runs on; `null` on `app`. */
  readonly provider: CallProvider | null;
  /** The gemie; `null` is Alia. */
  readonly agentId: string | null;
  readonly agentName: string | null;
  readonly conversationId: string | null;
  readonly purpose: string | null;
  readonly to: string | null;
  readonly from: string | null;
  readonly createdAt: string;
  /** When a `proposed` call becomes `expired`. */
  readonly proposalExpiresAt: string | null;
  readonly ringExpiresAt: string | null;
  readonly answeredAt: string | null;
  readonly endedAt: string | null;
  readonly durationSeconds: number | null;
}

export interface CallTranscriptEntry {
  readonly id: string;
  readonly speaker: CallSpeaker;
  readonly text: string;
  readonly ts: string;
}

/** The `data` of a `call` realtime frame. */
export interface CallEventData {
  readonly event: CallEventName;
  readonly call: CallWire;
}

/** The body of a refused `/calls` request. */
export interface CallErrorBody {
  readonly error: { readonly code: CallErrorCode; readonly message: string };
}

/** `GET /calls/channels`. */
export interface CallChannelsState {
  readonly app: { readonly status: 'available' };
  readonly phone: {
    readonly status: 'available' | 'caller_id_required' | 'not_configured';
    readonly phoneNumber: string | null;
  };
  readonly own_number: { readonly status: 'available' | 'not_configured' };
}

/** `GET /calls/caller-id`'s `callerId`: the number the person calls from. */
export interface CallerIdState {
  readonly configured: boolean;
  readonly phoneNumber: string | null;
  readonly pendingPhoneNumber: string | null;
  readonly pendingExpiresAt: string | null;
}

/**
 * `POST /calls/caller-id { phoneNumber }`: the provider rings the number, and whoever answers types
 * `validationCode` on its keypad. Show the code.
 */
export interface StartedCallerIdVerification {
  readonly validationCode: string;
  readonly phoneNumber: string;
  readonly expiresAt: string;
}

/* ------------------------------- a gemie's phone ------------------------------- */

export const GEMIE_PHONE_LINE_STATUSES = ['none', 'active', 'paused', 'cancelled'] as const;
export type GemiePhoneLineStatus = (typeof GEMIE_PHONE_LINE_STATUSES)[number];

export interface GemiePhoneRate {
  /** ISO country of the other end. */
  readonly country: string;
  readonly destinationType: 'landline' | 'mobile' | 'inbound';
  /** VAT included, in euros. */
  readonly eurPerMinute: number;
}

export interface GemiePhoneLedgerEntry {
  readonly id: string;
  readonly kind: 'top_up' | 'usage' | 'line_fee' | 'allowance';
  /** Credits added (positive) or spent (negative). */
  readonly credits: number;
  readonly description: string;
  readonly at: string;
}

/**
 * `GET /calls/phone/:gemieId`: a gemie's phone as its owner reads it. The line, the "Gemie phone
 * credit", what the plan includes each month, and the owner's own monthly limit.
 */
export interface GemiePhoneState {
  readonly gemieId: string;
  readonly line: {
    readonly phoneNumber: string | null;
    readonly status: GemiePhoneLineStatus;
    readonly paidThrough: string | null;
    /** VAT included, in euros a month; null when no price is set. */
    readonly monthlyFeeEur: number | null;
    readonly feeWaivedByPlan: boolean;
  };
  readonly credit: { readonly credits: number; readonly held: number };
  readonly allowance: {
    /** A fixed number of minutes a month; 0 when the plan includes none. */
    readonly includedMinutes: number;
    readonly usedMinutes: number;
    readonly remainingMinutes: number;
    readonly resetsAt: string;
  };
  readonly spendCap: {
    /** The owner's monthly limit on what this gemie's phone draws from its credit; null: none. */
    readonly monthlyCapCredits: number | null;
    readonly spentCredits: number;
  };
  readonly rates: readonly GemiePhoneRate[];
  /** Always false: show `notice` where a phone is set up. */
  readonly emergencyCalls: { readonly supported: false; readonly notice: string };
  readonly ledger: readonly GemiePhoneLedgerEntry[];
}

/* ------------------------------ who may call a gemie ------------------------------ */

export const PHONE_ACCESS_MODES = ['owner_only', 'public', 'mixed'] as const;
export type PhoneAccessMode = (typeof PHONE_ACCESS_MODES)[number];

/** What a memory item may be said to on a phone line, set by its owner. */
export const PHONE_VISIBILITIES = ['shareable', 'private', 'never_by_phone'] as const;
export type PhoneVisibility = (typeof PHONE_VISIBILITIES)[number];

/** One level of the policy; `null` is "ask the level above": gemie, then its group, then the owner. */
export interface PhonePolicyLevelState {
  readonly accessMode: PhoneAccessMode | null;
  readonly trustedNumbersEnabled: boolean | null;
  readonly perCallerMemory: boolean | null;
  readonly recording: 'off' | 'on' | null;
  readonly trustedAcknowledgedAt: string | null;
  readonly trustedNoticeVersion: string | null;
}

/**
 * `GET /calls/phone/:gemieId/access`. A caller ID authenticates nobody: a call is cleared in full only
 * from a trusted number (proved with a texted code in the app) AND with the carrier's attestation A.
 * Show `notice.text` and send `notice.version` back as `acknowledgedNoticeVersion` to turn trusted
 * numbers on.
 */
export interface PhoneAccessState {
  readonly gemieId: string;
  readonly policy: {
    readonly accessMode: PhoneAccessMode;
    readonly trustedNumbersEnabled: boolean;
    readonly perCallerMemory: boolean;
    readonly recording: 'off' | 'on';
  };
  readonly levels: {
    readonly gemie: PhonePolicyLevelState | null;
    readonly group: PhonePolicyLevelState | null;
    readonly owner: PhonePolicyLevelState | null;
  };
  readonly notice: { readonly version: string; readonly text: string };
  readonly trustedNumbers: ReadonlyArray<{
    readonly id: string;
    readonly phoneNumber: string;
    readonly appliesTo: 'this_gemie' | 'all_gemies';
    readonly verifiedAt: string;
  }>;
  readonly recentUnlocks: ReadonlyArray<{
    readonly id: string;
    readonly callId: string;
    readonly callerNumber: string | null;
    readonly attestation: string;
    readonly outcome: 'full' | 'public';
    readonly reason: string;
    /** The owner said "not me" (`POST /calls/phone-unlocks/:id/revoke`). */
    readonly flagged: boolean;
    readonly at: string;
  }>;
}

/** `PUT /calls/phone/:gemieId/access`, `/calls/phone-defaults` and `/calls/phone-groups/:groupId`. */
export interface PhoneAccessChange {
  readonly accessMode?: PhoneAccessMode | null;
  readonly trustedNumbersEnabled?: boolean | null;
  readonly acknowledgedNoticeVersion?: string;
  readonly perCallerMemory?: boolean | null;
  /** Only `off`: nothing records audio. */
  readonly recording?: 'off' | null;
}

/** `GET /calls/phone/:gemieId/memory`. */
export interface PhoneMemoryVisibilityItem {
  readonly id: string;
  readonly content: string;
  readonly sensitivity: string | null;
  readonly visibility: PhoneVisibility;
}

/* ------------------------------- consent to be called ------------------------------- */

export const CALL_CONSENT_SOURCES = ['inbound_call', 'app_confirm'] as const;
export type CallConsentSource = (typeof CALL_CONSENT_SOURCES)[number];

/**
 * A number's opt-in to being called by one gemie (`GET /calls/consents`, `/calls/consents/mine`).
 * In a country that requires it (the United States), a gemie may only call a number that has one;
 * only the recipient creates it, and anybody named in it can end it with `DELETE /calls/consents/:id`.
 */
export interface CallConsent {
  readonly id: string;
  readonly destinationNumber: string;
  readonly gemieId: string;
  readonly source: CallConsentSource;
  readonly grantedAt: string;
  readonly revokedAt: string | null;
  readonly revokedReason: string | null;
}
