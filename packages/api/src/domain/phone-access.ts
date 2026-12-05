/**
 * Who a gemie's phone answers, and what it may say to them (docs/calls-api.md, "Who is calling").
 *
 * Pure rules, so the whole trust model reads and is tested in one place. The one fact the rest rests
 * on: **a caller ID authenticates nobody**. The only thing that unlocks a gemie's private memory on a
 * phone line is a number its owner proved they own (an SMS code entered in the signed-in app) AND a
 * carrier attestation of `A` on that very call (STIR/SHAKEN: the originating carrier vouches that
 * the caller is entitled to the number). Anything less is a stranger.
 */

/** Who may call a gemie, and what they get. */
export const PHONE_ACCESS_MODES = ['owner_only', 'public', 'mixed'] as const;
export type PhoneAccessMode = (typeof PHONE_ACCESS_MODES)[number];

/**
 * - `public`: anyone calls and gets only what is public. Trusted numbers do not change that.
 * - `mixed`: anyone calls and gets what is public; a trusted number with attestation `A` gets more.
 * - `owner_only`: only a trusted number with attestation `A` is served. Everybody else is told, politely
 *   and without anything private, that the gemie takes a message for its owner.
 */
export const DEFAULT_PHONE_ACCESS_MODE: PhoneAccessMode = 'public';

/** Whether a call recording is on: nothing records audio today, so only `off` can be set. */
export const PHONE_RECORDING_SETTINGS = ['off', 'on'] as const;
export type PhoneRecordingSetting = (typeof PHONE_RECORDING_SETTINGS)[number];

/** What a policy says; `null` is "not said here, ask the next level up". */
export interface PhonePolicyLevel {
  readonly accessMode: PhoneAccessMode | null;
  readonly trustedNumbersEnabled: boolean | null;
  readonly perCallerMemory: boolean | null;
  readonly recording: PhoneRecordingSetting | null;
}

export interface PhonePolicy {
  readonly accessMode: PhoneAccessMode;
  readonly trustedNumbersEnabled: boolean;
  readonly perCallerMemory: boolean;
  readonly recording: PhoneRecordingSetting;
}

/** What the system says when nothing else does: the safest for every setting. */
export const SYSTEM_PHONE_POLICY: PhonePolicy = {
  accessMode: DEFAULT_PHONE_ACCESS_MODE,
  trustedNumbersEnabled: false,
  perCallerMemory: false,
  recording: 'off',
};

/** The gemie's own setting, then its group's (its space), then its owner's, then the system's. */
export function resolvePhonePolicy(levels: {
  readonly gemie?: PhonePolicyLevel | null;
  readonly group?: PhonePolicyLevel | null;
  readonly owner?: PhonePolicyLevel | null;
}): PhonePolicy {
  const order = [levels.gemie, levels.group, levels.owner];
  const pick = <K extends keyof PhonePolicy>(key: K): PhonePolicy[K] => {
    for (const level of order) {
      const value = level?.[key];
      if (value !== null && value !== undefined) return value as PhonePolicy[K];
    }
    return SYSTEM_PHONE_POLICY[key];
  };
  return {
    accessMode: pick('accessMode'),
    trustedNumbersEnabled: pick('trustedNumbersEnabled'),
    perCallerMemory: pick('perCallerMemory'),
    recording: pick('recording'),
  };
}

/* ------------------------------ memory visibility ------------------------------ */

/**
 * What a memory item may be said to on a phone line, per item and set by the owner:
 * - `shareable`: anyone may be told it;
 * - `private`: the gemie knows it, and says it only to a trusted number with attestation `A`;
 * - `never_by_phone`: never, on any call, whoever calls.
 */
export const PHONE_VISIBILITIES = ['shareable', 'private', 'never_by_phone'] as const;
export type PhoneVisibility = (typeof PHONE_VISIBILITIES)[number];

/** What a caller is cleared to hear. */
export type CallerClearance = 'public' | 'full';

/**
 * The visibility that counts for an item. A record in a special category of personal data
 * (health, religion …) is never `shareable`, whatever it was labelled: it is at least `private`.
 */
export function effectiveVisibility(item: {
  readonly phoneVisibility: PhoneVisibility;
  readonly sensitivity: string | null;
}): PhoneVisibility {
  return item.sensitivity !== null && item.phoneVisibility === 'shareable'
    ? 'private'
    : item.phoneVisibility;
}

/** Whether a caller of this clearance may be told an item. `never_by_phone` is nobody's. */
export function mayHear(
  clearance: CallerClearance,
  item: { readonly phoneVisibility: PhoneVisibility; readonly sensitivity: string | null },
): boolean {
  const visibility = effectiveVisibility(item);
  if (visibility === 'never_by_phone') return false;
  return visibility === 'shareable' || clearance === 'full';
}

