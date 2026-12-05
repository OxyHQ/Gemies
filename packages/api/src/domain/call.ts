/**
 * A gemie's calls (docs/calls-api.md): the vocabulary every layer shares, the state machine and the
 * shapes a client receives.
 *
 * Pure data and pure functions: the database's CHECKs, the `calls` tool, the REST routes and the
 * realtime frames all read it, and `@gemies/sdk`'s `calls.ts` is the client's copy of the wire
 * (`call-contract.test.ts` holds the two equal).
 */

/** Where a call goes. `app`: inside the Gemies app. `phone`: a phone number. `own_number`: from the gemie's own number. */
export const CALL_CHANNELS = ['app', 'phone', 'own_number'] as const;
export type CallChannel = (typeof CALL_CHANNELS)[number];

/**
 * The telephony providers a phone call can run on (docs/calls-api.md, "Providers"). LiveKit SIP is
 * the default; Twilio is the same interface behind a different transport. Telnyx, Plivo and Vonage
 * are carriers a LiveKit SIP trunk connects to, not providers of their own (`sip_trunks`).
 */
export const CALL_PROVIDERS = ['livekit', 'twilio'] as const;
export type CallProviderId = (typeof CALL_PROVIDERS)[number];

/** The provider a phone call runs on unless a number or a country says otherwise. */
export const DEFAULT_CALL_PROVIDER: CallProviderId = 'livekit';

/** The carriers a SIP trunk reaches. Data, not code: a new carrier is a row. */
export const SIP_CARRIERS = ['telnyx', 'plivo', 'vonage', 'twilio', 'other'] as const;
export type SipCarrier = (typeof SIP_CARRIERS)[number];

export const SIP_TRUNK_DIRECTIONS = ['inbound', 'outbound', 'both'] as const;
export type SipTrunkDirection = (typeof SIP_TRUNK_DIRECTIONS)[number];

/** What a destination number is, as a rate and a route are keyed. `inbound` is a call to a gemie. */
export const DESTINATION_TYPES = ['landline', 'mobile', 'inbound'] as const;
export type DestinationType = (typeof DESTINATION_TYPES)[number];

/** The channels that are a telephone line: both end in the telephone network. */
export const PHONE_CHANNELS = ['phone', 'own_number'] as const satisfies readonly CallChannel[];
export const isPhoneChannel = (channel: CallChannel): boolean =>
  (PHONE_CHANNELS as readonly CallChannel[]).includes(channel);

/** What a gemie may do with the `calls` tool. */
export const CALL_ACTIONS = ['call', 'hangup', 'status', 'transcript'] as const;
export type CallAction = (typeof CALL_ACTIONS)[number];

/** From the gemie's side: `outbound`, the gemie calls; `inbound`, somebody calls the gemie. */
export const CALL_DIRECTIONS = ['outbound', 'inbound'] as const;
export type CallDirection = (typeof CALL_DIRECTIONS)[number];

export const CALL_STATUSES = [
  /** A phone call the gemie asked for, waiting for the person to approve it. */
  'proposed',
  'ringing',
  'active',
  'ended',
  'failed',
  'declined',
  'missed',
  /** A proposal nobody approved in time. */
  'expired',
] as const;
export type CallStatus = (typeof CALL_STATUSES)[number];

/** A person holds at most one call in these. */
export const LIVE_CALL_STATUSES = ['ringing', 'active'] as const satisfies readonly CallStatus[];

/** Not over yet: the live ones, and a proposal still waiting. */
export const OPEN_CALL_STATUSES = [
  'proposed',
  ...LIVE_CALL_STATUSES,
] as const satisfies readonly CallStatus[];

/** The statuses a call may move to from each. A status with none is final. */
export const CALL_TRANSITIONS: Readonly<Record<CallStatus, readonly CallStatus[]>> = {
  proposed: ['ringing', 'declined', 'expired', 'ended', 'failed'],
  ringing: ['active', 'declined', 'missed', 'ended', 'failed'],
  active: ['ended', 'failed'],
  ended: [],
  failed: [],
  declined: [],
  missed: [],
  expired: [],
};

