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