/**
 * The visibility a new memory item is given. Conservative on purpose: what is personal, health,
 * financial, an address or a contact is `private`, and so is anything the rule is unsure of, which is
 * everything. Only its owner makes an item `shareable`, or `never_by_phone`.
 */
export function classifyPhoneVisibility(_item: {
  readonly content: string;
  readonly type: string;
  readonly sensitivity: string | null;
}): PhoneVisibility {
  return 'private';
}

/* ------------------------------ STIR/SHAKEN ------------------------------ */

/** What a carrier vouches for about a caller's number on one call. Only `A` is trusted. */
export type Attestation = 'A' | 'B' | 'C' | 'none';

const ATTESTATION_HEADERS = [
  'sip.h.p-attestation-indicator',
  'sip.h.attestation-info',
  'sip.h.x-attestation',
  'sip.h.x-telnyx-attestation',
] as const;

/**
 * The attestation of an inbound LiveKit call, from the SIP participant's attributes. The carrier's
 * header has to be mapped into attributes (`include_headers` on the dispatch rule). Anything but a
 * clear `A` is not `A`: a missing header, an unknown value, a failed validation.
 */
export function attestationFromSipAttributes(attributes: Record<string, string>): Attestation {
  for (const key of ATTESTATION_HEADERS) {
    const value = attributes[key]?.trim().toUpperCase();
    if (value === 'A' || value === 'B' || value === 'C') return value;
    // `attest=A` inside an Identity-style value.
    const embedded = /(?:^|[;\s])attest=([ABC])\b/i.exec(attributes[key] ?? '')?.[1];
    if (embedded) return embedded.toUpperCase() as Attestation;
  }
  return 'none';
}

/** Twilio's `StirVerstat` of a call: `TN-Validation-Passed-A` is `A`, and nothing else is. */
export function attestationFromTwilio(stirVerstat: string | undefined): Attestation {
  const match = /^TN-Validation-Passed-([ABC])$/.exec(stirVerstat?.trim() ?? '');
  return (match?.[1] as Attestation | undefined) ?? 'none';
}

/** Whether a call's attestation is the one that unlocks a trusted number. */
export const isAttestedA = (attestation: Attestation | string | null | undefined): boolean =>
  attestation === 'A';

/* ------------------------------ trust ------------------------------ */

export type TrustVerdict =
  | { readonly clearance: 'full'; readonly reason: 'trusted_number_attested' }
  | {
      readonly clearance: 'public';
      readonly reason:
        | 'mode_public'
        | 'trusted_numbers_off'
        | 'not_a_trusted_number'
        | 'attestation_not_a';
    };

/**
 * The single decision: does this call get the gemie's private side? Only when the mode allows it,
 * the owner turned trusted numbers on, the caller's number is one the owner proved they own, and the
 * carrier attests `A` for this call.
 */
export function decideTrust(input: {
  readonly policy: PhonePolicy;
  readonly numberIsTrusted: boolean;
  readonly attestation: Attestation | string | null | undefined;
}): TrustVerdict {
  if (input.policy.accessMode === 'public') return { clearance: 'public', reason: 'mode_public' };
  if (!input.policy.trustedNumbersEnabled)
    return { clearance: 'public', reason: 'trusted_numbers_off' };
  if (!input.numberIsTrusted) return { clearance: 'public', reason: 'not_a_trusted_number' };
  if (!isAttestedA(input.attestation)) return { clearance: 'public', reason: 'attestation_not_a' };
  return { clearance: 'full', reason: 'trusted_number_attested' };
}

/** An `owner_only` gemie serves nobody who is not cleared in full: it takes a message. */
export const takesMessageOnly = (policy: PhonePolicy, clearance: CallerClearance): boolean =>
  policy.accessMode === 'owner_only' && clearance !== 'full';

/* ------------------------------ the notice ------------------------------ */

/** The version of the notice the owner acknowledges to turn trusted numbers on. */
export const TRUSTED_NUMBERS_NOTICE_VERSION = '2026-12-05';

export const TRUSTED_NUMBERS_NOTICE =
  'Caller numbers can be faked. A trusted number lets your gemie share what it knows about you with whoever calls from that number, but only when the phone carrier also vouches for the number on that call (attestation A). Where the carrier does not, or you have not added the number, the gemie shares only what is public. Anything you mark “never by phone” is never shared on any call.';

/* ------------------------------ one-time codes ------------------------------ */

export const OTP_LIMITS = {
  digits: 6,
  ttlMs: 10 * 60_000,
  /** Codes one number may be sent. */
  sendsPerNumberPerHour: 3,
  sendsPerOwnerPerDay: 10,
  /** Guesses at one code. */
  attemptsPerCode: 5,
} as const;