export function canTransitionCall(from: CallStatus, to: CallStatus): boolean {
  return CALL_TRANSITIONS[from].includes(to);
}

/** The statuses a call may be in to reach `to`: what a conditional update matches on. */
export function statusesLeadingTo(to: CallStatus): CallStatus[] {
  return CALL_STATUSES.filter((from) => canTransitionCall(from, to));
}

/**
 * How a provider says a call ended, in our words: what each provider's own statuses and
 * disconnect reasons are normalised to (`lib/calls/providers`).
 */
export const PROVIDER_CALL_OUTCOMES = [
  'completed',
  'busy',
  'no_answer',
  'failed',
  'cancelled',
] as const;
export type ProviderCallOutcome = (typeof PROVIDER_CALL_OUTCOMES)[number];

export const CALL_END_REASONS = [
  /** The gemie hung up with the `calls` tool. */
  'gemie_hangup',
  /** The person wrapped up the conversation, so the gemie said goodbye and hung up. */
  'conversation_ended',
  /** The person hung up. */
  'user_hangup',
  /** Whoever was on the other end of a phone call hung up. */
  'remote_hangup',
  'declined',
  /** The number was busy. */
  'busy',
  /** It rang and nobody answered. */
  'missed',
  /** The gemie gave up before it was answered. */
  'cancelled',
  /** The proposal was not approved in time. */
  'expired',
  'max_duration',
  'idle_timeout',
  'credits_exhausted',
  /** The person opened another voice call, which takes this one over. */
  'moved_elsewhere',
  'server_shutdown',
  'error',
] as const;
export type CallEndReason = (typeof CALL_END_REASONS)[number];

export const CALL_SPEAKERS = ['gemie', 'user', 'third_party'] as const;
export type CallSpeaker = (typeof CALL_SPEAKERS)[number];

/** Product limits. Constants, not configuration. */
export const CALL_LIMITS = {
  /** How long an app call rings before it is missed. */
  ringTimeoutMs: 45_000,
  /** App calls one person receives, from all their gemies together. */
  appCallsPerPersonPerHour: 6,
  appCallsPerPersonPerDay: 20,
  /** App calls one gemie places to one person. */
  appCallsPerGemiePerHour: 3,
  appCallsPerGemiePerDay: 10,
  purposeMaxChars: 500,
  /** How long a phone proposal waits for the person's approval. */
  proposalTtlMs: 10 * 60_000,
  phoneRingSeconds: 30,
  /** Enforced by the telephone provider as well as by the voice session. */
  phoneMaxDurationMs: 10 * 60_000,
  phoneIdleTimeoutMs: 60_000,
  /** Calls to a gemie's own number that may be live at once, and in an hour, per gemie. */
  inboundLivePerGemie: 3,
  inboundPerGemiePerHour: 30,
  /** From one caller. */
  inboundPerCallerPerHour: 4,
  inboundPerCallerPerDay: 10,
  phoneProposalsPerPersonPerHour: 10,
  /** Calls the person approved. */
  phoneCallsPerPersonPerHour: 5,
  phoneCallsPerPersonPerDay: 15,
  phoneCallsPerGemiePerHour: 3,
  phoneCallsPerGemiePerDay: 8,
  /** One person's approved calls to one number. */
  phoneCallsPerNumberPerDay: 3,
  /** Verification rings a telephone too, so it is limited like a call. */
  verificationsPerPersonPerHour: 3,
  verificationsPerPersonPerDay: 5,
  verificationsPerNumberPerDay: 3,
  verificationTtlMs: 10 * 60_000,
} as const;

