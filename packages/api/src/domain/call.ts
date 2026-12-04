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

/** What a gemie may do with the `calls` tool. */
export const CALL_ACTIONS = ['call', 'hangup', 'status', 'transcript'] as const;
export type CallAction = (typeof CALL_ACTIONS)[number];

/** From the gemie's side: `outbound`, the gemie calls; `inbound`, somebody calls the gemie. */
export const CALL_DIRECTIONS = ['outbound', 'inbound'] as const;
export type CallDirection = (typeof CALL_DIRECTIONS)[number];

export const CALL_STATUSES = [
  'ringing',
  'active',
  'ended',
  'failed',
  'declined',
  'missed',
] as const;
export type CallStatus = (typeof CALL_STATUSES)[number];

/** A person holds at most one call in these. */
export const LIVE_CALL_STATUSES = ['ringing', 'active'] as const satisfies readonly CallStatus[];

/** The statuses a call may move to from each. A status with none is final. */
export const CALL_TRANSITIONS: Readonly<Record<CallStatus, readonly CallStatus[]>> = {
  ringing: ['active', 'declined', 'missed', 'ended', 'failed'],
  active: ['ended', 'failed'],
  ended: [],
  failed: [],
  declined: [],
  missed: [],
};

export function canTransitionCall(from: CallStatus, to: CallStatus): boolean {
  return CALL_TRANSITIONS[from].includes(to);
}

/** The statuses a call may be in to reach `to`: what a conditional update matches on. */
export function statusesLeadingTo(to: CallStatus): CallStatus[] {
  return CALL_STATUSES.filter((from) => canTransitionCall(from, to));
}

export const CALL_END_REASONS = [
  /** The gemie hung up with the `calls` tool. */
  'gemie_hangup',
  /** The person wrapped up the conversation, so the gemie said goodbye and hung up. */
  'conversation_ended',
  /** The person hung up. */
  'user_hangup',
  'declined',
  /** It rang and nobody answered. */
  'missed',
  /** The gemie gave up before it was answered. */
  'cancelled',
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
} as const;

/** Why something about a call was refused. The REST error codes and the tool's refusals. */
export const CALL_ERROR_CODES = [
  'invalid_request',
  'not_found',
  /** The call is not ringing: answered, over or expired. */
  'not_ringing',
  /** The call is already over. */
  'not_live',
  /** The person already has a ringing or active call. */
  'call_in_progress',
  'rate_limited',
  /** The person's plan has no voice calls. */
  'voice_plan_required',
  /** The channel's provider credentials are not set on this deployment. */
  'not_configured',
  /** The channel is switched off in code. */
  'not_enabled',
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
  'call.ringing',
  'call.accepted',
  'call.declined',
  'call.missed',
  'call.ended',
  'call.failed',
] as const;
export type CallEventName = (typeof CALL_EVENTS)[number];

/** The `data` of a `call` realtime frame. */
export interface CallEventData {
  readonly event: CallEventName;
  readonly call: CallWire;
}

/** The event that says a call reached `status`. */
export const CALL_EVENT_OF_STATUS: Readonly<Record<CallStatus, CallEventName>> = {
  ringing: 'call.ringing',
  active: 'call.accepted',
  declined: 'call.declined',
  missed: 'call.missed',
  ended: 'call.ended',
  failed: 'call.failed',
};
