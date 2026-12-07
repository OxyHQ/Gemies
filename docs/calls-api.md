---
title: "Calls"
description: "How a gemie calls: the calls tool, the in-app ring, phone calls the person approves, events, states, errors, auth and what a call UI still has to build."
order: 6
---

# Calls

A gemie can call the person it works for, and, with their approval of each call, somebody else's
telephone. This page is the contract between the API and a call UI.

Types: `@gemies/sdk/calls` (`CallWire`, `CallEventData`, `CallTranscriptEntry`, `CallerIdState`,
the status, end reason and error code lists). The server's copy is `packages/api/src/domain/call.ts`;
`call-contract.test.ts` holds the two equal.

| Channel | What it is | Today |
|---|---|---|
| `app` | The gemie rings the person inside the Gemies app; the audio is a realtime voice session | Works |
| `phone` | The gemie calls a phone number under the person's own verified caller ID, once they approve | Works where Twilio is configured; otherwise `not_configured` |
| `own_number` | The gemie calls, and is called, on a phone number of its own | Works for a number recorded by hand, in a country that is [switched on](#switching-a-country-on) |

## The `calls` tool

One tool, like `memory`, in `lib/calls/calls-tool.ts`:

| Field | Values |
|---|---|
| `action` | `call`, `hangup`, `status`, `transcript` |
| `channel` | `app` (default), `phone`, `own_number`; read by `call` |
| `purpose` | Required by `call`: why the gemie is calling. At most 500 characters. The person sees it on the ring or the proposal, and the gemie is told it when the call is answered |
| `to` | `phone` only: the number to call, E.164 |
| `language` | `phone` only: what whoever is called speaks, BCP 47 |
| `callId` | For `hangup`, `status`, `transcript`. Without it: the live call, the last five calls, the latest answered call |

A gemie has it when it holds the `calls` capability family (migration `0199` gave it to every gemie
that held `memory`, Alia among them) and the turn is the person's own: their chat, their voice call,
or work done for them in the background. A turn for a contact, a shared channel, a group member or
another gemie never has it. A gemie sees and ends only its own calls with that person.

Inside a voice session `hangup` ends that session after the goodbye, and `call` on `app` is refused.
`call` on `phone` never places anything: it writes a proposal the person approves ([phone
calls](#phone-calls)).

## A call

```text
proposed (phone) ──▶ ringing ──▶ active ──▶ ended | failed
    │                   │
    │                   └─────▶ declined | missed | ended (cancelled) | failed
    └─▶ declined | expired | ended (cancelled)
```

Every other change is refused. `ended`, `failed`, `declined`, `missed` and `expired` are final.

```ts
interface CallWire {
  id: string;                     // "call_…"
  channel: 'app' | 'phone' | 'own_number';
  direction: 'outbound' | 'inbound';  // from the gemie's side
  status: 'proposed' | 'ringing' | 'active' | 'ended' | 'failed'
        | 'declined' | 'missed' | 'expired';
  endReason: CallEndReason | null;
  agentId: string | null;         // null is Alia
  agentName: string | null;
  conversationId: string | null;  // answer in this conversation
  purpose: string | null;
  to: string | null;              // E.164 on phone channels, null on app
  from: string | null;
  createdAt: string;              // ISO 8601
  proposalExpiresAt: string | null;
  ringExpiresAt: string | null;
  answeredAt: string | null;
  endedAt: string | null;
  durationSeconds: number | null; // null when nobody answered
}
```

| `endReason` | Meaning |
|---|---|
| `gemie_hangup` | The gemie hung up with the tool |
| `conversation_ended` | The person wrapped up, so the gemie said goodbye and hung up |
| `user_hangup` | The person hung up |
| `remote_hangup` | Whoever was on the other end of a phone call hung up |
| `declined` | The person turned it down |
| `busy` | The number was busy |
| `missed` | Nobody answered: 45 s in the app, 30 s on the phone |
| `cancelled` | The gemie gave up before it was answered |
| `expired` | A phone proposal nobody approved in 10 minutes |
| `max_duration`, `idle_timeout`, `credits_exhausted`, `moved_elsewhere`, `server_shutdown` | The voice session's own endings ([voice](./voice.mdx)) |
| `error` | The session failed (`status: 'failed'`) |

A person has at most one call that is `ringing` or `active`, on any channel. Proposals do not count.

## Events

### The ring and its changes: realtime `call` frames

On the one realtime socket ([realtime](./realtime.mdx)), a **durable** frame with `type: 'call'`,
sent to every device of the person:

```ts
interface CallEventData {
  event: 'call.proposed' | 'call.ringing' | 'call.accepted' | 'call.declined'
       | 'call.missed' | 'call.ended' | 'call.failed' | 'call.expired';
  call: CallWire;
}
```

The call is a whole snapshot: keep the latest one by `call.id`. Because the frame is durable, a
client that reconnects may replay an old `call.ringing` followed by its end; ring only for a call
whose `status` is `ringing` and whose `ringExpiresAt` is in the future after applying everything. A
client starting cold reads `GET /calls?live=true`.

- `call.proposed`: a phone call waits for approval (`channel: 'phone'`).
- `call.ringing`: show the incoming call (`channel: 'app'`). On `phone` it means the approved call is
  being dialled.
- `call.accepted`: answered. For an app call, stop ringing on every other device.
- `call.declined`, `call.missed`, `call.ended`, `call.failed`, `call.expired`: it is over;
  `call.endReason` says why.

A ring is also sent as a push notification when the person has a device that takes one. A missed app
call and a phone proposal leave a notification. Both are `type: 'gemie_call'` with `data: { callId, event }` and the
call's `conversationId`.

### While it is live: the voice session

Answering **is** opening the voice session ([voice](./voice.mdx),
`GET /v1/voice/session`, protocol 2) with the call's id. There is no separate accept request, so a
call is never accepted without audio.

```text
client: auth { token }
alia:   auth.ok
client: session.start { protocol: 2, callId: call.id,
                        conversationId: call.conversationId,
                        agentId: call.agentId,        // omit when null (Alia)
                        voice, locale }
alia:   session.accepted → session.ready
client: <binary microphone audio>
alia:   the gemie speaks first
```

With the SDK: `useVoiceRoom({ callId, conversationId, agentId })`.

The events a call screen needs are the voice session's:

| What | Event |
|---|---|
| Answered | `session.ready` here; `call.accepted` on the realtime socket |
| Gemie speaking | `assistant.speaking { itemId }`, then audio frames, then `assistant.audio_done` |
| Person speaking | `user.speech_started`, `user.speech_stopped` |
| Transcript, partial | `transcript.delta { role, messageId, itemId, text }` |
| Transcript, final | `transcript.done { role, messageId, itemId, text }` |
| Hang up (person) | send `session.end` |
| Ended | `session.closed { reason, endedBy? }`; `endedBy: 'gemie'` when the gemie hung up (`reason: 'hangup'`) |

A `callId` that cannot be answered ends the session with `error { code: 'call-unavailable' }`: it is
not ringing (answered elsewhere, declined, expired), or the conversation or gemie are not the
call's, or it is not this person's. The first device to answer wins. Once claimed, a session that
cannot open leaves the call `failed`; a refusal before the claim (such as `plan-required`) leaves it
ringing. Any other voice session the person had is taken over (`call-moved-elsewhere`), as always.

## REST

Base `https://api.gemies.ai`. The person's own Oxy session (`Authorization: Bearer …`) only:
`401` without one, `403` for a service token or a channel's request. A call belongs to one person;
anybody else's request about it answers `404 not_found`.

| Route | Body → answer |
|---|---|
| `GET /calls?live=true&limit=20` | `{ calls: CallWire[] }`, newest first; `limit` 1–100 |
| `GET /calls/:id` | `{ call: CallWire }` |
| `GET /calls/:id/transcript` | `{ entries: { id, speaker: 'gemie' \| 'user' \| 'third_party', text, ts }[] }` |
| `POST /calls/:id/decline` | Turns down a ringing app call or a phone proposal → `{ call }` |
| `POST /calls/:id/hangup` | Declines what has not been answered, or ends a live call → `{ call }` |
| `POST /calls/:id/approve` | `{ voice?: 'male' \| 'female' }`: places a proposed phone call → `{ call }` |
| `GET /calls/channels` | `{ app: { status }, phone: { status, phoneNumber }, own_number: { status } }`; phone `status` is `available`, `caller_id_required` (only when Twilio is the provider) or `not_configured`; `own_number` is `available` or `not_configured` |
| `GET /calls/caller-id` | `{ callerId: { configured, phoneNumber, pendingPhoneNumber, pendingExpiresAt } }` |
| `POST /calls/caller-id` | `{ phoneNumber }` → `201 { validationCode, phoneNumber, expiresAt }` |
| `DELETE /calls/caller-id` | Stops calling from the number → `204` |

A hang-up of a session held by another API task is delivered to it; the answer may still read
`active`, and `call.ended` follows.

Errors are `{ error: { code, message } }`:

| `code` | HTTP | When |
|---|---|---|
| `invalid_request` | 400 | A bad query or an empty purpose |
| `voice_plan_required` | 402 | The person's plan has no voice calls |
| `not_enabled` | 403 | The channel is switched off, or the gemie has no phone number |
| `pstn_not_enabled` | 403 | Phone calls are not switched on for that country |
| `not_found` | 404 | No such call of this person |
| `not_ringing` | 409 | Declining an app call that stopped ringing |
| `not_pending` | 409 | Approving or declining a proposal that is no longer waiting |
| `not_live` | 409 | Hanging up a call that is over |
| `call_in_progress` | 409 | The person already has a live call |
| `caller_id_required` | 409 | No verified number to call from |
| `number_unavailable` | 409 | The number is verified by another account, or cannot be verified |
| `number_not_allowed` | 422 | Not a number Gemies calls |
| `credits_exhausted` | 402 | Not enough credits for the call |
| `rate_limited` | 429 | Too many calls or verifications |
| `provider_error` | 502 | Twilio refused or did not answer |
| `not_configured` | 503 | The channel's provider credentials are not set |

## Phone calls

### The number to call from

A gemie calls under the person's own number, verified with Twilio's Verified Outgoing Caller IDs:

1. `POST /calls/caller-id { phoneNumber }` answers a `validationCode`. **Show it to the person.**
2. Twilio rings that number; whoever answers types the code on the keypad.
3. Twilio tells the API; `GET /calls/caller-id` then answers `phoneNumber` (read it again while
   `pendingPhoneNumber` is set; there is no realtime event for it).

A number belongs to one account, is checked again with Twilio at every approval, and is removed at
Twilio when the person removes it. Nothing else can be a call's `from`.

### Proposal, approval, call

1. The gemie's `calls` tool writes a `proposed` call: number, purpose, language. Nothing is dialled.
2. The person reads the number and purpose and calls `POST /calls/:id/approve`, or declines. This is
   required for every call, whether or not the gemie uses approval cards, and only the person's own
   session can do it: never a service token, a channel or a gemie.
3. The API checks the number, the caller ID, the plan, the limits and the balance, and Twilio dials.
4. When it is answered, Twilio streams the audio to the WebSocket `/webhooks/twilio/media`
   (`lib/calls/twilio/media-socket.ts`) and the gemie speaks.

The person is not on the line. The transcript (`speaker: 'gemie' | 'third_party'`) is at
`GET /calls/:id/transcript`.

On the phone the gemie has **no memory, no conversation history, no apps and no tool but hanging
up**. It says first that it is an AI assistant calling on the person's behalf and that the call is
transcribed. Audio is not recorded.

### Which numbers

Strict E.164, an ordinary fixed line or mobile, in the EEA, Switzerland, the United Kingdom, the
United States or Canada (`lib/calls/phone-numbers.ts`). Premium rate, shared cost, toll free,
personal numbers, short codes and emergency numbers are refused. The same screen applies to
verification. Twilio's own geographic permissions apply on top.

### Credits

A phone call is paid from the gemie's phone, not from the person's own credits: see [Paying for a
gemie's phone](#paying-for-a-gemies-phone). The voice model's minutes are inside the price of a phone
minute, so the person's own credits are not charged for the call as well.

### Audit

`call_audit_events` records every proposal, refusal, approval, decline, placement, Twilio status,
end, charge and number verification, with who did it, the numbers, the purpose, the duration, Twilio's
list price and the credits charged. It is append-only and outlives the call, its conversation and its gemie.

### Setting it up

Two secrets, `TWILIO_ACCOUNT_SID` and `TWILIO_AUTH_TOKEN` (SSM `/oxy/alia/*`, bound by
`deploy-aws.yml`); nothing else is configured. Without them every phone operation answers
`not_configured` and the webhooks refuse. Twilio's callbacks (`POST /webhooks/twilio/caller-id/:id`
and `/webhooks/twilio/status/:callId`) are accepted only with a valid `X-Twilio-Signature`. So is the
media stream's handshake, which is refused outright without credentials; the stream must then present
a token derived for that call, from Gemies' Twilio account, while it rings. It lives beside the
callbacks rather than under `/v1`, which is the public product API
([ADR 0004](./adr/0004-product-endpoints-versus-generic-inference-endpoints.md)). No phone number is
bought.

## Providers

A phone call runs on one telephony **provider**, behind one interface
(`lib/calls/providers/types.ts`, `CallProvider`). The call service never names Twilio or LiveKit: a
provider only knows how a line is opened, taken down and reported on, and what it cost.

| Method | What it does |
|---|---|
| `availability()` | `available` or `not_configured` (credentials, trunks) |
| `estimateCostPerMinute(to, from)` | What a minute costs Gemies at the carrier, USD, read at approval |
| `placeOutbound({ callId, to, from, ringSeconds, maxSeconds })` | Opens a line; answers the provider's id for it (`calls.provider_call_sid`) |
| `hangup(providerCallId)` | Takes the line down; safe on one already down |
| `fetchReport(providerCallId, price)` | What the provider says now, normalised: `in_progress`, or `ended` with an `outcome` and the usage |
| `meter({ durationSeconds, providerUsdPerMinute })` | Billable seconds and the carrier cost, in the provider's own increments |
| `handleInbound({ callerNumber, calledNumber, providerCallId })` | Accepts or refuses a call that reached one of our numbers |
| `provisioning.request / release` | Hooks for a number. They always refuse `not_enabled`: numbers are added by hand |

Providers report in **our** words. A provider's own statuses become `ProviderCallOutcome`
(`completed`, `busy`, `no_answer`, `failed`, `cancelled`), and `applyProviderReport`
(`phone-channel.ts`) is the one place that turns an outcome into a call state, an end reason and a
settlement. Twilio's webhook (`/webhooks/twilio/status/:callId`) and the sweep that reads a call
back both go through it.

Which provider a call uses is data, never the environment. **LiveKit SIP is the default**
(`DEFAULT_CALL_PROVIDER`), Twilio the other implementation; the first in that order that is
`available` wins, so a deployment with no LiveKit trunk keeps working on Twilio, and one with
neither answers `not_configured`. The choice is written to `calls.provider` when the call is
proposed, and every later step (hang-up, a status, settlement) reads it back from the row.
Telnyx, Plivo and Vonage are not providers of their own: they are **carriers** a LiveKit SIP
trunk connects to.

### Saying it is an AI

Every phone call, outbound or inbound, on every provider, starts with the gemie saying that it is
an AI assistant and that the call is transcribed (EU AI Act, art. 50), before anything else. It is
not left to the model's judgement: the words are built by `lib/calls/disclosure.ts` (in the
callee's language when there is a script for it: en, es, ca, fr, de, it, pt; otherwise English,
said in that language), are the first section of the call's instructions, and are the instructions
of the call's first response (`response.create`, `voice/call.ts`). `calls/__tests__/disclosure.test.ts`
and `voice/__tests__/call-hangup.test.ts` hold it.

### What a gemie's line never does

The AI is always the one speaking. Nothing here lets a person talk **through** a number to somebody
else, and nothing forwards a call or a text to a person's phone:

- no bridge, conference, warm or cold transfer, `<Dial>`, SIP REFER or call-forward target;
- no SMS relay to or from a person's phone: the only texts are one-time codes to a number, behind
  `SmsSender` (`lib/calls/sms.ts`), and none is configured;
- no port-out and no way to assign or export a number to a person;
- the media stream goes to the gemie's voice session and nothing else; the only TwiML is
  `<Connect><Stream>` then `<Hangup/>`.

`calls/__tests__/no-human-bridge.test.ts` is a census over every source file that fails if any of
that appears. The owner calling their own gemie in the app is the person talking to the AI, and is
not affected.

## A gemie's own number

Each gemie may have a telephone number of its own, and both directions are product features:

- **Outbound** (`channel: 'own_number'`): the gemie calls a person or a business on its owner's
  request, from its own number. The same proposal and approval as a [phone call](#phone-calls) (the
  owner approves the exact number and purpose), with the gemie's number as `from`; no verified
  caller ID is involved.
- **Inbound**: anyone, the owner included, may call the gemie's number and the gemie answers.

A number is a row in `gemie_call_numbers` (one per gemie, one gemie per number). **Nothing in this
API searches for, buys, ports or releases a number** (`own-number.test.ts` reads every source file
to hold that): a number is bought by hand, in the carrier's console, by somebody allowed to spend, and
recorded. `provider` on the row names the provider that carries its calls when it is not the
country's or the default.

### Inbound calls

Admission (`lib/calls/inbound.ts`) is the same for every provider and is all data:

1. The called number is a gemie's (`gemie_call_numbers`), else the call is turned away.
2. Its country is switched on ([Switching a country on](#switching-a-country-on)), else turned away.
3. The abuse limits have room: three live calls per gemie, thirty an hour, and four an hour and ten
   a day from one caller number (`CALL_LIMITS.inbound*`). A withheld caller ID is a stranger like any
   other and counts under no number.
4. A `calls` row is written (`channel: 'own_number'`, `direction: 'inbound'`, one row per provider
   call: `calls_provider_call_sid_key` makes a replayed event a no-op), the owner's devices see the
   `call` frames, and the gemie answers: **saying first that it is an AI and that the call is
   transcribed**.

**A caller ID authenticates nobody.** It can be spoofed, so a call starts as a stranger's, the owner's
own number included. How much more it gets is decided by the server, never by what the caller says,
in [Who is calling](#who-is-calling).

### What turning a number on requires

1. **A carrier number, bought by hand** by somebody allowed to spend (Nate's approval of the spend).
   Some countries ask for a local address or identity documents before they sell one.
2. **A provider route**: for LiveKit, [wire the carrier into LiveKit](#wiring-a-carrier-into-livekit);
   for Twilio, point the number's voice webhook at
   `https://api.gemies.ai/webhooks/twilio/own-number/voice` and its status callback at
   `/own-number/status`, both `POST`.
3. **Record it**: a row in `gemie_call_numbers` (gemie, number, the carrier's id for it).
4. **Switch its country on** ([below](#switching-a-country-on)).

## Who is calling

A gemie's phone answers anybody; what the caller gets depends on three things the **owner** sets in
their signed-in session, and on one thing the phone carrier says about the call.

### Access mode, inherited

`phone_policies` holds the settings at three levels, and a setting left null is "ask the next level
up": **the gemie**, then **its group** (its space), then **the owner's defaults**, then the system's
(which is the safest: `public`, no trusted numbers, no notes about callers, no recording).

| Setting | Values | Effect |
|---|---|---|
| `accessMode` | `public` | Anyone calls and gets only what is public. Trusted numbers change nothing |
| | `mixed` | Anyone calls and gets what is public; a trusted number the carrier vouches for gets more |
| | `owner_only` | Only a trusted number the carrier vouches for is served. Everybody else is told, politely and without anything private, that the gemie takes a message (`take_message`, listed at `GET /calls/phone/:gemieId/messages`) |
| `trustedNumbersEnabled` | boolean | Turns the feature on. Needs the acknowledgement below |
| `perCallerMemory` | boolean | The gemie keeps notes about callers ([below](#callers)) |
| `recording` | `off` | Nothing records audio, so `on` is refused. The opening says "recorded" only when this says so |

`PUT /calls/phone/:gemieId/access`, `PUT /calls/phone-defaults` (the owner's) and
`PUT /calls/phone-groups/:groupId` (a space) set them; `GET /calls/phone/:gemieId/access` answers the
resolved policy, each level, the trusted numbers and the recent unlocks (`PhoneAccessState`). Only
the owner may change any of it.

### Trusted numbers

A number the owner proved they hold. **Only the owner turns the feature on**, and the enable request
must carry `acknowledgedNoticeVersion`, the version of the notice that caller numbers can be faked
(`TRUSTED_NUMBERS_NOTICE`, shown by `GET …/access`); the acknowledgement, when it was given and which
wording are stored. A number joins the list only after a one-time code:

1. `POST /calls/phone/:gemieId/trusted-numbers { phoneNumber }` texts a six-digit code to the number
   (`201 { challengeId, expiresAt }`). Without a sender it answers `503 not_configured` and nothing
   becomes trusted; there is no SMS sender today and none is created.
2. `POST …/trusted-numbers/confirm { challengeId, code }` enters it.

Codes are stored only as a salted scrypt hash, last ten minutes, are sent at most three an hour to
one number and ten a day for one owner, and allow five guesses. A number can be for one gemie or for
all of the owner's. `DELETE …/trusted-numbers/:id` removes one. The sender is the `SmsSender` interface
(`lib/calls/sms.ts`); registering one is code, and paying for one is a decision.

### The carrier's attestation

A trusted number is not enough. The call must also carry STIR/SHAKEN attestation **`A`**: the
originating carrier vouches that the caller is entitled to the number. **Missing, unknown, `B` or `C`
is "not A"**, and the call is a stranger's.

| Carrier / path | Where it is read |
|---|---|
| LiveKit SIP | The SIP participant's attributes, which carry the carrier's header when the trunk or dispatch rule maps headers (`include_headers`): `sip.h.p-attestation-indicator`, `sip.h.attestation-info`, `sip.h.x-attestation` or `sip.h.x-telnyx-attestation`, a value of `A`, `B`, `C` or `attest=A` (`attestationFromSipAttributes`) |
| Twilio | The webhook's `StirVerstat`: only `TN-Validation-Passed-A` is `A` (`attestationFromTwilio`) |
| Telnyx | Through LiveKit, as the header above. Check the header name Telnyx actually sends for your numbers and add it to the list in `domain/phone-access.ts` if it differs |

It is stored on the call (`calls.caller_attestation`) when the call is admitted. The header is only as
trustworthy as who can send it: **limit the LiveKit inbound trunk to the carrier's signalling
addresses** (`allowed_addresses`) so nobody else can present one, and turn on header mapping
(`include_headers`) for the inbound trunk or dispatch rule, or no call will ever be `A`.

### The one gate

`elevateInboundSession(callId)` (`lib/calls/inbound-elevation.ts`) decides, with
`decideTrust` (`domain/phone-access.ts`), whether a call gets the gemie's private side: the mode is
not `public`, trusted numbers are on, the caller's number is trusted, **and** the attestation is `A`.
Every decision about a trusted number is written to `phone_unlocks` (call, number, attestation,
outcome, reason); the owner reads them in `GET …/access` (`recentUnlocks`) and one call,
`POST /calls/phone-unlocks/:id/revoke` ("not me"), removes the number from the trusted list and flags
the event. A caller whose number is the owner's own verified one (`/calls/caller-id`) and who is not
cleared in full is **greeted by first name and nothing more**: it changes nothing the gemie knows or
may do.

### What the gemie remembers on a call

Each item of a gemie's memory (`agent_memories.phone_visibility`) is labelled by its owner
(`PUT /calls/phone/:gemieId/memory/:memoryId/visibility`; `GET …/memory` lists them):

| Label | Said to |
|---|---|
| `shareable` | Anyone who calls |
| `private` | Only a call cleared in full. **Every item is `private` until its owner says otherwise**, and so is every item that existed before |
| `never_by_phone` | Nobody, on any call, a cleared one included |

A record in a special category of personal data (health, religion …) is never `shareable`, whatever
its label. A new item is classified conservatively (`classifyPhoneVisibility`: everything is
`private`, which includes what is personal, health, financial, an address or a contact, and whatever
is unsure), and a revised record keeps its label. This is enforced where memory reaches the call
(`lib/calls/phone-memory.ts`): items above the caller's clearance are never read into the prompt,
and **a phone call has no memory tool** to get around that. A gemie whose memory is Alia's own
(`memoryStore: 'nilo'`) has none of it on a phone line.

### Callers

With `perCallerMemory` on, the gemie may note what a caller tells it (`caller_notes`), keyed by the
caller's number, and says so in its opening. Topics and preferences personalise a later call (they are
in its prompt). **Personal data about a caller** (`name`, `order`, `address`, `appointment`,
`contact`) is never in a prompt and is returned by the tool only once the caller has proved they hold
the number **on this call**: `verify_caller` texts a code to the number they call from and takes what
they read out, or the business's own check says so (`registerBusinessCheck`; none by default).
Unverified callers are never read anything back. Without an SMS sender nobody is verified.

### The opening reflects what is done

The first words (`lib/calls/disclosure.ts`) say it is an AI and that the call is transcribed; they add
"and recorded" when the gemie's `recording` is `on` (never today) and that the gemie may keep notes
when `perCallerMemory` is on, in en, es, ca, fr, de, it and pt.

### Whose data it is

Caller data (notes, messages, unlocks and the inbound calls with their transcripts) belongs to the
**owner**, who is its controller; Oxy is the processor. Each record names the owner
(`data_controller_owner_id`) and, where there is one, the group. `GET /calls/phone-data/export?gemieId=`
returns it, and `DELETE /calls/phone-data { gemieId?, callerNumber? }` deletes it (ended inbound calls
and their transcripts, notes, messages, unlock log). The audit trail (`call_audit_events`) stays,
append-only, as a record of what the service did.

## Consent to be called

A gemie's voice is an AI's, which the law treats as an **artificial voice** (in the United States the
TCPA, as the FCC read it in 2024): calling a number needs **that number's own agreement**.

**The gate.** `call_countries.requires_outbound_consent` says whether a country needs it (seeded
**true for `US`, false for `ES` and `MX`**; `pstn_enabled` is untouched and still false everywhere).
Before a call is proposed, and again when the person approves it, an outbound call to such a country
is refused with `403 consent_required` ("This number has not agreed to receive a call from this
gemie.") unless the destination has an active consent for **this gemie**. It runs whether or not the
country is switched on: [switching a country on](#switching-a-country-on) never bypasses it.

**Scope: one number, one gemie.** `call_consents` has a row per (number, gemie), with the gemie's owner
(the data controller), the source, when it was granted and the evidence. A number that agreed to one
gemie has agreed to nothing about another. There is at most one active row per (number, gemie).

**Only the recipient creates a consent.** Nobody, the gemie's owner included, can grant it for a third
party; there is no route that takes a number to grant one for.

| Source | How | Evidence |
|---|---|---|
| `inbound_call` | The number called the gemie first and the call was admitted | The inbound call's id, its provider and attestation. A spoken "yes, call me back" is a stronger form and is not required in v1; the inbound call alone is the allowed source |
| `app_confirm` | A signed-in person confirms in the app for a number they proved they hold: `POST /calls/consents/:gemieId/confirm` (their verified caller ID, no body) or `POST /calls/consents/:gemieId/code` then `/code/confirm` (a code texted to the number; `not_configured` while there is no SMS sender) | The confirming account, and whether the number was proved by caller ID or by code |

**Revoking is immediate.**

- **Spoken.** The first time the other end of a call with that gemie says stop, "do not call me", "no
  me llames", "ne m'appelez plus" and their translations (en, es, ca, fr, de, it, pt;
  `isStopRequest`), every consent that number gave the owner's gemies is revoked on the spot
  (`revoked_reason: stop_request:<call id>`), the gemie says once that it will not call again, says
  goodbye and hangs up. The word "stop" counts alone or inside a request to stop calling, not inside
  other sentences. It applies to inbound and outbound calls.
- **API.** `DELETE /calls/consents/:id`, by the recipient (the number is their verified one, or they
  confirmed it) or by the gemie's owner: ending a consent is never the dangerous direction.
  `GET /calls/consents` lists what was given to the owner's gemies, `GET /calls/consents/mine` what
  the person's own number gave.

A revoked row is never used again and stays as the record. A new opt-in is a new row. Nothing else
creates a consent: there is no SMS or email consent channel beyond the code above.

## Switching a country on

Phone calls are **off for every country** until somebody turns one on. It is a rollout switch, a row
in `call_countries`, and it gates every phone call in both directions: outbound calls to numbers in
the country, and inbound calls to a gemie's number in it. No row means off. The code, the metering
and the top-ups are ready; a country going live is a data change, not a deploy.

```sql
-- Switch the United States on (the first rollout candidate):
INSERT INTO call_countries (country, pstn_enabled, notes)
VALUES ('US', true, 'Switched on <date> by <who>')
ON CONFLICT (country) DO UPDATE SET pstn_enabled = true, notes = EXCLUDED.notes;

-- Switch it off again:
UPDATE call_countries SET pstn_enabled = false WHERE country = 'US';
```

`provider` on the same row (`livekit` or `twilio`) names the provider that country's calls prefer;
null is the default, LiveKit. The setting is read on every proposal, at approval and on every inbound
call, so a change takes effect at once.

## Wiring a carrier into LiveKit

LiveKit is the default provider. It needs the project's three credentials (`LIVEKIT_URL`,
`LIVEKIT_API_KEY`, `LIVEKIT_API_SECRET`, bound to the API task as secrets) and, as **data**, trunk
rows. Without an enabled outbound trunk the provider is `not_configured` and calls fall through to
Twilio, and without that to `not_configured`.

The first carrier is Telnyx; Plivo may be added later as an outbound-only trunk for the cheapest
routes. Telnyx and Plivo are *carriers behind a LiveKit SIP trunk*, never providers of their own.
(The steps follow LiveKit's SIP guides for Telnyx; check them against the current guide before
doing it.)

1. **At Telnyx** (nothing here is done by code): create a SIP connection for outbound with
   credential authentication (a username and password) and an outbound voice profile that allows the
   destination countries; create one for inbound whose destination is your LiveKit SIP host
   (`<project>.sip.livekit.cloud`); assign the purchased numbers to it.
2. **In LiveKit** (project *Settings → SIP*, or `lk sip …`):
   - an **outbound trunk**: `address: sip.telnyx.com`, the numbers it may present as caller,
     the connection's `authUsername` and `authPassword`;
   - an **inbound trunk**: the numbers it receives, optionally limited to Telnyx's signalling
     addresses;
   - a **dispatch rule** of type *individual* with `roomPrefix: "gemie-in-"` for the inbound trunk,
     so every inbound call is a room of its own;
   - a **webhook** to `https://api.gemies.ai/webhooks/livekit` (project *Settings → Webhooks*): it
     is how a call to a gemie's number is announced, and it is checked with the project's API secret.
     (A sweep also looks for dispatch rooms nobody announced, a few seconds late.)
3. **Insert the rows** that tell Gemies about them:

```sql
INSERT INTO sip_trunks (carrier, direction, livekit_trunk_id, countries, destination_types,
                        numbers, priority, enabled, carrier_usd_per_minute, notes)
VALUES ('telnyx', 'outbound', 'ST_…', '{US,ES,MX}', '{landline,mobile}',
        '{+1…}', 10, true, 0.0, 'Telnyx outbound, set up <date>'),
       ('telnyx', 'inbound', 'ST_…', '{}', '{}', '{+1…}', 10, true, NULL, 'Telnyx inbound');

INSERT INTO sip_dispatch_rules (livekit_dispatch_rule_id, room_prefix, enabled)
VALUES ('SDR_…', 'gemie-in-', true);
```

Routing is a lookup over `sip_trunks`: the enabled outbound trunks whose `countries` and
`destination_types` serve the destination (empty means any), lowest `priority` first. The next
trunk is tried only when one is *down* (a 5xx, or a refusal of our credentials), never because the
callee was busy or did not answer. `numbers` are the E.164 numbers a trunk presents as the caller;
`carrier_usd_per_minute` is the carrier's price on it. **Nothing is seeded**: with no enabled row
there is no LiveKit route, and every trunk starts disabled. A second carrier for a country is
another row with another `priority`.

### What a LiveKit room holds

The gemie and **one** telephone participant, and nobody else. The room is created with
`maxParticipants: 2`; the gemie's token can join that room only, to speak and listen, and
administers nothing; the dispatch rule routes each inbound call to its own room and never to a
person; and anybody who joins that is neither the gemie nor a SIP participant is removed and ends
the call. The audio is the in-app voice path's: the same voice session on PCM16 at 24 kHz.

## Paying for a gemie's phone

The product calls it the gemie's phone: **Gemie phone credit**, **Gemie phone usage**, **Gemie phone
line (monthly)**. Never a number bought, telephony minutes, a calling plan or a SIM
(`gemie-phone-copy.test.ts` holds the words, and that no allowance is ever described as without limit).
Legally it is prepaid service credit usable only on Oxy services: no cash-out, no transfers, no
payment to a third party.

### The balance is the gemie's

Each gemie has its own phone credit. Its owner tops it up and calls draw from it, in both
directions. It is a **gemie scope on the credit-pack purchases that already exist**, not a second
checkout: `POST /billing/credit-packs/checkout` takes an optional `gemieId` (a gemie of the buyer's;
anybody else's answers `403 gemie_unavailable`). When Oxy says the order is paid, the credits become
a **lot** of that gemie's phone credit instead of credits of the buyer's own, under the same
exactly-once rules as every credit-pack grant (the order's status transition, and one lot per order).

| Table | What it holds |
|---|---|
| `gemie_phone_lots` | One lot per top-up: credits, what is left, what a credit cost (from the pack's price), and a snapshot of every price at the time it was bought |
| `gemie_phone_holds`, `gemie_phone_hold_lots` | What a call has set aside, across which lots |
| `gemie_phone_ledger` | Every movement, append-only, one row per event (`dedup_key`) |
| `gemie_phone_periods` | What a calendar month (UTC) has used of the allowance, and of the credit |
| `gemie_phone_accounts` | The gemie's mutex and the owner's monthly limit |

**Oldest lot first, at its own price.** A call consumes the oldest lot first, at the per-minute price
of the moment that lot was bought; when it runs out, the call continues in the next lot at that
one's price. Reservation and settlement both cross lot boundaries.

**Lots are EUR, VAT-included.** A credit is worth what its pack cost (EUR 4.99 for 1,000 credits is
EUR 0.00499 a credit), so a minute at EUR 0.25 costs the same euros whichever pack paid for it.

### Before, during and after a call

1. **Before dialling** (`holdForCall`): the price is looked up and passed through the margin guard;
   three minutes are held, from the plan's allowance first and then from the lots. Not enough:
   `402 phone_credit_required`. The owner's monthly limit reached: `402 phone_spend_cap_reached`. No
   price, or a price that does not cover its cost: `503 rate_not_available`. Nothing is dialled in
   any of them.
2. **During**: the hold is extended two minutes at a time before it runs out. When it cannot be,
   the gemie says one short sentence (its credit has run out, or its monthly limit is reached) and
   the line is hung up gracefully.
3. **After**: the seconds the line was up are charged **by the second** at the per-minute price,
   from the allowance first, then the lots; the rest of the hold goes back. A hold is settled once
   however many report the end (the voice session, the provider's webhook, the sweep); the
   gemie's lock row serialises every ledger write, a lot can never go below zero, and a call that
   outruns its hold records what could not be collected instead of taking it from nowhere. A hold
   nothing settles (a crash between holding and dialling) is given back by the sweep.

Inbound calls are paid the same way, at the price of destination type `inbound`; a gemie with no
funds and no allowance does not answer.

### The plan's allowance and the line

Plans include the gemie phone as data, in the existing plan features
(`internal/providers/lib/seed-features.ts`):

| Feature | Meaning |
|---|---|
| `gemie-phone-included` | The plan includes the gemie phone |
| `gemie-phone-line-fee-waived` | The monthly line fee is part of the plan |
| `gemie-phone-monthly-minutes` | A **fixed** number of minutes each gemie's phone includes every month |

`max` and `ultra` carry the three with the allowance at `0` and the label "TBD - Nate sets"; the
features are hidden from pricing. Cheaper plans have the gemie phone as an add-on, paid from the
gemie's credit. The allowance is **in minutes** (kept in seconds), per gemie, per calendar month
(UTC), and does not roll over; the credit is in credits. A call draws on the allowance first, then on
the credit. The allowance is never open-ended: there is no sentinel and no copy that says so.

The **line** has a monthly fee (`call_rates`, `kind = 'line_fee'`), charged from the gemie's credit
once a month by the renewal job (`lib/calls/line-fees.ts`, started with the call sweep): waived when
the plan waives it, not charged while the country is off or no price may be charged, and
**flagged** (`gemie_call_numbers.line_status = 'fee_failed'`, owner notified) when the credit does
not cover it: the line then neither calls nor answers until a top-up brings it back. Nothing is
released at a carrier. The owner can **cancel at no cost** (`POST /calls/phone/:gemieId/line/cancel`):
renewal stops and the month paid stays usable to its end.

The owner's **monthly limit** (`PUT /calls/phone/:gemieId/spend-cap { monthlyCapCredits }`, `null`
for none) bounds what the gemie's calls draw from its credit in a month, counted when credit is set
aside; the line fee is not counted.

### Prices, and the margin guard

`call_rates` holds every price as **data, versioned**: provider, carrier, country, destination type
(`landline`, `mobile`, `inbound`; none for a line fee), the retail price (EUR, **VAT included**, in
micro-euros), the three costs in USD micro-dollars (the platform, the voice model, the carrier) and a
`status` (`proposal` is a placeholder awaiting Nate's price). A change is a new row with a later
`effective_from`; nothing is overwritten.

**The guard** (`phone-rates.ts`, `domain/phone-billing.ts`): net of VAT, the retail price must be at
least the cost in euros times `1 + min_margin`:

```text
retail_net = retail_incl_vat / (1 + vat_rate)      -- call_vat_rates, by the route's country
cost_eur   = (platform + voice_model + carrier) × usd_to_eur   -- call_fx_rates, stored by hand
require retail_net >= cost_eur × (1 + min_margin)  -- call_settings.min_margin, 1.0 = twice the cost
```

Everything it reads is data: no live exchange rate, no environment. It is enforced twice:

- **When a price is written** (`writeCallRate`, or `bun src/scripts/set-call-rate.ts`): a price that
  does not pass is refused, with the numbers.
- **When a call is sold** (`sellableRate`): a price that does not pass, or a missing one, or a
  missing exchange rate, refuses the paid call (`rate_not_available`) and raises an `error`-level
  `calls.margin_breach` event (rate id, net retail, cost, required) that the log alerting reads. A
  breach **never changes a price**.
- **When a call is settled**: the cost is read from what the provider reported for the call
  (`calls.provider_cost_usd`, the carrier's own record) and falls back to the stored cost when there
  is none yet; if what was charged for the seconds paid from credit does not cover it with the
  margin, `calls.margin_breach` is raised again.

**A price people already pay changes with 30 days' notice**: `writeCallRate` refuses a retail change
that takes effect in under 30 days, keeps the old version, and tells everybody who holds credit or a
line (an `oxy_service` notification, "Gemie phone: a price is changing"). A first price, or a
change of cost alone, may take effect at once. A lot keeps the prices it was bought at.

The seeds (migration `0205`) are placeholders marked `proposal`: usage EUR 0.25 a minute and the line
EUR 3 a month, VAT included, for US, ES and MX on LiveKit through Telnyx; the voice model's USD 0.08 a
minute is as given, and the platform and carrier costs are placeholders to confirm against the price
lists. With `min_margin = 1.0`, USD to EUR at 0.95 and Spain's 21% VAT, **every seeded row passes**,
but the Spanish usage price only while the whole cost stays under about USD 0.1087 a minute: at the
top of the range (USD 0.12) it would not (`phone-rates.pgdb.test.ts`).

### VAT

The price of a top-up is the credit pack's: sold by Oxy on its own Peable merchant, tax-inclusive,
with automatic tax and the billing address collected at checkout
([credit-purchases.md](./credit-purchases.md)). Gemies adds no tax system: the prices here are
VAT-included, the guard removes VAT to judge them, and who is charged how much tax (consumers at
their country's rate, a business with a valid VAT ID under reverse charge once VIES validates it)
is the checkout's, on Oxy's side. What that checkout does about VIES, `tax_id_collection` and
registrations is in the report of this change, not in this repository.

### Emergency calls

Gemie phone **never** dials an emergency or service number. A number matching a national emergency
or short code for the United States, Spain or Mexico, with or without a country code, a `+`, a `00`
or punctuation (`112`, `+34 112`, `911`, `1-911`, `988`, `933`, `061`, `091`, `066`, `089`, and the
rest of `emergency_numbers`) is refused before anything is proposed: `422
emergency_number_not_supported`, "Gemie phone does not support emergency calls". The list is data
(`emergency_numbers`, by country, `*` for all) over a floor in code, so a missing table can never let
one through. `GemiePhoneState.emergencyCalls` is always `{ supported: false, notice }`: a client
shows the notice where a gemie's phone is set up, and the terms say the same.

### The switch for a country

See [Switching a country on](#switching-a-country-on). Seeded: `US`, `ES` and `MX`, all **off**. `US`
is the first rollout candidate; `ES` stays off until Oxy has a Spanish address and a CIF.

## Ending a call

The gemie hangs up by itself in two cases, both through the same path
(`lib/voice/call.ts`, "hanging up"):

1. **The person wraps up.** `lib/voice/end-of-call.ts` reads each final transcript of theirs. It
   matches only when the last clauses are goodbyes and small talk and nothing else ("vale, hablamos
   luego", "thanks, bye"); "de eso ya hablamos", "nice to see you" and questions do not.
2. **The gemie uses `calls` with `action: 'hangup'`.**

Then the goodbye is allowed to finish and to play out, and the session closes with
`endedBy: 'gemie'`. Anything else the person says in the meantime calls the ending off, and the
call never closes while they are speaking. If no goodbye comes within 10 s it closes anyway.

This holds for every voice session, the ones the person started included, and for phone calls, where
it is whoever was called who wraps up.

## Limits

| Limit | App | Phone |
|---|---|---|
| Ring | 45 s | 30 s |
| Live calls per person | 1 across both | |
| From one gemie, for one person | 3 an hour, 10 a day | 3 an hour, 8 a day |
| For one person, all gemies | 6 an hour, 20 a day | 5 an hour, 15 a day |
| To one number, for one person | | 3 a day |
| Proposals | | 10 an hour, each waiting 10 minutes |
| Longest call | 30 minutes | 10 minutes |
| Silence | 2 minutes | 1 minute |
| Number verifications | | 3 an hour and 5 a day per person, 3 a day per number |

Both channels need the plan's voice mode. In the app, answering costs credits per minute like any
voice call; ringing and being missed cost nothing.

## What is stored

`calls` (one row per call) and `call_transcript_entries` (migrations `0198`, `0201`);
`call_caller_ids` and `call_audit_events` (`0201`); `gemie_call_numbers` (`0202`, empty); `sip_trunks`, `sip_dispatch_rules` and `call_countries` (`0204`); the gemie's phone credit, `call_rates` and their data (`0205`). Clearing or deleting a conversation removes the
transcripts of its calls; deleting a gemie removes its calls once their credits are settled. The
audit trail stays.

## UI integration checklist

What a client still has to build. The API side of each is live; none of it is drawn by the app on
`main`.

**Calls from a gemie (app channel)**

- [ ] **Incoming call screen.** On a `call` frame with `channel: 'app'` and `status: 'ringing'` (and
      from `GET /calls?live=true` on a cold start): show the gemie, `purpose`, accept and decline.
      Stop on any later frame for that `call.id`. Decline is `POST /calls/:id/decline`.
- [ ] **Native incoming calls.** The CallKit provider and Android service in #222
      (`modules/gemie-system-call`) only place outgoing calls. Ringing a locked or closed device needs
      incoming CallKit / `ConnectionService` and a VoIP-style push (PushKit, high-priority FCM). The
      API sends a normal push today (`type: 'gemie_call'`); a VoIP push also needs API work.
- [ ] **Pass `callId` through.** `useVoiceRoom` and `VoiceCall` accept it (SDK 10.15.0).
      `VoiceSessionProps`, `VoiceSession` and `useVoiceLauncher` do not yet.
- [ ] **No ringback when answering.** `useVoiceLauncher` in #222 plays the outgoing ringback when a
      Gemie call opens; skip it when there is a `callId`.
- [ ] **Alia calls too.** `isGemieCall` in #222 excludes Alia, so a call from Alia
      (`agentId: null`) would draw the inline voice bar instead of the call screen.
- [ ] Optionally show `endedBy: 'gemie'` on `session.closed` as "the gemie hung up".

**A gemie's phone, owner side** (all live in the API, none drawn by the app)

- [ ] **Access.** Per gemie, group and owner: mode, trusted numbers, notes about callers. The enable
      switch shows `notice.text` and sends `notice.version` back.
- [ ] **Trusted numbers.** Enter a number, a code arrives by text, enter it. Show `not_configured`
      while there is no SMS sender. List with "remove".
- [ ] **Unlocks.** Recent calls from trusted numbers with the attestation and the outcome, and a
      one-tap "not me" (`POST /calls/phone-unlocks/:id/revoke`).
- [ ] **Memory labels.** Each memory item `shareable`, `private` or `never_by_phone`.
- [ ] **Messages** callers left, and **export / delete** of what callers left.
- [ ] The **emergency notice** (`emergencyCalls.notice`) where a phone is set up.

**Phone calls**

- [ ] **Approve or decline a proposal.** On `call.proposed` (and `GET /calls`, `status: 'proposed'`,
      linked from the `gemie_call` notification): show `to`, `from`, `purpose`, the gemie and
      `proposalExpiresAt`; approve with `POST /calls/:id/approve { voice }`, decline with
      `/decline`. Show `error.code` when approval is refused. Never approve without the person's tap.
- [ ] **Verify a caller ID.** A settings screen over `GET /calls/channels` and `/calls/caller-id`:
      enter a number, show the `validationCode` large with "answer the call and type this", poll
      while pending, show the verified number, allow removing it. Hide it for `not_configured`.
- [ ] **During and after a phone call.** Live status from the `call` frames, a hang-up button
      (`POST /calls/:id/hangup`) and the transcript afterwards.

**Before #222 merges**

- [ ] Renumber its migrations (`0198`–`0200` there) after the ones on `main`, with
      `oxy-db-rebase-migrations`.
- [ ] Bump `@gemies/sdk` past the version on `main` (it also claims `10.15.0`) and merge the changes
      in `useVoiceRoom.ts`, `voice-call.ts` and `voice-protocol.ts`.