/** Why something about a call was refused. The REST error codes and the tool's refusals. */
export const CALL_ERROR_CODES = [
  'invalid_request',
  'not_found',
  /** The call is not ringing: answered, over or expired. */
  'not_ringing',
  /** The call is already over. */
  'not_live',
  /** The proposal is not waiting for approval any more. */
  'not_pending',
  /** The person already has a ringing or active call. */
  'call_in_progress',
  'rate_limited',
  /** The person's plan has no voice calls. */
  'voice_plan_required',
  /** The channel's provider credentials are not set on this deployment. */
  'not_configured',
  /** The channel is switched off in code. */
  'not_enabled',
  /** The person has not verified a number to call from. */
  'caller_id_required',
  /** Not a number Gemies calls: malformed, premium rate, short, emergency or outside the allowed countries. */
  'number_not_allowed',
  /** The number is verified by another account, or being verified. */
  'number_unavailable',
  'credits_exhausted',
  /** The telephone provider refused or could not be reached. */
  'provider_error',
  /** Phone calls are not switched on for that country (`call_countries.pstn_enabled`). */
  'pstn_not_enabled',
  /** Nothing prices this call (`call_rates`), or the price would not cover what it costs. */
  'rate_not_available',
  /** The gemie's phone credit and plan allowance do not cover the call. */
  'phone_credit_required',
  /** The owner's monthly limit for this gemie's phone is reached. */
  'phone_spend_cap_reached',
  /** The number is an emergency or service number: Gemie phone does not place those. */
  'emergency_number_not_supported',
  /** The number has not agreed to receive a call from this gemie (a country that requires it). */
  'consent_required',
] as const;
export type CallErrorCode = (typeof CALL_ERROR_CODES)[number];

export class CallRefusal extends Error {
  constructor(
    readonly code: CallErrorCode,
    message: string,
  ) {
    super(message);
    this.name = 'CallRefusal';
  }
}

/** A call as a client receives it: REST, and the `call` realtime frame. */
export interface CallWire {
  readonly id: string;
  readonly channel: CallChannel;
  readonly direction: CallDirection;
  readonly status: CallStatus;
  readonly endReason: CallEndReason | null;
  /** The telephony provider a phone call runs on; `null` on `app`. */
  readonly provider: CallProviderId | null;
  /** The gemie, by its public id: `null` is Alia, as everywhere on the wire. */
  readonly agentId: string | null;
  /** The gemie's name when the call was placed. */
  readonly agentName: string | null;
  /** Where the call's messages are kept: the voice session joins this conversation. */
  readonly conversationId: string | null;
  /** Why the gemie is calling, in its words. */
  readonly purpose: string | null;
  /** E.164 numbers on the phone channels; `null` on `app`. */
  readonly to: string | null;
  readonly from: string | null;
  readonly createdAt: string;
  /** When a `proposed` call becomes `expired`. */
  readonly proposalExpiresAt: string | null;
  /** When a ringing call becomes `missed`. */
  readonly ringExpiresAt: string | null;
  readonly answeredAt: string | null;
  readonly endedAt: string | null;
  /** Seconds between answer and end; `null` for a call nobody answered. */
  readonly durationSeconds: number | null;
}

export interface CallTranscriptEntry {
  readonly id: string;
  readonly speaker: CallSpeaker;
  readonly text: string;
  /** ISO 8601. */
  readonly ts: string;
}

/** What changed, as the `call` realtime frame names it. */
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

/** The `data` of a `call` realtime frame. */
export interface CallEventData {
  readonly event: CallEventName;
  readonly call: CallWire;
}

/** The event that says a call reached `status`. */
export const CALL_EVENT_OF_STATUS: Readonly<Record<CallStatus, CallEventName>> = {
  proposed: 'call.proposed',
  ringing: 'call.ringing',
  active: 'call.accepted',
  declined: 'call.declined',
  missed: 'call.missed',
  ended: 'call.ended',
  failed: 'call.failed',
  expired: 'call.expired',
};

/** Who did what is recorded for every phone call and every number verification. */
export const CALL_AUDIT_ACTORS = ['gemie', 'person', 'provider', 'system'] as const;
export type CallAuditActor = (typeof CALL_AUDIT_ACTORS)[number];

export const CALL_AUDIT_EVENTS = [
  'caller_id.started',
  'caller_id.verified',
  'caller_id.failed',
  'caller_id.removed',
  'call.proposed',
  'call.refused',
  'call.approved',
  'call.declined',
  'call.cancelled',
  'call.expired',
  'call.placed',
  'call.place_failed',
  'call.provider_status',
  'call.ended',
  'call.billed',
] as const;
export type CallAuditEvent = (typeof CALL_AUDIT_EVENTS)[number];
