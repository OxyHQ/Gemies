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

Two things are charged. The gemie's AI minutes, as any voice call. And the telephone minutes, at
Twilio's price for that number, read at approval: the longest call (10 minutes) is held, then
settled from the duration Twilio reports, in whole minutes; a call that never connects is refunded.
Other Twilio fees are not passed on.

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
- no SMS relay to a person's phone, and no SMS at all;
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

**Nobody is recognised by their caller ID.** A caller ID is spoofable, so it authenticates nobody:
every inbound call, including one from the owner's own verified number, gets the gemie's **public**
side only. No memory, no conversation history, nothing the owner told it, no owner-private tool
(its only tool is hanging up); the owner's profile is not even read. The gemie treats whoever it
talks to as a stranger, says it cannot confirm anyone's identity on a phone line, shares nothing
private (it offers to take a message), and, whoever calls, never makes a payment, a purchase or a
commitment, changes a setting or an account, or reads out a secret. What the owner has with their
gemie is in the app, where they are signed in.

The call record notes, for the log and for how the call is shown, when the caller ID equals the
owner's verified number (`call.placed` audit detail `caller_id_matches_owner`). That hint changes
nothing the gemie is given or may do. `lib/calls/inbound-elevation.ts` is the documented place a
stronger proof of who is on the line (for example the owner approving "that was me" in the app)
would plug in: `elevateInboundSession(callId)` **denies every request today** and is not built.

### What turning a number on requires

1. **A carrier number, bought by hand** by somebody allowed to spend (Nate's approval of the spend).
   Some countries ask for a local address or identity documents before they sell one.
2. **A provider route**: for LiveKit, [wire the carrier into LiveKit](#wiring-a-carrier-into-livekit);
   for Twilio, point the number's voice webhook at
   `https://api.gemies.ai/webhooks/twilio/own-number/voice` and its status callback at
   `/own-number/status`, both `POST`.
3. **Record it**: a row in `gemie_call_numbers` (gemie, number, the carrier's id for it).
4. **Switch its country on** ([below](#switching-a-country-on)).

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
`call_caller_ids` and `call_audit_events` (`0201`); `gemie_call_numbers` (`0202`, empty). Clearing or deleting a conversation removes the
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
