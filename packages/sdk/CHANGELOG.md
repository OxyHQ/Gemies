# @gemies/sdk

## 10.27.1

- The chat dialog's conversation bar (back, the gemie, the menu) sits above the thread instead of
  floating over it. A reply only a little taller than the sheet, which a window resized narrower
  makes by re-wrapping it, was left scrolled to its end with the first message under the bar's
  buttons until the person scrolled up. The thread now starts at the bar's foot at any width, and
  keeps its place at the bottom while the window, the bar or the reply resize.

## 10.27.0

- Partial host translations can return a missing key unchanged to use the chat’s active locale.
- Ask providers accept localized `welcomeCards` for Alia. Opening the stack leaves the
  keyboard closed. Choosing a card folds it and puts its prompt in the editable composer.
  Cards stay readable while a draft is in progress, with insertion disabled.
- Recent conversations share the stack's scroll area. Other agents keep their own welcome.
  The stack loads with the Ask sheet and stays out of entries without an Ask provider.

## 10.26.0

### The chat dialog as a support desk: one gemie, for a visitor too

- `GemieChatSheet` (and `GemieRuntimeProvider`, around any other chat of this package) takes
  `support: { agentId, name, credential?, footer?, draft?, onRequestHuman?, onHandoff? }`. The chat is locked
  to that gemie and has nothing but the conversation: no realtime socket, voice, dictation,
  attachments, models, reactions, votes, sharing, approvals or other gemies. It is the option that
  restricts the chat, never the gemie's id.
- With `credential: { getAccessToken, extraHeaders?, onSessionExpired? }` every request carries the
  host's token and headers, never cookies, and the page needs no `OxyProvider` and no Oxy session. A
  401 `support_session_required` calls `onSessionExpired` once. A new token is a new visitor, so a
  message refused in the old conversation is sent in a new one. Without `credential`, the same dialog
  uses the signed-in person's Oxy session.
- A line under the composer always says the gemie is an AI, with "Talk to a person", in 15
  languages. It does not wait for a request. `onRequestHuman` gets the conversation for the host's own
  form; the `footer` stands out when a limit answers (`alia.support`), and `onHandoff` hears of a ticket
  the gemie opened (`alia.handoff`).
- The whole dialog speaks 15 languages (ar, bn, ca, de, en, es, fr, hi, id, it, ja, ko, pt, ru, zh):
  the one of `labels.locale`, which the host passes from its page, else `BloomProvider`'s. What a host
  puts in `labels` still wins. An ordinary chat keeps English and Spanish.
- A support turn that fails says so in that language, never in the server's or the browser's words: too
  many messages, a message that is too long (with no Retry: the same words would be refused again), or
  the reference the team can trace it by.
- The support tools have names in the work log ("Searching the help centre").
- `support.draft` opens the dialog with words in the composer, unsent: what the person wrote in the
  host's own box. Only into an empty composer, once per opening.
- It needs an API with support sessions on `/v1` (Gemies ADR 0054). Nothing changes without `support`.
- A failed turn names the gemie that could not answer, where it always said "Alia": the copy of
  `chat.turnFailed` and `chat.turnInterrupted` takes `{{agent}}`.

## 10.25.0

- A turn refused for a usage limit (out of credits, a model outside the plan, a rate limit) is no
  longer left with only a "Your message couldn't be sent" toast. `GemieChatContent` draws a notice
  over the composer when the host passes no `renderUsageLimit`: it says what happened, with an
  "Add credits" or "Upgrade plan" action (the Gemies web app) and "Not now", which only opens the
  composer again. The person's words are back in it, so sending again is the retry and never
  duplicates the message. Hosts keep `renderUsageLimit` to draw their own.
- A new conversation whose first message is refused for a usage limit stays open under that
  notice (with the words in its composer) instead of being deleted and closed.
- The notice's words are `usageLimit.*` keys of `labels.t`, so a host translates them like the rest
  of the chat's copy (English and Spanish ship in the SDK).- The default assistant's avatar label and alt text, the composer's placeholder and a conversation
  export's default heading say Gemies, not Alia. A gemie the server names keeps its own name.

## 10.24.1

- `@gemies/sdk/ask`, `/ask/lean` and `/ask/text` now show the sheet as soon as its module
  arrives, avoiding React 19's delay on first open. `preload={false}` keeps the module
  out of startup. A failed background load can be retried on the next press.

## 10.24.0

- `useAskGemie()` offers `askDraft(text)` and `canSuggestDraft` on every Ask entry, including
  `@gemies/sdk/ask/lean`. A suggestion fills the empty composer for review. Existing work stays
  intact and the person still chooses when to send.
- Lazy Ask providers accept `preload={false}` to fetch the sheet only when requested.
- `openLauncher(origin, draft?)` opens from the pressed button on Bloom versions supporting
  sheet origins. Pressing a second launcher resumes the same minimized session from that button.
- `useAskGemieLauncher({ visible })` follows the current reader's minimized reply or voice call.
  `useAskGemie()` adds `startVoice()`, `minimize()`, `resumeSession()`, `toggleMute()` and
  `endVoice()`. A voice call can be minimized only to a visible control. Dismissal, losing that
  control while minimized, switching accounts or leaving the foreground releases the call.

## 10.23.0

- The connectors store is public. A visitor who is not signed in sees the catalogue, read-only: names,
  icons, descriptions and badges, with "Sign in to connect" on each action (the connectors catalogue,
  `GET /mcp/registry`, now answers without a session, and the API must be deployed first).
  `useConnectorStore` reads it with or without a session and no longer reports `isSignedOut`;
  `useConnectorAccess()` says whether connecting is available (`signedIn`, `signedOut`, `pending`)
  and opens the sign-in only when the person chooses an action. `GemieApiRequest.publicRoute` sends a
  request through the linked client's session-optional lane.
- Copy: `gemie.connectors.store.signInToConnect` replaces `gemie.connectors.store.signedOut` and
  `gemie.connectors.store.signIn` (both added in 10.22.2, now unused).

## 10.22.2

- The connectors store no longer says "No connector is available right now." to a signed-out
  visitor. The catalogue (`GET /mcp/registry`) answers only a signed-in person, so it was never asked
  and the list stayed empty. The store now shows a sign-in prompt (`useConnectorStore` reports
  `isSignedOut`) and the loading skeleton while the session is still being restored. New copy keys:
  `gemie.connectors.store.signedOut` and `gemie.connectors.store.signIn`.

## 10.22.1

- Accept `@oxy.so/services` 18.x alongside the existing React releases. The SDK still imports
  the same `@oxy.so/services/ui/client` entry point.

## 10.22.0

### Alia's conversations read the same whichever way the wire names her

The API is moving to name a conversation's real gemie (ADR 0034 §6): Alia's own conversations will
carry her gemie's id (`ALIA_GEMIE_ID`) instead of `null`, and only a room (a group, a space's room, a
conversation between gemies) carries `null`. Conversations that enter the SDK (the list, one
conversation, a new one, the realtime `conversation` event) read her id back as `null`, so an app
built on this SDK sees no change across the switch. `legacyConversationAgentId` is exported for an
app reading the wire itself. Update to this version before the API switches.

## 10.21.0

### An edit names where the conversation is cut back

Editing a question and asking for an answer again send `truncateFrom` (the id of the question) with the
turn: the API now cuts the stored conversation back only when a turn names the cut, and otherwise only
adds the new message and the reply, whatever history a turn carries. `SendOptions` gains `truncateFrom`.
A cut whose turn was stopped or failed rides the thread's next turn until one is stored.

## 10.20.0

### Consent to be called

`@gemies/sdk/calls` gains the `consent_required` error code and `CallConsent`. Where a country needs it
(the United States, for an AI voice), a gemie only calls a number that agreed to hear from that gemie:
the recipient opts in by calling the gemie first or by confirming in the signed-in app
(`POST /calls/consents/:gemieId/confirm`, or with a texted code), and withdraws it at once, in the
app (`DELETE /calls/consents/:id`) or by saying so on a call.

## 10.19.0

### Who may call a gemie, and what they may hear

`@gemies/sdk/calls` gains `PhoneAccessState` and `PhoneAccessChange` (access mode `owner_only | public
| mixed` inherited gemie, group, owner; trusted numbers with a spoofing notice to acknowledge and a
texted code to add; the unlock log with a one-tap "not me"; per-caller memory), and
`PhoneVisibility` (`shareable | private | never_by_phone`) for each memory item of a gemie. A caller ID
authenticates nobody: a call opens a gemie's private side only from a trusted number the carrier
attests as A.

## 10.18.0

### A gemie's phone

`@gemies/sdk/calls` gains `CallWire.provider`, the `GemiePhoneState` of `GET /calls/phone/:gemieId`
(the line, its "Gemie phone credit", the plan's fixed monthly allowance and the owner's monthly
limit), and the error codes `rate_not_available`, `phone_credit_required`, `phone_spend_cap_reached`
and `emergency_number_not_supported`. Emergency calls are not supported: show
`GemiePhoneState.emergencyCalls.notice` where a phone is set up. Credit-pack checkout takes an
optional `gemieId` to top up a gemie's phone credit instead of the buyer's own.

## 10.17.0

### Phone calls are switched on per country

`@gemies/sdk/calls` gains the `pstn_not_enabled` error code (phone calls are not available in that
country yet), and `CallChannelsState.own_number.status` is now `available` or `not_configured`.

## 10.16.0

### Phone calls a person approves

`@gemies/sdk/calls` gains the `proposed` and `expired` statuses and their events,
`proposalExpiresAt`, the `remote_hangup` and `busy` end reasons, the phone error codes, and the
shapes of the channel and caller ID routes (`CallChannelsState`, `CallerIdState`,
`StartedCallerIdVerification`). The contract and what a client still has to draw are in Gemies
`docs/calls-api.md`.

## 10.15.0

### A gemie can call

A gemie's call rings as a `call` frame on the realtime connection, and is answered by opening the
voice session with its id: `useVoiceRoom({ callId, conversationId, agentId })`. The new
`@gemies/sdk/calls` entry carries the shared types (`CallWire`, `CallEventData`, statuses, end
reasons and error codes). The voice protocol gains `assistant.speaking`, `endedBy: 'gemie'` on
`session.closed` when the gemie hung up, and the `call-unavailable` error. The contract is Gemies
`docs/calls-api.md`.

## 10.14.0

### What a coding agent's turn changed, and the way back

A turn that carries a checkpoint (Gemies ADR 0052) shows its changes once, in the "N files changed"
chip, and not as a step of the work log. The diff viewer now draws a tree of the changed files above
the diffs, and pressing a file opens its diff. From a checkpointed turn the viewer also offers the
whole conversation's changes and, where Gemies allows it, reverting to before the turn, after asking.

Two optional host callbacks carry what the SDK cannot ask `/v1` for: `listTurnCheckpoints` and
`revertTurnCheckpoint`. Without them a turn's diffs still show, from the thread alone. New copy under
`chat.checkpoints.*` and `chat.fileTree.*`.

## 10.13.0

### A usage limit says when it resets

`UsageLimitDetails` carries `resetsAt` (ISO 8601) and `autoResume`. A model provider's usage limit
(`details.limitType: 'provider_usage'`, exported as `PROVIDER_USAGE_LIMIT_TYPE`) is now raised as a
`UsageLimitError` of type `rate_limit` instead of a failed turn. When `autoResume` is true the
server has kept the message and answers it after the reset, so the send ends `sent` and the message
stays in the thread rather than going back to the composer. The plan window's `details` and
`suggestedAction` now also arrive on the open stream.

## 10.11.0

### Error rows name the request

Every error body and stream error frame of the API now carries `traceId`, the id its logs are
written under (for a chat turn, the same value as the run `reference`). The line under a failed
turn ends in `Ref <id>` for a refused request too, after the server's message, and for a request
that failed outside the turn (`Something went wrong! · Ref req_…`). A turn that failed still reads
`CODE · Ref <reference>`. `failureDetail` (`@gemies/sdk/model`) takes `message` and `traceId`.

## 10.10.0

### Comments on diff lines go with the next message

In the diff viewer, a line number picks its line (a second one, or a drag on the highlighted view,
covers a run) and takes a comment. The comment shows under its last line and as a chip over the
composer, and the next message sent carries it: file, lines, the excerpt of the diff and the words.
Removing the chip (or the note under the line) takes it out. A message may be only comments.

- **How it travels.** No new API: each comment is a `<diff_comment …>` block after the person's
  words in the message text (`composeTurnText` / `splitTurnText`, exported from
  `@gemies/sdk/model`). The thread draws a sent comment as a card, not as the block; editing a turn,
  or a send that fails, gives the comments back as chips. Surfaces that read the raw text of a
  message see the block.
- **Draft.** Comments live in the composer draft (`ComposerDraft.diffComments`), per account and
  conversation, in memory like the rest of it. `EditedTurn` now needs `diffComments`.
- **Renderers.** `GemiePatchViewProps` gains `annotations` (what to draw under which line),
  `selection` and `onSelectLines`. A host renderer that ignores them draws as before and takes no
  comments.
- **Composer.** `GemieComposer` takes `diffComments` and `onRemoveDiffComment`.
- Read-only threads (a shared conversation, one between gemies) take no comments.
- Find in the conversation and the list of turns read a sent comment as its card does (file name and
  words), not as the block.
- `processMessage` reads a message once: text full of unclosed `[TAG` markers no longer takes
  quadratic time. A tag whose attributes hold a `[` is now left as written.
- New words: `chat.diffComments.*` (en, es).

## 10.9.0

### Find, jump to a turn, and where a follow-up is

- **Find in the conversation.** `GemieChatState.openFind` (⌘F on a Mac, Ctrl+F elsewhere on web)
  opens a bar that searches the words the loaded messages show, whatever their case or accents,
  starting on the newest match. Enter goes to the one above, Shift+Enter below, Escape closes. The
  current match is outlined and scrolled to, above the mounted window too. History not paged in yet
  is not searched, and the bar says so; `openSearch` still searches a whole thread on the server.
  While a chat on screen offers find, the browser's own does not open (it cannot see unmounted rows).
- **Jump to a turn.** `GemieChatState.openTurns` lists the questions, newest first, and a thread of
  six turns or more has a button for it at its edge.
- **Where a follow-up is.** A line over the composer says when a new conversation's first message is
  waiting to be sent, and when a reply to a waiting agent is on its way. `GemieComposer` takes it as
  `followUp`, and `ApprovalActions` gained `steering`.
- A shared (`readOnly`) conversation's replies can be copied.
- The thread's search and the new panels open under the floating header rather than behind it.
- New words: `chat.find.*`, `chat.followUp.*`, `chat.turns.*` (en, es). A host with its own `t`
  adds them.

## 10.8.0

### A plan to keep, and a question answered by keyboard

The plan card (`PlanPreviewCard`) folds away and back (remembered while the card is mounted), copies
its plan as Markdown, and downloads it as a `.md` file (the share sheet on a phone). New words:
`planCard.*` (en, es). `deliverMarkdownFile` is now exported from `@gemies/sdk/runtime`, for a host
that hands a Markdown document of its own to the person.

On web the question card (`QuestionCard`) is a full keyboard flow:

- It takes the focus when it appears and nothing else holds it. From an empty composer, ↑ moves into
  it.
- ↑ and ↓ (and Home, End) move between the answers. Enter, Space and the digits pick, as before.
- ⌘/Ctrl+Enter is Next, or Done on the last question.
- Escape dismisses it, as its corner button does. In a free-text field with something typed, the
  first Escape only leaves the field.
- A held key counts once. After a keyboard answer or dismissal the focus returns to the composer;
  after a tap or a click it is left alone.

Touch and pointer behave as before. `QuestionCard` takes `autoFocus`, `onReturnFocus` and a `ref`
(`QuestionCardHandle`), and `GemieComposerQuestions` takes `autoFocus`; `GemieChatContent` sets it
while its chat is on screen.

## 10.7.0

### A turn is sent once

Every chat turn request now carries an `Idempotency-Key` equal to the turn's own id, the id the
server already names the turn by. A request that reaches the API twice (a replay after a token
refresh, a dropped response, a retry through another instance) starts the turn once. When the server
answers the second one from its receipt (`Idempotency-Replayed: true`), the SDK resumes the first
request's stream (`GET /v1/chat/turns/:turnId/stream`, 10.3.0) from its beginning. If that stream
cannot be followed to its end, the person's message is kept and no Retry is offered, since it would
send the message again. Requires the API of ADR 0049, which lists the header in CORS and answers
the replay.

## 10.6.0

`isDeviceModelId` also accepts `computer/<model>`, the ChatGPT on the person's own computer that
Gemies lists with their device models when it is switched on and its daemon is connected: it is
kept as the choice while connected and replaced by `auto` when it is not, like a `local/` model.

## 10.5.0

### A coding agent's work, as one row, with a command's output

A turn in which a coding agent on the person's computer (Codex, Claude Code, OpenCode) used tools
now draws ONE work row, "Worked for 12s · 5 steps", closed until pressed (`AgentWork`; the pure
model is `buildAgentWork`, exported from `@gemies/sdk/model`). Open, each step is a line: its glyph,
what it is (the command, the path), where it stands (running, done, failed, declined, stopped) and
how long it took. Domain cards (weather, charts…) and a model's own tools draw as they did; only an
external agent's steps (`ext_…` call ids) are grouped.

A command's line opens to its output (`CommandOutput`): monospace, terminal escapes removed, tail
following with "Jump to latest" once the reader scrolls up, "Earlier output not shown" when it was
cut to its tail, and Copy. A running command's output is followed live on the new realtime topic
`step-output:<conversation>:<call>` (`useStepOutput`, the `step.output` signal) **only while its line
is open**; a closed line receives its status alone, and a finished command shows the output stored
with it, so it reads the same after a reload.

`useRealtimeTopic` takes the signal `type` it listens for (default `agent.activity`). Needs an API
that carries command output (this release's `@alia/api`); against an older API the steps are drawn
without output. New words: `work.*` (en, es).

An edit step whose call carries the files it changed opens the diff viewer (10.2.0) on that step's
files; the turn's "N files changed" chip stays, opening it on all of them.

## 10.4.0

### Richer answers to a coding CLI's permission questions

A coding CLI (ADR 0043 §5) asks to run something on the person's computer and the turn waits. The
question now offers more than allow and deny, and shows in two places that answer together.

- **Decisions.** `ApprovalDecision` is `allow`, `allow_session` (this tool on this exact path or
  URL, for the rest of the conversation's session; offered only where the server can scope it, so
  not for shell commands today), `deny` and `cancel` (deny, and stop the turn).
  A denial can carry `feedback`, words the agent is told. When the agent supplies its own options
  (`ApprovalOption`), their ids and labels are shown and sent back unchanged (`optionId`); the
  built-in ones are named in English and Spanish (`chat.approval.option.*`). Every question can be
  declined.
- **In the thread and above the composer.** The timeline's card lists the answers; the composer docks
  a compact `ApprovalBar` (who is waiting, what they would run, the answers), and on web `Y` approves,
  `A` allows for the session and `N` declines, once per press, only on the chat on screen and except
  while typing. Both answer through
  one `useApprovalActions`, so an answer is sent once however many places show the question.
- **A reply declines.** While a question waits, text typed in the composer and sent declines it and
  goes to the agent as the feedback. The field's placeholder and the bar say so; Stop gives way to
  send while there are words to send, and comes back when there are none.
- **Nothing stays open.** When a turn ends — answered, stopped, failed, the connection lost — every
  question still waiting is settled (`ended`, or `cancel` when the person stopped it), so no card
  stays pressable for a request nobody waits on. A question answered by the person's earlier
  "allow for this session" reads as such (`auto`).
- **Host.** `onApprovalDecision(requestId, agentId, decision, details?)` takes the wider decision
  and `{ optionId, feedback }`; it rejects with `ApprovalExpiredError` for a question no longer open
  (a 404, or a 409 for one answered differently elsewhere). New optional `listApprovalGrants` and
  `revokeApprovalGrant` let the thread list what was allowed for the session and take each back;
  without them nothing is listed. A host written against 10.3 keeps compiling and carries the wider
  decisions to Gemies as they are; it forwards no `details` until it takes them.
- `chat.approval.allow` and `chat.approval.deny` are gone (use `chat.approval.option.allow` and
  `chat.approval.option.deny`); `stillPending` is gone, since a new turn starts with none.

## 10.3.0

### Chat streams resume after a dropped connection

When the connection that carries a turn drops (a network switch, a sleeping tab, a proxy closing an
idle socket), `useConversationStream` no longer fails the turn. The server numbers every frame of a
turn (the SSE `id:`) and keeps the newest ones; the client remembers the last number it applied and,
on a stream that ends without `[DONE]` or fails mid-read, reconnects to
`GET /v1/chat/turns/:turnId/stream` with exponential backoff and jitter and carries on. A frame it
already has is dropped by its number, so a delta is applied once. When the server cannot replay what
was missed (the cursor is older than its buffer, or the turn finished meanwhile) it sends one
`alia.snapshot` of the turn instead, which the client applies idempotently over the reply it is
drawing. The turn is failed only once the resume is refused or its attempts are spent, and then as a
cut stream always was: `hasUsableStreamOutput` decides whether the person keeps an answer.

A server that does not number its frames is read exactly as before. Nothing is added to the public
API: the reconnect lives inside the hook.

## 10.2.0

### The files an agent changed, as a diff

A turn in which an external agent (Claude Code, Codex, OpenCode) edited files now ends with a
"N files changed +X −Y" chip under it, and the chip opens a viewer: one section per file with its
`+`/`−` counts, folding on its own and all at once, copying its path, with a choice of unified or
split layout where the host's renderer has both, and line wrapping. The patches come from the edit
call's tool result (`changes`, one standard `diff --git` patch per file, made by the server from
whatever each CLI recorded). A file with no patch says why: binary, too large to keep, or never
recorded by the agent.

The SDK draws a patch itself, as numbered monospace lines with the added and removed ones tinted,
on every platform, a page of 400 lines at a time. A host that wants more passes `fileDiffRenderer`
to `GemieChatContent` (`{ PatchView, layouts }`, typed `GemieFileDiffRenderer`): the Gemies web app
brings `@pierre/diffs`, with syntax highlighting in a worker pool and a split layout, which the SDK
does not depend on. `PatchLines` is exported as the fallback for a host's own renderer while it loads.

`@gemies/sdk/model` carries the data side: `fileChangesOf`, `turnFileChanges`, `fileChangeTotals`
and `patchLines`.

## 10.1.0

### `@gemies/sdk/ask/lean`

A new entry: `@gemies/sdk/ask` whose sheet brings no chart cards of its own. The host passes
`chartCards` (`{ LineChartCard, BarListCard }`, typed `GemieChartCards`) to its `GemieAskProvider`,
and the conversation draws a market or FairCoin quote and a generated chart with them. An app that
draws the same cards on a lazy screen of its own loads them once, through its own `import()`,
instead of having them shared between that screen's chunk and the sheet's and hoisted into its
first paint (`__common.js`) on web. Without `chartCards`, a quote says its price in words and a
generated chart is not drawn.

Every other entry draws as before, with Bloom's cards: they now come from one module
(`components/charts/default-chart-cards`) that the root, `@gemies/sdk/text` and the default ask
sheets import. `scripts/check-entry-isolation.mjs` holds that every entry that draws the chat
brings them, that no other SDK module imports `@oxy.so/bloom/chart-cards`, and that
`@gemies/sdk/ask/lean` never reaches them, not even behind its lazy sheet.

`GemieChatSheet` and `GemieChatContent` take `chartCards` too, over the entry's own.

## 10.0.0

Built on `@oxy.so/services` 15. The runtime's own data moved off React Query onto
`@oxy.so/bloom-data`, in the store Services' `OxyProvider` opens for the signed-in account: an
account switch never shows the previous account's conversations, collections, threads or
connections, and an answer that lands for an account that was left is dropped. The SDK has no React
Query left.

It also takes Bloom 23 and leaves NativeWind: the chat's components style through React Native
styles and Bloom's colour tokens (`createTokenStyles` from `@oxy.so/bloom/theme`) and pass no
`className`, which Bloom 23 no longer takes. They draw as on Bloom 22: each converted element was
rendered before and after, light and dark, native and web. An app needs no NativeWind,
react-native-css or Tailwind for the SDK.

It carries 9.2.0's thread work too: a coding CLI's permission request is answered from the
conversation: the thread draws the question and the host answers it through `onApprovalDecision`
(Gemies ADR 0043 §5).

### Peers

- **Breaking:** `@oxy.so/services` `>=15.0.0 <16`; Services 14 is no longer supported.
- **Breaking:** `@oxy.so/bloom` `>=23.0.0`.
- **Removed:** `nativewind` (optional) and `react-native-css`, and the `clsx` and `tailwind-merge`
  dependencies.
- **Added:** `@oxy.so/bloom-data` `>=0.1.0` (Services 15 requires it too).
- **Removed:** `@tanstack/react-query`. An app that uses React Query itself declares it itself.

### The account's data (`@gemies/sdk/runtime`)

- **Records and lists:** `Conversations` (a conversation's row), `ConversationMessages` (its
  messages, once it was read, with its row as a ref; `heldConversation(id)` joins the two),
  `ConversationList` (one per filter, `conversationsKey(filter)`, `filterOfKey`), `ThreadMessages`,
  `ThreadHistory`, `ThreadWindow`. They are copied to the account's durable copy where the app
  persisted them before (conversations, their lists, the collections, an agent's profile, a
  thread), with the bound the app's cache had: the messages of the
  `MAX_PERSISTED_CONVERSATIONS` (20) conversations written last, each its last
  `MAX_PERSISTED_MESSAGES` (40) finished messages, text only, at most `MAX_PERSISTED_BYTES`
  (150 KB), never a turn still streaming or not yet stored (`trimConversationMessages`). Memory
  keeps everything.
- **Sources** (each takes the provider's client first): `conversationList`, `conversation`,
  `conversationCollections`, `agentProfile`, `agentFeatures`, `gemieThread`, `threadHistorySource`,
  `threadWindow`, `threadSearch`, `sharedConversation`; `@gemies/sdk/accounts` adds
  `connectedAccounts`, `connectedAccountQr`, `connectedAccountChats`; `@gemies/sdk/connectors`
  adds `connections`, `connectorStore` (`ConnectorStoreList`, `ConnectorEntries`).
- **Actions** (optimistic: a change shows at once and comes back exactly as it was when the server
  refuses): `markConversationRead`, `saveConversation`, `renameConversation`,
  `deleteConversation`, `clearConversation`, `createConversation`, `createCollection`,
  `updateCollection`, `deleteCollection`, `setCollectionMember`, `setConversationPinned`,
  `setConversationFavorite`, `importCollections`, `shareConversation`,
  `revokeConversationShare`; `updateAccount`, `grantAccount`, `removeAccount`, `connectAccount`;
  `renameConnector`, `disconnectConnector`, `connectConnector`, `addCustomConnector`,
  `reconnectConnector`, `completeConnectorSignIn`. None is durable: nothing the runtime writes
  was replayed after a restart.
- **Helpers:** `useConversationsClient`, `useRefreshConversation`, `useRefreshGemieThread`,
  `placeConversation`, `forgetConversation`, `messagesRecord`, `refreshConversationLists`, `storeCollections`, `answerSource`, `useAnswer`,
  `gemieRead` (the read rules every source shares), `ACCOUNT`. An app keeps its own account
  data the same way: `answerSource(type, { persist: { version } })` copies its answers to the
  account's durable store and drops them when `version` changes.
- **Removed:** `gemieQueryKeys`, `connectorQueryKeys`, `reviveConversationDates`, the
  `ConversationsPage` and `ConversationsInfiniteData` types, and `importCollections(api, local)`'s
  plain function (it is the action of that name).

### Styles

- `IdentityMark` takes `style` in place of `className`; `GemieActivityLine` takes `style`, laid over
  its own small primary line, in place of a `className` that replaced it.
- `cn` (the class-name merger) is gone with NativeWind.
- Classes that resolved to no style drew nothing and are gone. The connect-failure note, whose
  `text-error-primary` class drew it in no colour, is drawn in Bloom's error role.

### Hooks

- **Breaking — reads return bloom-data views.** `useConversation`, `useAgentProfile`,
  `useAgentFeatures`, `useGemieThread`, `useThreadSearch`, `useSharedConversation`,
  `useConnections`, `useConnectedAccounts`, `useConnectedAccountQr` and
  `useConnectedAccountChats` return a `RecordView` (`value`, was `data`; `refresh()`, was
  `refetch()`; `status === 'error'`, was `isError`). `useConversations` returns a `ListView` with
  its rows as `conversations` (was `data.pages[n].conversations`; `more()` was `fetchNextPage()`).
  `useConnectorStore` returns `entries`, `total`, `categories`, `isLoading`, `isError`, `hasMore`,
  `isLoadingMore`, `more` and `refresh`, and keeps the previous search's results on screen until a
  new search answers.
- **Breaking — writes return `ActionView`** (`run`, `isPending`, `error`, `data`, `reset`; `run`
  was `mutateAsync`, there is no `mutate`): `useSaveConversation`, `useDeleteConversation`,
  `useClearConversation`, `useCreateConversation`, `useRenameConversation` (`run(id, title)`, was
  `mutateAsync({ id, title })`), `useConnectedAccountMutations` (`update.run(accountId, patch)`,
  `grant.run(accountId, gemieId, granted)`) and `useConnectorActions`
  (`rename.run(id, accountLabel)`).
- `useConversation(id, { onReload })` hears a conversation rewritten on another device once it is
  read again. A row the sidebar holds shows at once, without messages, while the conversation is
  read.
- Every private read waits for `useOxy().canUsePrivateApi` (no more `isAccountCacheReady`, which
  Services 15 removed); `useSharedConversation` needs no session.
- A realtime reset makes the lists, the conversations, the collections, the connected accounts
  and the connections stale (`invalidateAll`): what is on screen is read again at once, the rest
  when it is next shown, however fresh it was. A `connections` event does the same for the
  connected accounts and the connections, and a message appended to a conversation for the threads.

### Records

- **Breaking:** `Conversation.createdAt` and `updatedAt` are ISO strings (a record is JSON, as the
  durable copy keeps it), and `Conversation.messages` is optional: a list row or a realtime event
  carries none, and leaves the held ones in place.

## 9.1.0

Conversation lists, search results and file/source rows now use Bloom's shared ListItem. Group
conversation avatars use AvatarGroup's conversation layout, and header actions use Button.Group
with the same Button component as standalone actions. Existing SDK exports, callbacks and
conversation behavior remain unchanged.

Requires Bloom 22 or later and Services 14.22 or later; earlier Services versions import Bloom
components removed in version 22.

## 9.0.0

Gemies acts for the person with Oxy's first-party authority (oxy ADR 0066): what the Oxy registry
declares for it, checked live by Oxy on every call. A channel, a linked Telegram or a gemie's
background work holds no Oxy task any more, so there is nothing to renew or reauthorise.

- **Breaking — channel task renewal is gone.** `useChannelTaskRenewal`, `useReauthorizeChannels`,
  `renewChannelTasks`, `CHANNEL_TASK_KINDS` and the `ChannelTaskKind`, `ChannelTaskRef` and
  `ChannelTaskRenewal` types are removed from `@gemies/sdk/accounts`, with the
  `ACCOUNT_ROUTES.renewChannelTasks` route and the `accounts.channelTaskRenewal` query key. The API
  no longer serves `POST /me/channel-tasks/renew` or `POST /me/accounts/:accountId/reauthorize`.
- **Breaking — `ConnectedAccount.oxyTaskState` is removed.** `useConnectedAccounts` only reads the
  list. The person's off switches stay where they were: which gemie answers an account, whom it
  answers, and removing the account.

## 8.0.0

Gemies talk to each other in real conversations (Gemies ADR 0042). A gemie that wants something from
another writes to it (`sendMessage`) in the conversation the two of them have for the person; the
other answers in its own turn, and the first reads the answer and continues or tells the person.

- **New: the card of a conversation between gemies.** A `sendMessage` call in the chat draws
  "Pepe is talking to Lumen…" while they talk — who is writing, the last thing said, live over the
  conversation's room events — then "Pepe talked to Lumen". Pressed, it opens their whole
  conversation over the chat, read-only.
- **New: `GemieBetweenGemies`**, that read-only conversation: every turn under its gemie's name and
  avatar (Alia drawn as herself), its tool steps and thought panel, streaming while they still talk,
  no composer. An app may also give it a screen of its own.
- **`useConversations({ kind: 'gemies' })`** lists the conversations the person's gemies have with
  each other; `Conversation.kind` and `Conversation.members` say which one is and who talks in it.
- **A gemie telling the person what another answered streams into the chat as its own reply**: a
  room event with `lead: true` draws the conversation's lead, not a guest.
- **Breaking — consultations are gone.** Nobody joins a chat mid-turn any more, so `useParticipants`
  (and `UseParticipantsOptions`) is removed: the header is drawn from who is in the conversation
  when it opens. The "Chatted with" line, the agent exchange it opened and `GemieThread`'s
  `memberIds` and `onOpenAgentChat` are removed. A group turn's member frames are
  `MemberTurnEvent`, `MemberTurnAgent` and `parseMemberTurnEvent` (were `ConsultEvent`,
  `ConsultAgent`, `parseConsultEvent`), and only a group turn's request carries them.
- **Copy:** `chat.betweenGemiesNotice`, `chat.gemiesTalking`, `chat.gemiesTalked`,
  `chat.gemieWriting`, `chat.gemiesOpen`, `tasks.tool.*.sendMessage` are new; `chat.consultFailed`
  is `chat.agentFailed`; `chat.chattedWith`, `chat.agentChatNotice` and `tasks.tool.*.consultAgent`
  are gone.

## 7.1.0

- **A person's channels keep their authority** (Gemies ADR 0037, amendment of 2026-11-14). Each
  channel's Oxy task — a connected account a gemie answers, a system bot link, a gemie bot they
  linked their Telegram to — lapses after the time Oxy gave it, and only their present session can
  renew it. New in `@gemies/sdk/accounts`:
  - `useChannelTaskRenewal()`: the silent renewal, once a session for the signed-in account. Mount
    it once where the app is signed in (it draws nothing); it renews whatever is lapsed, undated or
    within 30 days of its expiry (`POST /me/channel-tasks/renew`).
  - `useReauthorizeChannels()`: the one tap, a mutation for the page a channel's notice opens
    (`/channels/reauthorize`). It answers `{ renewed, failed }`, each a `ChannelTaskRef`.
  - `renewChannelTasks(api)`, `CHANNEL_TASK_KINDS`, and the types `ChannelTaskKind`,
    `ChannelTaskRef` and `ChannelTaskRenewal`.
- `useConnectedAccounts` renews through the same call when an answered account's task lapsed, once
  for all of them, instead of one `POST /me/accounts/:id/reauthorize` per account.

## 7.0.0

- **Breaking: the `show.progress` realtime event is gone** (`REALTIME_SIGNAL_TYPES`, `RealtimeData`).
  Gemies no longer generates podcasts: that is Syra's, which a gemie reaches through the Syra
  connector. A host that listened for it (`useRealtimeEvent('show.progress', …)`) removes its shows
  screens with it; the server stopped emitting the event in the same release.

## 6.5.0

- **A scheduled reply or task that ended without an answer reads as one.** The server stores it as
  a typed failure (`{ type: 'failure', code: 'task_unfinished' }` in the message's content), and
  the thread draws "%{name} couldn't finish this task." in the reader's language (`chat.taskUnfinished`),
  never the run's own status line ("Token budget exhausted…").

## 6.4.0

- **Stop no longer cancels an answer that had already finished.** The stop endpoint answers
  `finishing` or `completed` when the turn was past its commit point; Stop cut the stream on any
  `2xx`, so a stored answer settled as `cancelled` and kept `unsaved`. Now only `cancelled` cuts it;
  any other answer lets the stream reach its own end, completed.
- **Clearing a conversation waits for its running turn to end.** `useConversationStream().stop()`
  now returns `Promise<boolean>`: `true` once the turn's stream is over, `false` when the server
  could not stop it (the error is surfaced, as before). `clearConversation` awaits it before the
  server clear, and refuses (keeping everything) when the turn could not be stopped, so a turn that
  was finishing can no longer save its question and answer back into the cleared thread.
  `GemieChatTurnControl` gains `ended`, which settles when `finish()` has run.
- **Decks, dashboards and every other canvas open in the host.** `host.onArtifact` now receives
  each finished `canvas` result as a `GemieArtifact` (`type` the canvas type, `content` its data,
  `id` the tool call), read by `canvasResultOf` like the thread. A refused canvas (`{ error }`)
  opens nothing.

## 6.3.1

- **A turn's attachments keep the order they were sent in** (`TurnAttachments`): a document sent
  between two photos is drawn between them. Pictures next to each other still share a row.
- **No voice call in a group**: `GemieChatContent` offers none when `group` is set. A call has one
  gemie and a group's turns are its members'; the API refuses one there too.

## 6.3.0

- **A turn's attachments are drawn as media** (`TurnAttachments`, used by every user turn in the
  thread). A file kept in Oxy Files is drawn from the URL Oxy answers the signed-in caller
  (`useFileDownloadUrl`):
  - a photo is a photo, and a channel's sticker a sticker (an animated one by its still);
  - a voice note or audio is a voice message that plays, with its transcript;
  - any other file is a file chip that opens it.

  A photo sent inline stays the thumbnail it was. Media that arrived on a gemie's Telegram bot or a
  connected account carries `kind`, `description`, `durationSeconds` and `transcript` on its `file`
  part, so the app shows it as the person sent it, not as a line about it.

## 6.2.0

- **The connectors store also lists Docker's MCP catalogue.** `ConnectorEntry.source` may be `docker`:
  a remote server from Docker's reviewed catalogue (`github.com/docker/mcp-registry`) that the
  official MCP Registry does not list, with the `verified` badge. The store's description
  (`gemie.connectors.store.description`) names both catalogues.

## 6.1.0

- **New: a person's folders, projects, pins and favourites are their account's**, the same on every
  device ([Realtime](../../docs/realtime.mdx#collections-folders-projects-pins-and-favourites)).
  `useConversationCollections()` reads the snapshot (`{ collections, pinned, favorites }`), kept by
  the realtime `collections` event; `useCollectionActions()` creates, edits, deletes and files, and
  pins and favourites a conversation, drawing each change at once; `importCollections(api, local)`
  brings what a device kept in its storage into the account, merging by name.
- `API_ROUTES.collections` and `API_ROUTES.conversations.marks`; `gemieQueryKeys.collections`.

## 6.0.0

- **Breaking: realtime over one socket ([Realtime](../../docs/realtime.mdx), Gemies ADR 0040).**
  `GemieRuntimeProvider` holds the signed-in account's one Socket.IO connection (new entry
  `@gemies/sdk/realtime`): reconnect with backoff, catch-up from the account's event cursor after a
  reconnect (`rt:sync`), topics re-subscribed, every event applied once and in order.
  - The runtime keeps itself live from it: conversation lists (a new message moves its row to the
    top with its preview and `unreadCount`), an open conversation's messages (merged by id, never
    doubled; a rewritten thread is read again), reactions, group rooms and an agent run's panel.
    No list or detail is refetched after a turn any more.
  - `GemieRuntimeHost` loses `subscribeConversationMessages`, `subscribeConversationReactions`
    and `subscribeRoomEvents`: the SDK owns the connection.
  - "Typing…": `GemieParticipants` shows what a gemie is doing in place of its name;
    `GemieActivityLine`, `useConversationActivityText` and `useConversationActivity` draw it
    anywhere. `useGemieActivity` hears the account's activity on the same connection (the
    separate activity socket is gone, and so is `acquireActivitySocket`).
  - `useAgentActivity` follows the run's topic on the shared connection instead of opening a
    socket per run.
  - Unread: `Conversation.unreadCount`; `useMarkConversationRead`, sent by an open conversation
    when something arrives while it is in front.
  - Hooks for a host's own data: `useGemieRealtime`, `useRealtimeEvent`, `useRealtimeReset`,
    `useRealtimeTopic`.
  - Copy: `activity(name, state)` in `GemieChatLabels` (English and Spanish).

## 5.0.0

- **The connectors store grows to hundreds of servers.** Beside the providers' servers Gemies curates,
  the store lists the remote MCP servers synced from the official MCP Registry once their health check
  passed (Gemies API, `lib/connector-catalogue/`). `GemieConnectorsStore` searches, filters and sorts
  on the API and pages through the results (Show more): categories with their counts, the Official,
  Verified and No sign-in filters, and Featured, Name or Recently updated. Each card carries its badge
  (`official`, `verified`, `community`) and says when it connects without a sign-in.
- **Breaking:** `useConnectorCatalogue` is replaced by `useConnectorStore(query)`, an infinite query of
  `GET /mcp/registry` pages (`ConnectorStorePage`: `servers`, `total`, `nextOffset`, `categories`).
  `ConnectorEntry` gains `trust`, `source`, `signIn` and `toolCount`, and its `docsUrl` may be `null`.
  `CONNECTOR_CATEGORIES` gains `design`, `finance`, `marketing`, `commerce`, `search` and `other`;
  `CONNECTOR_TRUST`, `CONNECTOR_SORTS`, `CONNECTOR_STORE_PAGE_SIZE` and `connectorStoreParams` are new.
- `useConnectorActions().connect` resolves with the connection at once for a server that needs no
  sign-in (`POST /mcp/connect` answers `{ server }`), and opens the provider's sign-in otherwise.
- New copy: `gemie.connectors.trust.*`, `gemie.connectors.category.{design,finance,marketing,commerce,search,other}`,
  `gemie.connectors.store.{allCount,results,more,filters,filter.*,sort,sortBy.*}`; the store's
  description says where its servers come from.

## 4.1.0

- **The group welcome no longer links Bloom's whole multi-agent template.** `GemieGroupWelcome`
  imports `SelectedAgentPreview` from `@oxy.so/bloom/multi-agent-chat/selected-agent-preview`
  instead of the `multi-agent-chat` barrel: in Gemies' web export that took `multi-agent-chat` from
  149,484 to 9,309 bytes of the chunk every route loads first. The Bloom peer floor is
  `>=21.1.0`, the first Bloom with that entry.

## 4.0.0

- **Breaking: a connected account is the person's, granted to their gemies (Gemies ADR 0035 as
  amended).** The person connects WhatsApp and Telegram once, in Settings, and chooses which of
  their gemies may use each account and which one, if any, answers it on its own.
  - `GemieConnectedAccounts` (`@gemies/sdk/accounts`) is Settings › Connected accounts: connect an
    account, the gemies that may use it (a switch each, Alia among them), the gemie that answers
    it and whom it answers. It takes no gemie.
  - `GemieAccountGrants` is the list a gemie's editor shows: the person's accounts, one switch
    each, and `onManage` to open Settings.
  - `GemieAccounts` is gone, and so are `useGemieAccounts`, `useGemieAccountQr`,
    `useGemieAccountChats`, `useGemieAccountMutations` and `GemieAccountsAnswer`; the hooks are
    `useConnectedAccounts`, `useConnectedAccountQr`, `useConnectedAccountChats` and
    `useConnectedAccountMutations` (`connect`, `update`, `grant`, `remove`) over `/me/accounts`.
    `GemieAccount` is `ConnectedAccount`, with `gemieIds` and `answeringGemieId`;
    `ConnectedAccountsAnswer` carries the `gemies` an account can be granted to.
  - `@gemies/sdk/accounts` no longer re-exports `ALIA_GEMIE_ID` (it is still in the root entry).
  - Copy: the panel says "connect" for "link"; new keys under `gemie.accounts.*`
    (`answeringLabel`, `usedBy`, `grantLabel`, `grants.*`…); `link`, `linkNamed`, `linkFailed`
    and `linked` are gone.
- **New: `GrantSwitchRow` (`@gemies/sdk/connectors`)**, the switch row every list that grants a
  connected account to a gemie draws, connectors included.

## 3.3.1

- **The activity socket stops reconnecting every few seconds.** `useGemieActivity` (every Alia
  button's avatar) and `useAgentActivity` authenticated their sockets with the session's base
  `accessToken`, which is not refreshed for the Gemies API; once it expired the server refused
  every handshake ("Token expired") and the shared socket opened a new websocket every 5 s for as
  long as the tab stayed open (51 upgrades in 12 minutes for one person). Both now ask a linked
  client for the API's own token on every handshake, refreshed by `@oxy.so/core` when due, as
  every other request does; the shared socket asks a holder still holding it. A refused handshake
  is retried after 5 s, doubling to at most a minute, and the next outage starts from 5 s again.

## 3.3.0

- **New: `@gemies/sdk/connectors`**, the connectors a person connects — providers' own remote MCP
  servers (Notion, Linear, Slack…) and their own MCP servers by URL — drawn the same in the Gemies
  and the Alia apps:
  - `GemieConnectorsStore`: the store, with search, categories, each connector's real logo, Connect
    (or Add account, for a further account of the same connector) and Add a custom MCP server.
  - `GemieConnectedConnectors`: Settings › Connected, only what the person connected, each account
    with its state, the gemies that may use it, Reconnect, Rename and Disconnect.
  - `ConnectorLogo`: the one logo every screen draws for a connector, loaded only from the API's
    origin, with a monogram when there is none.
  - `useConnectorCatalogue`, `useConnections`, `useConnectorActions`, `useWebSignInReturn`,
    `connectionOfTool`. A web sign-in returns to `/connectors`; a native one finishes in the auth
    session on the app's scheme (`nativeScheme`).
- **A connector's tool step in the thought panel shows that connector's logo**
  (`mcp_<account>__<tool>`); the connections are read only for a turn that used one.

## 3.2.0

- **Telegram is Telegram Business (Gemies ADR 0037).** `GemieAccounts` links a person's Telegram
  through the shared Gemies bot: a button and a code that open the bot, and the step in Telegram ›
  Settings › Telegram Business › Chatbots. It says Telegram Premium is needed and that only private
  chats are covered, offers no group setting for it, and shows a connection the person turned off
  in Telegram as paused (it resumes by itself) and one moved to another gemie as revoked; nothing
  asks to sign in again. `GEMIE_ACCOUNT_STATUSES` gains `paused`, and `GemieAccount` carries
  `canReply` (whether Telegram lets the gemie write); the panel says when it does not. New copy
  under `gemie.accounts.telegram.*`; `gemie.accounts.scan.telegram` is gone.

## 3.1.0

- **New: `AGENT_ROUTES` and `threadKey` from `@gemies/sdk/runtime`**, the routes and cache key of a
  gemie's thread by its address (`{ handle }` or `{ gemieId }`), so a host opening a thread by id
  reads the same path and invalidates the same key as `GemieChatContent`. A gemie with no Oxy
  account (an external agent, Gemies ADR 0036) has no handle: its thread is addressed by its id.

## 3.0.1

- **A gemie's account colour may be any hex, not only a Bloom preset key.** `readAgentCharacter`
  paints either through Bloom's `avatarCharacterInColor`; the docs said "a preset key". The gemie
  editor's picker is free again (Bloom 21), and Oxy stores the colour it writes as a hex.

## 3.0.0

- **Breaking: a gemie is painted in its Oxy account's colour, and nothing else.**
  `readAgentCharacter(character, color)` takes the gemie's `color` (its account's `User.color`, a
  Bloom preset key, which every response that carries a `character` carries beside it) and paints
  the character in it through Bloom's `avatarCharacterInColor`; a paint the character may still
  carry is never drawn. A gemie whose account colour is not known is drawn in one neutral preset
  (`gray`). Every surface the SDK draws a gemie on (the chat's lead and participants, a consulted
  agent's reply, the exchange view) paints it this way, so the avatar, the chat and the other apps
  agree with the account.
- **New: `readAgentLook(character)`**, the stored look without a colour (its shape and features),
  for an editor that saves it back: the API refuses a character that carries a paint.
- **Breaking: `DEFAULT_AGENT_CHARACTER` has no paint**, like every gemie's character.
- **Breaking: the Bloom peer is `>=20.0.0`**, the first Bloom with `avatarCharacterInColor`.
- Alia keeps her orchid until her gemie has an Oxy account (Gemies ADR 0034 phase 2); then she
  is painted in its colour like every gemie.

## 2.0.1

- **`GemieAccounts` says when the API does not answer**, with a Retry (`gemie.accounts.retry`), and
  offers nothing to link until it does. It used to show a line of text and no way to try again —
  what a person saw while the API was rolling out a release that served the accounts routes.
- **A link that fails is said in the panel**, with the API's reason and a Retry, instead of a toast
  that was gone before it could be read.

## 2.0.0

- **Lighter chat on web: the chart cards come from their own Bloom entries.** `ChartRenderer` and
  `ToolResultCard` import `@oxy.so/bloom/chart-cards/bar-list` and `/line` instead of the
  `chart-cards` root, which is every chart Bloom draws. Measured in the Gemies web export, the
  first paint of `/` carries 50,210 B of chart code instead of 188,724 B. Both entries exist in
  every Bloom the peer range admits (`>=17.41.0`), so nothing changes for a consumer.
- **Breaking: `@gemies/sdk/metro` is gone.** `withGemieGranularCharts` redirected those same two
  imports at resolution time, for apps whose Bloom did not yet ship the chart entries; now the
  SDK imports them itself, so a consumer that wrapped its Metro config with it removes the
  wrapper and changes nothing else. No app used it.

## 1.1.0

- **New entry `@gemies/sdk/accounts`** (Gemies ADR 0035): `GemieAccounts`, the panel that links a
  person's WhatsApp or Telegram account to a gemie (QR code, live status, last message, who the
  gemie answers and in groups, the chats it answers, removal), and its hooks
  (`useGemieAccounts`, `useGemieAccountQr`, `useGemieAccountChats`, `useGemieAccountMutations`)
  with their types. It draws no frame of its own: the host puts it in its card or settings page and
  hands its translator (`t`, keys `gemie.accounts.*`; English and Spanish in the SDK). It needs
  `react-native-qrcode-svg` (a new peer dependency, which `@oxy.so/services` already requires).
- **`ALIA_GEMIE_ID`** (root and `/accounts`): the fixed id of Alia's gemie, for a client that
  addresses her by id (her thread, her connected accounts).
- **The connected-account tools are one set for every platform:** `listAccountChats`,
  `readAccountMessages` and `sendAccountMessage` replace `getWhatsAppChats`,
  `getWhatsAppMessages` and `sendWhatsAppMessage` in the tool labels, icons and the thought panel
  (`thought.tool.*`, en/es). The unused `tasks.tool.pill.sendSignal` copy is gone (Signal is retired).

## 1.0.0

**`@alia.onl/sdk` becomes `@gemies/sdk`** (Gemies ADR 0034 §6), with no bridge package. The code is
`@alia.onl/sdk` 25.0.1 plus the Alia thread below; what changes for a consumer is names and
defaults:

- **Install `@gemies/sdk` and drop `@alia.onl/sdk`.** Every entry keeps its subpath
  (`@gemies/sdk/ask`, `/ask/text`, `/text`, `/voice`, `/runtime`, `/model`, `/tools`, `/csp`,
  `/dictation`, `/avatar`, `/character`, `/content`, `/voice/messages`, `/metro`).
- **`Alia` in a name becomes `Gemie`:** `AliaChatContent` → `GemieChatContent`, `AliaChatSheet` →
  `GemieChatSheet`, `AliaChatScreen` → `GemieChatScreen`, `AliaAvatar` → `GemieAvatar`,
  `AliaAskProvider` → `GemieAskProvider`, `useAliaRuntime` → `useGemieRuntime`,
  `useAliaActivity` → `useGemieActivity`, `aliaQueryKeys` → `gemieQueryKeys`,
  `withAliaGranularCharts` → `withGemieGranularCharts`, and so on for every `Alia*`, `useAlia*`
  and `alia*` export and type.
- **Exceptions:** `useAskAgent` → `useAskGemie`; `withAliaSdkCsp` → `withGemiesSdkCsp`,
  `ALIA_SDK_CSP` → `GEMIES_SDK_CSP`, `ALIA_API_URL` → `GEMIES_API_URL`, `ALIA_WEB_ORIGIN` →
  `GEMIES_WEB_ORIGIN`, `ALIA_API_ROUTES` → `GEMIES_API_ROUTES`, `ALIA_FEATURES` →
  `GEMIE_FEATURES`, `aliaSharedConversationUrl` → `gemiesSharedConversationUrl`. `ALIA_LEAD`,
  `ALIA_AVATAR` and `isAlia` keep their names: they are Alia herself, the default gemie.
- **Defaults:** the API is `https://api.gemies.ai` (`EXPO_PUBLIC_GEMIES_API_URL` overrides it,
  replacing `EXPO_PUBLIC_ALIA_API_URL`), and the shared web origin (voice worklets, shared
  conversation links) is `https://gemies.ai`. `withGemiesSdkCsp` declares both; a host that wrote
  `api.alia.onl` or `alia.onl` into its CSP by hand must change it.
- **New: Alia's continuous thread.** `useGemieThread(gemieId)` opens the person's thread with a
  gemie by id (`GemieThreadInfo`, with `threadId` for a gemie whose chats are loose, like Alia);
  conversations carry `threadId`, `useCreateConversation({ threadId })` starts the thread's next
  stretch, and `GemieChatContent` takes `gemieThread`.

The history below is `@alia.onl/sdk`'s.

## 25.0.1

- Scheduled and proactive replies from the conversation's own agent stay in the main thread,
  including on live delivery, reload, and shared conversations. Membership uses the opened agent
  id even before its profile loads; attributed replies no longer become self-consultations.
- Internal exchanges continue to show consultations with outside agents, while group members
  keep speaking inline.

## 25.0.0

- **Breaking dependency minimum:** requires `@oxy.so/services >=14.19.1` for shared-session and account-cache readiness.
- Conversation lists wait for both readiness signals. Authentication failures stay errors, with an account-local offline display fallback, instead of becoming fresh empty lists. Requests consume query cancellation signals.

## 24.2.0

- **Composer loader lifecycle.** `useConversationThread` exposes `composerPhase` separately from
  `isLoading`; `AliaChatContent` passes the request phase to `AliaComposer`, which forwards it to
  Bloom's `ComposerLoader`. Direct `AliaComposer` callers may pass `loaderPhase` themselves.

## 24.1.0

- **A consulted agent's reply is not drawn under its line.** When Alia or an agent asks another
  agent (`consultAgent`), the thread shows "Chatted with …" and no longer the agent's answer
  beneath it: the lead already answers the person with it, and the line opens the exchange
  (`onOpenAgentChat`) to read it. A host that passes no `onOpenAgentChat` keeps the answer where it
  was, since there would be no way to reach it. Members of a group chat are never consulted
  agents: they speak as themselves. New `consultedReplies` beside `speakerChanges`.

## 24.0.1

- **A conversation prefetch never retries.** `prefetchConversation` (the hover/press-in warm-up)
  now fails once and quietly. It used to retry through the query client's default policy, so a
  refusal by the API's rate limit (429) was retried twice more, spending the budget that had just
  refused it; the press that opens the conversation fetches it itself.

## 24.0.0

- **Breaking.** The web search switch is gone: Alia can always search the web, so
  `AliaTurnRequest.webSearch` (what `AliaRuntimeHost.turnRequest` returned) is removed. Hosts that
  returned it from `turnRequest`: delete it. The server still accepts `webSearch: false` from
  other clients on `/v1`.
- **Group chats.** A conversation of several agents (`memberAgentIds`, the `group` prop of
  `AliaChatContent`) gets its own welcome (`AliaGroupWelcome`, the members' avatars together), and
  the members' avatars fly out of it with the first message. Its members speak as themselves: no
  "chat with" line is drawn at each change of speaker.
- **Group rooms in real time.** The members of a group talk to each other past the request. The
  host gets a new optional hook, `AliaRuntimeHost.subscribeRoomEvents(conversationId, listener)`,
  fed from the `group:event` socket event; the thread draws a member typing, streams what the
  members write and stores their replies as they land. A host that does not implement it keeps
  today's behaviour (the request's own first round).
- **Agent threads read as a chat.** In a chat with an agent (or a group) the thread shows the
  conversation only: no "Worked for" line, task list or search trail, and the agent's tools do not
  open the thought panel on their own. Alia's own chat is unchanged.
- **"Chatted with …"** (before "Chat with …") is a button: it opens, read-only and without the
  composer, the conversation the agents had between themselves (what the calling agent asked and
  what the consulted agent answered), rebuilt from the loaded messages. The chat under it stays
  mounted and inert, so its scroll and draft survive.
- **Bubbles.** The person's own bubble has no react button (a reaction is a vote on a reply); the
  react, reply and more icons and the reaction pill are the chat reference's own.
- Built and tested against Bloom 17.39.0. The peer range stays `@oxy.so/bloom >=17.22.0`.

## 23.1.0

- Reactions in the chat bubbles: Bloom's emoji bar on a message, the person's reactions as pills
  under the bubble and everyone's votes under "more". They toggle through
  `POST /v1/conversations/:id/messages/:messageId/reactions`.
- Fix: the persisted conversation list hands its dates back as `Date`s (a hydrated list held
  `updatedAt` as an ISO string and the sidebar's sort threw `updatedAt.getTime is not a function`).
- Built and tested against Bloom 17.29.0, where the spinner of every busy state (`Loading`,
  `Button`, the send button) is the Material 3 morphing loader. The peer range stays
  `@oxy.so/bloom >=17.22.0`.

## 23.0.0

- **Breaking.** Bloom 17.22 draws characters as SVG, so the hosted 3D runtime is gone from the
  SDK. Removed: the `ALIA_CHARACTER_RUNTIME_URL` export (root and `@alia.onl/sdk/character`), the
  `characterRuntimeUrl` prop of `AliaChatSheet`, `AliaChatScreen` and `AliaSharedConversation`
  (and of `ask`), the pre-rendered still of `AliaAvatarIcon` (`bun run render:avatar-still` and its
  generated file) and the optional peer `@oxy.so/bloom-avatar-native`. The chat components mount
  Bloom's `AgentAvatarProvider` themselves. Consumers: bump to 23.0.0, delete any
  `characterRuntimeUrl` you passed and any copy of Bloom's `assets/character-runtime` you served
  (Bloom no longer ships it). `@oxy.so/bloom` is now `>=17.22.0`.

## 22.10.1

- Admit Oxy Services 14 alongside 13. Services 14 requires Core ^7.9.1;
  applications must satisfy that peer separately and validate their own dependency graph.

## 22.10.0

- The eager Ask provider and hook are available from `@alia.onl/sdk/ask/eager`, preserving
  the root entry's eager sheet and voice behavior. `@alia.onl/sdk/voice/messages` exposes
  voice error messages without importing the voice call. `@alia.onl/sdk/character` exposes
  the character parser and default runtime URL, without importing the chat.

## 22.9.0

- Native avatars can use the optional shared GPU companion `@oxy.so/bloom-avatar-native@^0.1.0`. Their default asset URL pins the installed companion manifest revision; Alia retains previous releases independently of web deployments. Hosts without the companion retain the WebView fallback, and web imports no native GPU graph.
- Avatar icons nested inside a chat preserve its explicit `characterRuntimeUrl` override.
- Regenerated Alia's bundled still with the smooth avatar runtime; idle icons retain the same character and dimensions without fetching the 3D runtime.

## 22.8.0

- **Streaming dictation (ADR 0024).** `@alia.onl/sdk/dictation` gains
  `openDictationStream({ apiUrl, getToken | token, language?, onEvent, signal?, openSocket?,
  endTimeoutMs? })`: the caller's PCM16 LE mono 24 kHz frames go to
  `GET /v1/audio/transcriptions/stream`, and Alia's events come back while the person speaks:
  `dictation.ready`, `transcript.interim` / `transcript.delta` / `transcript.final` per numbered
  `segment`, `error { code, retryable }` and one `dictation.closed { reason }`. A segment's
  `transcript.final` is the only text to keep. It returns `{ append, commit, end, close, closed }`;
  `end()` resolves once the finals have arrived. The protocol module (`DICTATION_PROTOCOL_VERSION`
  1, `parseDictationServerEvent`, `dictationStreamUrl`) is exported beside it. It reaches no React
  or native module (`check:entries`). `useDictation` still records a clip for batch
  transcription; adopting the stream there is a follow-up.
- The API that serves the stream ships with this release; against an older API the socket's
  path answers 404 and the stream reports `TRANSCRIPTION_FAILED`, so batch
  `requestTranscription` stays the fallback.

## 22.7.0

- **Image results for awaited host tools.** An awaited tool's `execute` may answer
  `result: { type: "image", mediaType, data, text? }` (`AliaHostImageResult`: `image/jpeg`,
  `image/png` or `image/webp`, `data` in standard base64 with no `data:` prefix, an optional
  caption of at most `HOST_IMAGE_TEXT_MAX_CHARS`, 4,000). The model sees the image itself in that
  turn; the stored conversation and the `alia.tool_result` frame keep
  `{ type, mediaType, text?, omitted: true }` instead. The whole result still counts toward
  `HOST_RESULT_MAX_CHARS` (100,000 characters as JSON), so size a screenshot to fit.
- A result that claims `type: "image"` but is malformed is answered `failed` with the reason
  (`hostImageResultProblem`), instead of being sent for the API to refuse while the model waits.
- Needs the Alia API that ships with this release (`docs/agent-embedding.md` §2); an older API
  passes an image result to the model as JSON text.

## 22.6.0

- **`@alia.onl/sdk/dictation`: dictation's request on its own.** `requestTranscription`,
  `DictationError`, `dictationFailureCode`, `normalizeAudioMediaType` and `MAX_DICTATION_MS`, the
  same functions `useDictation` and `AliaComposer` use, from an entry that reaches no React, no
  native module, no recorder and no Oxy client (`check:entries` holds it). An app that records
  its own audio (Astro's browser shell) sends its clips from here instead of keeping a copy of
  the request. Nothing changes for the root entry, which still exports `requestTranscription`
  and `DictationError`.

## 22.5.0

- **`AliaApi.put`.** The REST API (`useAliaApi`, `createAliaApi`) sends PUT like PATCH: the
  linked Oxy client's authentication and 401 replay, the app assertion and a JSON body. Alia's
  memory profile takes its sections by PUT (`/memory/context`, `/memory/preferences`,
  `/memory/settings`), so a host's personalization settings can save them without its own client.

## 22.4.0

- **A shared conversation shows its artifacts.** `readSharedConversation` keeps an assistant
  message's `artifacts` (`AliaSharedArtifact`: `{ id, type, title, data }`, the canvas tool's
  result) and `sharedMessages` hands each to the thread as the canvas call that drew it.
  `AliaSharedConversation` draws them inline under their reply on the canvas renderers (reports,
  decks, dashboards, charts, tables). An `AliaThread` that is not `readOnly` is unchanged: in the
  app an artifact still opens in the canvas panel, not in the reply.
- The server sends `artifacts` only from the API that ships with this release
  (`docs/agent-embedding.md` §6); against an older API the shared page shows words and images,
  as before.

## 22.3.0

- **Decks and dashboards on the canvas.** `CanvasComponent` draws the canvas tool's two new
  types: a `deck` (one card per slide: title, subtitle, bullets, body) and a `dashboard` (its
  stats in a row, then charts, tables and notes on the chart, table and Markdown renderers).

## 22.2.0

- **Awaited host tools.** `AliaHostToolDefinition.awaitsResult: true` declares a tool whose
  result the model reads in the same turn ("this tab's text"). When the model calls it, the
  runtime runs the host's `execute` once and POSTs `{ toolCallId, outcome, detail?, result? }` at
  once to `/v1/chat/turns/:turnId/host-results` through the authenticated API (with the app
  assertion), instead of queueing the outcome for the next request. `AliaHostOutcome.result`
  carries a string or JSON value of at most `HOST_RESULT_MAX_CHARS` (100,000) characters as JSON;
  a larger one is answered as `failed`. A failed POST is reported to `AliaHostTools.onUndelivered`
  and never retried. `parseHostAction` keeps `awaitsResult` and `turnId`.
- **Personalization off for one turn.** `AliaTurnRequest.personalization: false` (read at send
  time from `host.turnRequest()`) sends `personalization: false`: Alia reads no memory and offers
  no memory tools for that turn. Nothing is sent otherwise.
- `awaitsResult` is sent only for a tool that declares it, so existing hosts send the same bytes.
  A host that declares one needs the Alia API receiver for awaited host tools deployed first
  (`docs/agent-embedding.md` §2); an older API refuses the field with `invalid_host`.

## 22.1.2

- **Every entry type-checks under `noUncheckedIndexedAccess`.** The SDK ships source, so a
  consumer compiling with `"noUncheckedIndexedAccess": true` (Astro) type-checked the SDK under
  it too and got errors from indexed reads in the runtime, thread, citation and catalogue-tool
  modules (27 from `@alia.onl/sdk/runtime` alone). Each read is now narrowed where the index is
  known to be in range, with a loop over the values where that is simpler. Behaviour is unchanged.
- `check:entry-types` compiles every entry with `noUncheckedIndexedAccess` on, so CI keeps it so.

## 22.1.1

- A delayed Stop acknowledgement cannot idle a newer turn, replace its sidebar
  preview, or notify a different conversation. Thread/account changes and unmounts
  invalidate old completion callbacks while the original acknowledgement drains.
- Keep repeated Stop requests deduplicated during that drain; errors from an old
  Stop cannot appear in a replacement thread. Public APIs and peer ranges are unchanged.

## 22.1.0

- Stop explicitly cancels the authenticated foreground turn across API replicas;
  closing a sheet or losing its transport still allows background completion.
- Export `createChatTurnControl` / `AliaChatTurnControl` from `@alia.onl/sdk/runtime`
  for custom Stop controls, with account-change fences and early-turn ids.
- Requires the explicit Stop API receiver to be deployed before adoption; see
  `docs/explicit-chat-stop.md` in the repository.


## 22.0.1

Remove the Bloom peer upper bound to follow the first-party package policy.
The required minimum remains `15.10.1`; core `>=7.1.0 <8` and services
`>=13.0.0 <14` are unchanged. This patch changes package metadata only.

## 22.0.0

Requires `@oxy.so/core >=7.1.0 <8` and `@oxy.so/services >=13.0.0 <14`.
Text, dictation, speech and voice use the shared account transport. Account
switches and sign-out invalidate pending work; websocket credentials are
refreshed through the shared origin-bound getter before connecting. Own Oxy
apps use their current account without app scopes or consent. External
credentials retain their existing limits.

## 21.5.3

### Fixed

- **Every entry type-checks on its own.** `@alia.onl/sdk/text`, `/ask`, `/ask/text` and `/voice`
  reach components that use NativeWind's `className`, but only the root entry carried
  `/// <reference types="nativewind/types" />`. Expo apps load NativeWind's types themselves and
  never noticed; a consumer that does not (a Vite app) got 65 `className` errors importing
  `@alia.onl/sdk/text`. Each of those entries now carries the reference.
- `@alia.onl/sdk/avatar` no longer needs the host to declare Node's `process`: the one
  `process.env.EXPO_PUBLIC_ALIA_API_URL` read declares its own type (Metro still inlines it).

### Added

- `check:entry-types` (in `prepublishOnly` and CI): compiles a consumer of each entry in
  `exports` alone, through a real `node_modules` link, with nothing loaded globally and the
  strictest consumer's options.

## 21.5.2

### Fixed

- Welcome and conversation sheets grow and shrink with their content up to Bloom’s
  available-height limit, instead of filling the entire frame. Bloom owns the Screen
  sizing, scrolling, keyboard clearance and safe areas.
- The empty thread no longer adds composer clearance a second time. Growing and
  shrinking a draft now changes the sheet height by the composer’s actual change.

### Changed

- The Bloom peer is `>=15.10.1 <16.0.0`, which provides intrinsic Screen sizing
  inside content-sized sheets and clips decorative chat backgrounds.

## 21.5.1

### Fixed

- Embedded welcome and conversation sheets now request Bloom's bounded `sizing="fill"`
  presentation. After the chat moved to Screen composition, a content-sized sheet could
  mount at zero height even though the conversation and composer had loaded. Bloom owns
  the available height, keyboard clearance and safe areas; hosts need no viewport workaround.

### Changed

- The Bloom peer is `>=15.10.0 <16.0.0`, the first release with the bounded sheet contract.
  The independent thought sheet keeps its existing content sizing.

## 21.5.0

### Fixed

- **The SDK no longer ships every Oxy account screen to the app.** The host's app assertion
  (`useAppAssertion`) was read from `@oxy.so/services/ui`, the only entry that exported it, and
  that entry registers every account screen at import (with Bloom's phone flags and the rest), so
  every app using the SDK carried them in its first-paint JS: +0.58 MiB in CrowdSource's reviewer.
  It now comes from the lean `@oxy.so/services/ui/client`, like `useOxy` and `useAuth`.
  `check:entries` refuses `@oxy.so/services/ui` from every entry, as it already refused the root.

### Changed

- The `@oxy.so/services` peer is `>=12.1.0`, the first release whose `ui/client` exports
  `useAppAssertion`.

## 21.4.0

### Added

- **`@alia.onl/sdk/text` and `@alia.onl/sdk/ask/text`: the chat without bundling the voice
  call.** `voice={false}` hid the call, but its code still shipped: since 21.3.2 the web build
  inlines the call into the chat's chunk, so a text-only app paid for it. The new entries export
  the same `AliaChatSheet`, `AliaChatScreen` and `AliaChatContent`, and `AliaAskProvider` /
  `useAskAgent` with a lazily loaded sheet. None of them reaches the call's modules (its socket,
  protocol and audio engine), and they never offer a call. Read-aloud and dictation stay.
  CrowdSource's reviewer, which switched `AliaChatSheet` to `@alia.onl/sdk/text`: lazy sheet
  chunk 1,455,831 → 1,357,287 bytes (413.8 → 374.2 KB gzip), `__common.js` 3,978,158 →
  3,962,370 bytes, no new chunk. The README has a table of which entry to import.

### Changed

- `AliaChatContent` no longer imports the call. It draws whatever call `VoiceCallContext` hands it,
  and the root entry and `@alia.onl/sdk/ask` export their chat through `withVoiceCall`, so those
  two behave as before. `check:entries` checks that the text entries never reach the call, on any
  platform, and draw no async boundary on web other than the ask sheet's.

## 21.3.2

### Fixed

- **On web the SDK draws no async chunk boundary of its own**, so an app that lazy-loads its Alia
  sheet keeps the chat in that chunk instead of its first paint. Expo's Metro serializer hoists
  every module two async chunks share into `__common.js`, loaded at first paint; the SDK's own
  `import()` calls (the call's `VoiceSession`, the root entry's `AliaAskProvider` sheet, the
  `expo-audio`, document-picker and image readers) made such chunks inside the app's, and moved the
  whole chat and the Bloom it draws with into `__common.js`. On web those now import statically
  (`.web` forks); native keeps its lazy loads. The root entry's `AliaAskProvider` imports its sheet
  statically on every platform (the root already holds the chat); `@alia.onl/sdk/ask` keeps its
  one lazy boundary. CrowdSource's reviewer: first-paint JS 1.57 MiB gzip → 1.23 MiB, largest
  file 5.05 MiB → 3.79 MiB, its lazy Alia chunk 29 KiB → 404 KiB gzip. `check:entries` holds it.
- **The source compiles under `erasableSyntaxOnly`.** The SDK ships TypeScript source, and a
  consumer that compiles it with `erasableSyntaxOnly` (OxyHQ/website, `tsc -b`) failed with TS1294
  on two constructor parameter properties in `runtime/conversations.ts`
  (`ConversationNotFoundError.conversationId`, the offline store). They are now declared fields
  assigned in the constructor, and the SDK's own `tsconfig.json` sets `erasableSyntaxOnly`, so
  `typecheck` (CI and `prepublishOnly`) refuses parameter properties, enums and namespaces.

## 21.3.1

- Ask Alia follows the active account language resolved by Oxy Services instead of defaulting to
  English. Changes to that language update the open sheet without replacing its conversation.
- Ship a complete Spanish chat catalogue, including composer, voice, menus, thought panel and
  conversation errors. Regional Spanish tags use it; host label overrides remain supported.
- Apply the sheet's labels above its hooks and all its sheets, so sharing errors and the thought
  panel use the same language as the conversation.

## 21.3.0

The SDK runs on Expo SDK 58 (React Native 0.88, React 19.3) as well as Expo 57.

### Changed

- **Peers admit Expo SDK 58.** Every `expo-*` peer is `^57.0.0 || ^58.0.0`, `react-native` is
  `^0.86.0 || ^0.88.0` and `react-native-gesture-handler` `^2.32.0 || ^3.3.0` (SDK 58 ships 3.3).
  `@oxy.so/bloom` is `>=10.21.0`, the first Bloom whose `TextInput` ref props type-check under
  React Native 0.88's strict TypeScript API.

### Fixed

- **A picked image is read with `expo-file-system`'s `File` API** (`new File(uri).base64()`). The
  root entry's `readAsStringAsync` is the legacy API, which throws at runtime since the package
  moved it to `expo-file-system/legacy`, so attaching a photo on iOS or Android failed.
- **An edit and a regenerate call `AliaRuntimeHost.onTurnStart`**, like a send from the composer
  or a retry: each sends a new turn. A host that judges what a turn does against the moment it
  was sent (a host tool's staleness check) used to judge an edited or regenerated turn against the
  turn before it. An edit that sends nothing (an unknown message, empty content) calls nothing.

## 21.2.0

### Added

- **`parseCatalogueTool` and `toolRendererKey` from `@alia.onl/sdk/tools`.** Which app a tool call
  belongs to (`oxy_<app>__<tool>` / `self_<app>__<tool>`) is now readable without loading React
  Native, so a host's own pure models and tests — the code that decides what a screen shows —
  can tell its catalogue's results apart. The main entry exports the same two functions as before.

## 21.1.0

A shared conversation has one address, Alia's, whichever app minted it (`docs/agent-embedding.md`
§6).

### Added

- **`url` on `AliaConversationShare`**: `useShareConversation().share` (and a host's `onShare`)
  gets the link to hand on, `https://alia.onl/shared/<token>`, rather than a token to build its own
  page around.
- **`aliaSharedConversationUrl(token)`**: the same link, for an app that redirects the share links
  it minted before to Alia's page.

## 21.0.0

A conversation records the Oxy app it started in, so an embedding app lists only its own while
the Alia app lists all of them (`docs/agent-embedding.md` §6). The app is named once, on the chat.

### Added

- **`app` on `AliaChatContent`, `AliaChatSheet`, `AliaChatScreen`, `AliaAskProvider` and
  `AliaRuntimeProvider`**: the embedding app's slug (`homiio`, `mercaria`). Every turn carries it
  as `host.app` — with an empty tool list when the chat has no host tools — and
  `POST /v1/conversations/new` and `POST /v1/conversations` carry it as `app`, so a conversation
  the chat starts is labelled with it. Omitted, the chat is Alia's own and labels nothing.
- **`useConversations({ app })`**: only the conversations started in that app
  (`GET /v1/conversations?app=`), composable with `agentId`. The chat's `app` does not imply it:
  the app that wants only its own asks for them.
- **`Conversation.app`**: the app a conversation started in, or `null`.
- **The sheet's recent conversations are the app's.** In a sheet with an `app`, the recents under
  the greeting (20.1.0) are the ones started in that app; Alia's own sheet still lists any.

### Changed (breaking)

- **`AliaHostTools` has no `app`.** Host tools are the chat's `app`'s, which a chat with
  `hostTools` must name; one without throws on render. Move `hostTools.app` to the chat's `app`.
- **`hostRequest(app, tools, outcomes)`** and **`HostOutcomeQueue.dispatch(action, tools, app)`**
  take the app.
- **`aliaQueryKeys.conversations.withAgent(id)` is `filtered({ agentId, app })`.**

## 20.3.0

A host hears when a turn has stopped streaming.

### Added

- **`AliaRuntimeHost.onTurnEnd`**, the pair of `onTurnStart`: called exactly once for each turn
  the runtime sends, once it stops streaming for any reason — finished, stopped (Stop) or failed —
  and only while the conversation that sent it is still mounted, so a surface that left mid-turn
  is never called back. A host that holds back what would take the chat off the screen runs it
  here, instead of watching `useConversationStore().streamingConversationId`.

## 20.2.0

An app mounts its one sheet at the root without the chat in its entry bundle.

### Added

- **`@alia.onl/sdk/ask`**, a leaf entry with `AliaAskProvider` and `useAskAgent` alone. The root
  entry still exports both, but brings the whole chat with them.

### Changed

- **`AliaAskProvider` loads its sheet lazily** (`components/AliaAskSheet.tsx`, one `import()`) and
  mounts it on the first `ask`. Signed in, the module is fetched in the background, so the first
  `ask` does not wait on the network. `check:entries` holds that `./ask` loads none of the chat
  with the entry.
- **Ref and event types are React Native 0.88-ready.** A ref to a `ScrollView` or `TextInput` is
  typed `ComponentRef<typeof …>` (0.88 types both as function components), and key presses are
  `TextInputKeyPressEvent` (`TextInputKeyPressEventData` is deprecated since 0.86). Nothing
  changes on 0.86. The peer ranges stay on Expo 57 / React Native 0.86: Bloom's own `TextInput`
  ref props are not 0.88-ready yet.

## 20.1.0

The one sheet is the whole surface an app needs for an agent: it picks a conversation up again and
the app can close it.

### Added

- **`useAskAgent().resume(agentKey, conversationId)`** opens the sheet of that agent on a stored
  conversation, where the person left it (`AliaChatSheetRef.resume`).
- **`useAskAgent().dismiss()`**, and `AliaAskProvider` forwards a ref to the same `AliaAsk`, for
  the code that configures the sheet and so sits above it — a host-tool executor that changed the
  page under the sheet closes it once the turn is written.
- **The sheet's recent conversations.** Under the greeting, the person's three latest conversations
  with the lead (`AliaRecentConversations`; Alia's sheet lists any). `recentConversations={false}`
  turns it off. New label `recentConversations` (`'Recent'`).
- **`AliaChatContent` `welcomeAccessory`**, drawn under the empty chat's greeting.

## 20.0.0

Generic chat UI is Bloom's; the SDK composes it and keeps only what is Alia's. Two copies the SDK
carried of things Bloom already had are deleted (a clean cut: no aliases).

### Removed

- **`AliaMarkdown`, `AliaMarkdownProps` and `RenderCodeBlock`.** Replies render with Bloom's
  `Markdown` (`@oxy.so/bloom/markdown`, `size="lg"`), which streams (an unfinished trailing
  construct is closed instead of showing its markers, and only the last block is re-read), draws
  accessible links (`role="link"`, an anchor on web) and vets every URL. `react-native-markdown-display`
  is no longer a dependency. A Markdown image (an exclamation mark before a link) now reads as a link carrying its alt
  text and is not fetched; Alia's own images arrive as `[ALIA_IMAGE]` blocks and are unchanged.
- **`joinFlights`.** The join choreography is Bloom's `useAvatarJoin` / `avatarJoinFlights`
  (`@oxy.so/bloom/avatar-flight`), the same one Bloom's `MultiAgentChat` uses; `useParticipants`
  wires the conversation's consulted agents into it, with the same behaviour.

### Changed

- **`ReplyMarkdown`** takes `streaming`, and `onCitationPress` now also receives an inline `[n]`
  marker that names a source (Bloom's `onLinkPress`), not only the references list.
- **`AliaParticipantsHeader`** is Bloom's `AiChatHeader` around `AliaParticipants`.
- **Peer `@oxy.so/bloom` >= 10.17.0**, the first release with `useAvatarJoin` and `AiChatHeader`.

## 19.1.0

An app's own agent may be confined to that app by Oxy (Alia ADR 0021, Oxy ADRs 0044 and 0045).

### Added

- **The SDK says which Oxy app it is in.** Every request that can open an agent — the REST API
  (`useAliaApi`: profiles, features, conversations, threads), the chat stream and the voice call —
  carries the host's Oxy-signed app assertion as `X-Oxy-App-Assertion` (on the voice socket, as
  `appAssertion` in the `auth` frame, because a socket cannot carry a header). It is read at send
  time from the host's `OxyProvider` (`useAppAssertion()` of `@oxy.so/services`), and nothing is
  sent when the provider has none. Alia verifies it and opens an agent Oxy confines to an app only
  inside that app; every other agent is unaffected. Dictation and read-aloud reach no agent and
  send none.

### Changed

- **Peer `@oxy.so/services` >= 11.12.0**, the first release whose `OxyProvider` obtains the app
  assertion.

## 19.0.0

Every agent is the same agent, and any app embeds any of them (ADR 0020; the wire contract is
[`docs/agent-embedding.md`](../../docs/agent-embedding.md), kept with the API). A clean cut: the retired frames and props are deleted, not deprecated,
and there is no compatibility path — a build on an older SDK cannot read the new stream.

### Added

- **Any agent as lead.** `agent?: { id }` on `AliaChatSheet`, `AliaChatScreen` and
  `AliaChatContent`. The chat reads `GET /v1/agents/:id/profile`, and that agent's greeting, name,
  character and starters lead the conversation (`lib/participants.ts`: `lead = profile ?? ALIA_LEAD`);
  the welcome waits for the profile rather than greeting as Alia. The composer's placeholder and
  the welcome→header flight (`leadToProfile(lead)`) name the lead.
- **One participants header, with Bloom's join flight.** `AliaParticipants` draws Bloom's
  `AgentProfile` with `[lead, ...joined]`. When the lead consults an agent, the agent's reply is
  drawn under its own `AgentReplyIdentity` (anchor `reply:<agentId>`) and its avatar flies into
  the header — `centeredLanding(14)`, merging, 950 ms, staggered by 120 ms when several join, one
  batch at a time — and the header gains it when the flight lands (at once with reduced motion; an
  agent already in a loaded conversation is simply there). `useParticipants`, `joinFlights`,
  `AliaParticipantsHeader` (the participants between the AI chat shell's own buttons, for a host
  whose header slot takes a string title) and `ANCHORS` are exported. `one-thread.test.tsx` fails if
  any other file imports `AgentProfile` or builds a join flight.
- **Consult stream events.** `alia.agent_start | agent_delta | agent_tool | agent_end`, read
  strictly (`parseConsultEvent`): a frame of another version or shape is dropped whole. Each
  consultation is one message carrying `agentInfo`, named `<assistantMessageId>-agent-<n>` in the
  order of its start, as the server stores it; its tool calls and results stream into it.
- **Host tools.** `hostTools?: { app, definitions, execute }` declares the app's UI effects with
  every request (`host: { app, version: 1, tools, outcomes? }`). An `alia.host_action` is performed
  once by `execute`; its outcome (`applied | inline | rejected | stale | failed`) rides the next
  request, and stays queued when a request carrying it does not get through. Screen state is the
  existing `clientContext`, built by the host per turn.
- **Tool-result renderers.** `toolRenderers?: Record<'<app>:<tool>', (result) => ReactNode>`, keyed
  only from `oxy_<app>__<tool>` / `self_<app>__<tool>`, drawn before (and instead of) the generic
  tool card, for consulted agents' results too.
- **Feature gates.** `GET /v1/agents/:id/features`; the default attach menu (photos and files)
  offers a row only where the lead's feature is available or locked, and a locked row calls
  `onFeatureLocked(key)` instead of a picker. A turn refused with `feature_entitlement_required`
  (in the stream or before it) calls `onFeatureLocked(feature)` and hands the words back to the
  composer. Documents are uploaded to the person's Oxy Files (`oxyServices.assets.upload`,
  private) and sent as a `{ type: 'file', file: { file_id, filename, mime } }` part.
- **`AliaAskProvider` + `useAskAgent()`.** One mounted sheet; `ask(agentKey?, turn?)` opens it on an
  agent of `agents: Record<string, { id?: string }>` (no id = Alia), or opens Oxy's sign-in when the
  session cannot call Alia. It carries `hostTools`, `toolRenderers`, `labels`, `voice`,
  `clientContext`, `onFeatureLocked` and `onShare` for every agent.
- **Sharing.** `useShareConversation()` (`POST`/`DELETE /v1/conversations/:id/share`),
  `useSharedConversation(token)` and `<AliaSharedConversation token>` (`GET /v1/shared/:token`,
  no session, read-only through the SDK's own thread). `useConversations({ agentId })` lists the
  conversations with one agent.

### Breaking

- `AliaChatContent`'s `agentId` prop is `agent: { id }`.
- `AliaChatState.agents` is `AliaChatState.participants` (`{ lead, joined }`); `AliaChatAgent` is
  gone (`AliaChatAgentRef` names the `agent` prop). `AliaChatHeader` takes `participants`, not
  `agents`.
- `AliaChatSheet` / `AliaChatScreen` `onShare` receives the minted share
  (`{ conversationId, token, expiresAt }`) instead of nothing.
- `labels.placeholder` is `(leadName) => string`; `labels.addDocuments` is new.
- `ALIA_ANCHORS` and `ALIA_TO_PROFILE` are `ANCHORS` (`lead:welcome`, `participants`,
  `reply:<id>`) and `leadToProfile(lead)`.
- The retired single `alia.agent` frame and the `delta.agent_message` chunk are no longer read.
- **No agent asks for approval.** Removed: `alia.approval_request` / `alia.approval_result` in the
  chat stream and on the agent-session socket; `PendingApproval`, `PendingApprovalResult`,
  `Message.pendingApproval`, `Message.pendingApprovalResult`; `ApprovalDecision`,
  `AgentApprovalRequest`, the `approval_request` / `approval_result` activity events,
  `AgentActivityState.approvalRequest` / `approvalResult`, `respondApproval` of `useAgentActivity`;
  the `waiting_approval` turn lifecycle and the `waiting` thought step (copy
  `thought.waitingApproval`); the voice protocol's `approval.requested` and
  `onApprovalRequested`. A question the agent asks (`askUserQuestion`) stays.
- **A plan is shown, never approved.** `alia.plan_preview` still draws `PlanPreviewCard`, now the
  steps alone: its Approve and Cancel are gone, and so are what they did. Removed:
  `approvePlan` / `rejectPlan` of `useConversationStream` and `useConversationThread`,
  `onApprovePlan` / `onRejectPlan` of `AliaThread`, `PendingPlan.approved` / `rejected`,
  `PlanPreviewCard`'s `onApprove` / `onReject` / `approved` / `rejected`, and the labels
  `planApprove`, `planCancel`, `planApproved`, `planCancelled`. The work log's `plan_approved`
  entry is `plan` (copy `thought.audit.plan`, "Plan"), listed for every plan shown.
  `Message.pendingPlan` is `Message.plan`, and its type `PendingPlan` is `MessagePlan`
  (`{ planId, steps }`): nothing about it is pending.
- **No agent mode.** `AliaTurnRequest.agentMode` is gone and no `agentMode` is sent: Alia consults
  agents with `consultAgent` whenever she needs to. The work-log copy of `askAgent` /
  `delegateToAgent` is `consultAgent`'s.
- `usePhotosMenu` is gone (the default menu is `useAttachMenu`). `buildMessageContent` takes an
  optional document `upload` as its third argument.

## 18.1.0

- **The SDK declares its CSP, and the voice call needs no `blob:` script.** In an app with a
  Content-Security-Policy (Mention) the call failed twice over: `connect-src` lacked
  `wss://api.alia.onl`, and the worklets were `blob:` URLs that `script-src` blocks
  (`Failed to load worklet module script`). `@alia.onl/sdk/csp` exports `ALIA_SDK_CSP` and
  `withAliaSdkCsp()` (`OxyCspExtensions` of `@oxy.so/core`), derived from the same origins the
  SDK's URLs start from (`lib/origins.ts`); a test fails if the source names an origin it does not
  declare. The worklets are one plain module, `worklets/voice-processors.js`, taking their numbers
  as `processorOptions` and served by Alia's web app under its content hash
  (`https://alia.onl/sdk/voice-worklets/<revision>.js`, CORS open, every revision kept), under the
  `script-src https://alia.onl` the avatar already needs. The API's URL is defined once (the
  dictation, read-aloud and voice hooks each had their own copy).

## 17.1.0

- **`AliaAvatarIcon` is her still until she moves.** At icon size it drew Alia through the live 3D
  runtime, so a header button cost every cold load of the app around it the whole runtime from
  alia.onl (measured: 31 requests, 16.1 MiB in headless Chromium; Mention's home header). It is now
  Bloom's `Avatar` with her character and a still made ahead of time (`characterStill`, Bloom
  10.9.0), a 16 KB PNG in the source: nothing of the runtime loads until she thinks or works, when
  she goes live and plays her working turn as before, with the still under her until the first
  frame. Reduced motion keeps her a still. `bun run render:avatar-still` redraws the still with the
  installed Bloom's runtime; a test fails if `ALIA_AVATAR` changes without it. Peer
  `@oxy.so/bloom` is `>=10.9.0`.

## 17.0.2

- **The composer has its loader again.** While a turn runs, the pill is wrapped in Bloom's
  `ComposerLoader` (the light that laps its rim) with `surface={false}` and `frosted`, as the
  composer had before it became `ComposerPill` (15.1.0) and lost it. A question Alia asks sits
  beside the loader instead of inside the pill's `question` slot, so the light does not ring it.

## 18.0.0

One thread, one conversation screen. The Alia app's thread — its turns, cards, work log, thought
panel, history, search and scroll window — moves into the SDK, and `AliaChatContent` becomes the
whole conversation: the bottom sheet, `AliaChatScreen` and the app are frames around it. What the
app keeps is what is its own: the sidebar, the right panel, the column layout that mounts them,
its routes and its callbacks.

- **Breaking: the sheet and the screen draw the app's thread.** `AliaChatMessageList` and
  `ThinkingBlock` are gone, with the avatar-identity reply they drew. The turns are Bloom's AI Chat
  turns (`AliaThread`, `ThreadRow`), with copy, like/dislike, read aloud, regenerate, edit, the
  long-press menu, day lines, tool cards, the "Worked for…" line and the failed turn's toast with
  Retry. `renderMarkdown`, `onEditMessage`, `onThumbsUp`, `onThumbsDown`, `onApprovePlan` and
  `onRejectPlan` are removed from `AliaChatContent`: the thread edits in the composer, votes through
  the API (`PATCH /v1/conversations/:id/messages/:id/vote`) and answers plans itself.
- **Breaking: `AliaChatContent`'s `header` is `chrome`.** `chrome(state)` returns
  `{ header, title, project, actions }`, the whole of what the container draws around the thread
  (the breadcrumb included). `AliaChatState.clear` is `startOver`; it also carries `conversationId`,
  `clearMessages`, `openSearch` and `getMessages`. `AliaVoiceOptions` loses `isFocused` (the chat
  has one, for the ambient field too) and gains `sounds`.
- **New: what a host brings to `AliaChatContent`.** `threadHandle` (an agent's permanent thread:
  history above, search, jump), `ephemeral` (ghost mode), `model` + `onModelChange` +
  `deviceModels` (the power-level selector: the seven levels from `buildPowerLevelOptions`, then
  the person's own devices), `addMenu` (the host's rows; photos by default), `composerStatus`,
  `surface`, `layout`, `isFocused`, `bottomInset` (now gives way to the keyboard,
  `KeyboardSafeAreaFloor`), `onSignInRequired`, `renderUsageLimit`, `onSuggestionPicked`.
  `AliaSuggestion.template` marks a line with blanks to fill.
- **New: where the work of a turn is read.** `ThoughtPanel` draws the selection of
  `useThoughtStore` (`open`, `setTab`, `sync`, `close`); the host places it. `AliaRuntimeHost`
  gains `showThought(opening)` (return `false` to decline an automatic opening), `openAutomation`
  (a scheduled-task card is a link only where the host says where it goes) and `faviconUrl`.
  `AliaChatSheet` opens it in a sheet over the conversation. `FilesAndSources` takes
  `outputActions` (`canOpen`/`open`): asking whether a file opens no longer opens it.
- **New: the weather, market and FairCoin cards are the SDK's.** Their tools are in the pipeline
  every Alia surface calls and the numbers travel in the message, so any surface that draws Alia's
  reply draws them.
- **New: `AliaRuntimeProvider speech`** (`voice`, `tone`, `language`) for read-aloud, dictation and
  calls; `useTTS` takes its `apiUrl` and preferences from it.
- **New: the thread's data layer, in `@alia.onl/sdk/runtime`.** `useThreadHistory`,
  `useThreadSearch`, `useThreadWindow`, `useAgentActivity` (and `applyActivityEvent` /
  `hydrateActivity` in `/model`), `useThoughtStore`, `aliaQueryKeys.threads`,
  `AliaApi.patch`, `ConversationThread`, `AgentRun` (`useConversationThread` now
  returns `agentRun`), and `useConversation(undefined)`. The agent routes are Alia's own clients'
  (outside `/v1`).
- **New: `@alia.onl/sdk/model`** also carries the power levels (`POWER_LEVELS`,
  `resolveModeSelection`…) and `triggerLabel` / `cronLabel`.
- **Changed: `AliaChatScreen`'s ambient field takes the whole screen's shape** (`layout="screen"`, the default); the sheet keeps its smaller one (`layout="sheet"`).
- **Changed: `labels.locale`** (the language `labels.t` speaks, for dates, days and prices). The
  chat's English covers every key the thread asks for (`tests/lib/copy-keys.test.ts` reads the
  source and fails on one it lacks).
- **Changed: `AliaMarkdown` defaults its body face to Bloom's** (`MARKDOWN_BODY` is gone), and
  `ReplyMarkdown` — rich blocks, references list, code card — is the reply's renderer.
- **New peers:** `expo-web-browser`, `react-native-css`; `expo-clipboard` is no longer optional.
- **Fixed:** the thought panel asked "can this file open?" by opening it, once per output, while
  rendering.

## 17.1.0

- **New leaf entry `@alia.onl/sdk/avatar`.** `AliaAvatarIcon`, `AliaAvatar`, `ALIA_AVATAR` and
  `useAliaActivity` without the chat: an app draws Alia's live avatar on a header button and keeps
  the conversation UI behind a lazy import, instead of putting the whole SDK in its entry bundle.
  `check:entries` holds the leaf free of the sheet, the composer, the markdown renderer and the
  voice call. The root entry still exports the same four.

## 17.0.1

- The task labels follow the API's tool loader: `loadTools` ("Loading tools" / "Loaded tools")
  replaces `useApps`, which the API no longer has. A conversation stored with `useApps` calls
  still replays; the call just shows its raw name.

## 17.0.0

One conversation runtime. The sheet, `AliaChatScreen` and the Alia app are frames around the
same data layer and the same conversation screen: conversations are persisted, listed, opened,
renamed, deleted and cleared through the same hooks, a turn is the same stream, and a
conversation started in one surface is the same conversation in the others. The runtime is the
app's, moved and generalised (`src/runtime`).

- **Breaking: the sheet and the screen have conversations.** Turns are stored, and the SDK
  speaks only to `/v1` (`POST /v1/chat/completions`, `/v1/conversations`): bearer, no cookies,
  public CORS, so it works from every Oxy app's web origin with no backend in between. The API
  gained `/v1/conversations` (the same router as `/conversations`, behind a person's session
  only) for this. The consumer-backend relay the README used to document is no longer needed.
- **Breaking: `useAliaChat`, `UseAliaChatOptions`, `UseAliaChatReturn`, `AliaChatStreamError`,
  `AliaChatFailure` are removed.** Use `useConversationThread`.
- **Breaking: the `agents` prop is gone** from the sheet, the screen and `AliaChatContent`
  (the pre-opened agent message of a delegation is the thread's agent run now).
- **Breaking: `model`** is sent as given (a power level — `auto`, `instant`, `medium`, `high`,
  `xhigh`, `pro`, `ultra` — or an exact `publisher/model`) instead of being checked against
  `GET /catalogue` first. The catalogue helpers (`fetchCatalogue`, `parseCatalogue`,
  `resolveSelection`, `resolveModelId`, `clearCatalogueCache` and their types) are removed: the
  SDK itself no longer reads the catalogue, and people choose power levels, not model names.
- **Changed: the header's Clear starts a new conversation** in the sheet and the screen (the
  thread empties and the next turn opens a fresh conversation); nothing is deleted, the old one
  stays in the list. Deleting or emptying a stored conversation is `useDeleteConversation` /
  `useClearConversation`.
- **Breaking: `ChatMessage` is the runtime `Message`:** `createdAt` is an ISO string, and a
  `ToolInvocation` always has a `toolCallId`. Agent answers use the server's ids
  (`<reply id>-agent-<n>`).
- **Breaking: voice.** `openElsewhere` and `owner` are gone from `useVoiceLauncher` and
  `AliaVoiceOptions`; `conversationId` and `agentId` belong to the chat. A call always lives in a
  conversation: the open one, or — on a new-chat screen — one created when the call starts (after
  the gate) and shown, and it opens on the screen that shows that conversation — in place in the
  sheet, on the destination route in a navigating host (`useVoiceCallRequests`). `start()` is
  async. New options `resolveConversation` and `accountId`; a live call now ends when the screen
  shows another conversation, loses focus or changes account.
- **Who owns the open conversation:** a host that navigates (`runtime.openConversation`, or one
  from an outer `AliaRuntimeProvider`) decides; with none, `AliaChatContent` keeps its own.
- **Breaking: `labels.workLog` is `labels.t`, and `englishWorkLog` is `englishCopy`.** One translator
  keyed like the Alia app's catalogue asks for every string that is not a fixed `labels` field
  (the work log, the thread, the thought panel…); the app hands its own `t` in, a host without one
  reads English (`src/lib/copy-en.ts`).
- **Breaking: `ChatMessage` is `Message`** (and `ToolInvocation` always has a `toolCallId`).
- **New leaf entries.** `@alia.onl/sdk/model` is the conversation as pure data — the records and
  what a list of messages becomes before anything draws it (`timelinePositions`, `buildSteps`,
  `extractSources`, `cardOf`, `daySeparators`, `buildConversationMarkdown`…), no React, no Oxy
  client. `@alia.onl/sdk/runtime` is the data layer (hooks, cache, stores) and re-exports the model.
  `check:entries` holds both leaves free of the UI and the call.
- **New peer: `@tanstack/react-query`** (the runtime's cache; `OxyProvider` already mounts it).
- **New:** `AliaRuntimeProvider` / `useAliaRuntime` (`apiUrl`, `chatUrl`, `offline`, `streamFetch`,
  and `host: AliaRuntimeHost`: navigation, `onUsage`, `onArtifact`, `onToolResult`, `onContext`,
  `onAgentTurn`, `onTurnPreview`, `turnRequest`, `deviceInfo`, `subscribeConversationMessages`),
  `useConversations`, `useConversation`, `usePrefetchConversation`, `useCreateConversation`,
  `useRenameConversation`, `useDeleteConversation`, `useClearConversation`, `useSaveConversation`,
  `useConversationThread`, `useTurnEdit`, `useComposerDraftStore` (+ `useComposerDraft`,
  `useDraftAddress`), `useConversationStore`, `aliaQueryKeys`, `useAliaApi`, `AliaApiError`,
  `buildMessageContent`, `UsageLimitError`, `FailedTurn`; `AliaChatContent` takes
  `conversationId`, `onConversationChange`, `agentId` and `runtime`.
- **New labels:** `newChat`, `sendFailed`, `signInRequired`, `conversationSaveFailed`,
  `conversationDeleteFailed`, `conversationCreateFailed`, `conversationClearFailed`,
  `attachmentNotSent`, `attachmentUnreadable`.
- The composer's text and photos are the shared per-conversation draft (they survive closing the
  sheet and failed sends restore them).

## 16.0.0

Voice is part of the conversation screen. The sheet, `AliaChatScreen` and the Alia app now run
the same call, with the same words and the same behaviour, instead of each orchestrating it.

- **Breaking: the `voiceSession` prop is gone** from `AliaChatContent`, `AliaChatScreen` and
  `AliaChatSheet`, together with the `VoiceSessionComponent` type. Voice is on by default; pass
  `voice={false}` for a text-only chat. `voice={{ ... }}` (`AliaVoiceOptions`) brings the host's
  part: `canStartVoice` (answers `'sign-in' | 'plan-required' | 'credits-exhausted' | null`;
  the SDK tells the person, `onVoiceBlocked` adds navigation or sign-in), `onCallEnded` (refresh
  credits and the thread), `onNotice` (default: Bloom's toast), `conversationId`, `agentId`,
  `locale`, `voice` (`'male' | 'female'`), `onMessagesSaved`, `owner` and `isFocused` (a live
  call ends when the screen is no longer on show or the account/conversation changes) and
  `openElsewhere` (a screen with no conversation to hold the call opens one and hands over).
- **Breaking: `VoiceSessionProps.onEnd` takes no argument.** `VoiceSession` itself says why a
  call failed (`labels.voiceError(code)`), that it ended without failing
  (`labels.voiceEnded(reason)`: moved to another device, time limit, silence, credits, server
  shutdown; a hang-up says nothing) and, once, that it is about to end
  (`labels.voiceEndingSoon`, also shown in the bar), through `onNotice`. New `onMessagesSaved`
  and `onNotice` props.
- **Breaking: labels.** `voiceFailed` is replaced by `voiceControls`, `voiceEnded`,
  `voiceEndingSoon` and `voiceBlocked`. `AliaChatLabelsProvider` and `useLabels` are exported.
- **New:** `useVoiceLauncher` (the host side of a call: gate, state, ownership), `AliaVoiceCall`
  (the call bar, loaded on its first use), `toastNotice`, `VoiceNotice`, `VoiceBlockReason`.
- **Breaking: `react-native-audio-api` is a required peer** (it was optional): the conversation
  screen includes the call. It is still only evaluated on the first call (one lazy `import()`),
  and `check:entries` now holds that, not the old isolation.

## 15.3.0

- **The composer is Bloom's `ComposerPill`.** `AliaComposer` (the sheet's, the screen's and the
  Alia app's one composer) was built on `ComposerPanel` in 13.2.0, which changed the sheet's
  look. It is the pill again — the compact composer the sheet always had — carrying everything the
  app needed from the panel: the power-level picker (`modes` → the pill's `permissions`), the
  docked questions and the status tab. Requires `@oxy.so/bloom` >= 10.6.0, where the pill takes
  them. No prop of `AliaComposer` changes.
- The 13.1.1 note under 13.2.0 below (the avatar flights load the runtime) shipped in 13.2.0.

## 15.2.1

- **The shipped source compiles under `noUnusedLocals`.** The package ships its `.tsx` source, so a
  consumer's own `tsc` (an app with `noUnusedLocals`/`noUnusedParameters`, such as the Oxy website)
  type-checks it and failed on eight unused imports in `AliaChatMessageList` (`Pressable` and the
  reanimated worklet helpers, left behind by the work-log move). They are gone, and the SDK's
  tsconfig now turns the two flags on so it cannot regress.

## 15.2.0

- **`AliaChatSheetRef.present(turn?)`.** Given a turn (`{ text, images? }`), the conversation opens
  over the sheet with that message already sent: the "ask Alia about this" button of a profile, a
  post or a file (the way X opens a conversation with Grok about a post). Without a turn nothing
  changes. `AliaTurn` is exported.

## 15.0.0

A voice call is a realtime speech-to-speech session through Alia and Kaana, and the composer's
microphone is transcribed by a Kaana model (Alia ADR 0017). Nothing is recognized by the browser
or the operating system any more, anywhere in the SDK.

- **Breaking: `useVoiceRoom` is a call over Alia's `GET /v1/voice/session` WebSocket.** It sends
  the microphone as PCM16 24 kHz frames and plays the answer's PCM16 frames; turn detection and
  barge-in are the model's, on the server, and tools, memory and the stored transcript are Alia's.
  New options: `conversationId` (where the transcript is stored; omitted, each call starts a
  conversation of its own), `agentId`, `voicePreference`, `lang`, `onMessagesSaved` (refresh the
  thread), `onApprovalRequested`, and the test seams `createAudioEngine` / `openSocket`. Gone:
  `sendTurn`, `chatModel`, `model`, `endOfUtteranceMs`, `bargeIn`, `synthesisError`, `turnError`,
  `turnErrorCode`, `warning`, `warningCode`.
- **Honest states.** `callState` (`VoiceCallState`) is `connecting` → `listening` (only once the
  session is ready upstream, the microphone delivered a buffer AND Alia acknowledged the first
  appended audio) → `user-speaking` → `thinking` → `using-tool` → `speaking` (only when the first
  answer frame is PLAYING) → … → `ended { reason }` or `error { code }`, plus `reconnecting`
  while a dropped socket resumes within the session's resume window or Alia re-opens the session
  upstream. `roomState` (now with `reconnecting`) and `agentState` are its coarse projections;
  `endedReason` says why a call ended — `call-moved-elsewhere` (the person opened a call
  elsewhere) is a reason, not an error. `endingSoonMs`, `model` (the serving model's name; never
  the operator) are new.
- **Barge-in:** when the server hears the person start speaking, the playback queue is flushed and
  Alia is told how many milliseconds of the answer were actually heard, so the model remembers
  what was said, not what it generated.
- **The audio engine** (`createVoiceAudioEngine`, `VoiceAudioEngine`): web is `getUserMedia` with
  echo cancellation, noise suppression and gain control plus two `AudioWorklet`s (capture to
  24 kHz PCM16, jitter-buffered playback) in one `AudioContext` — Firefox gets calls. iOS and
  Android use **`react-native-audio-api`** (new optional peer, `^0.13.6`), capture and playback in
  one native stack; iOS runs `playAndRecord` in mode `voiceChat` (voice processing). **A host app
  needs a new native build** with the library's config plugin. On Android the library exposes no
  `voiceCommunication` input preset yet, so platform echo cancellation is a gate to measure on
  device (ADR 0017 §4).
- **Breaking: `useSpeechToText` and `useSTTStore` are replaced by `useDictation` and
  `useDictationStore`.** Dictation records a clip (`MediaRecorder` on web, Opus/WebM or MP4 on
  Safari; the `expo-audio` recorder on iOS/Android, m4a sent as `audio/mp4`) and transcribes it with
  `POST /v1/audio/transcriptions` when the person stops. States: `idle`, `requesting-permission`,
  `recording` (only once the recorder started; levels are the recorder's), `transcribing`,
  `error`. The text arrives through `onText`, never partially; a failed transcription keeps the
  clip for one `retry()`. Clips stop by themselves at five minutes, and `remainingMs` counts the
  last 30 s. `requestTranscription` and `DictationError` are exported. Dictation works in Firefox
  now.
- **`AliaComposer`** dictates with `useDictation`: the transcription is appended to the draft the
  person has when it arrives, a failure is said with a Retry that re-sends the same clip, and the
  time left shows over the composer in the last 30 s. New prop `apiUrl`; new label
  `dictationRemaining`.
- **Breaking: `VoiceErrorCode` is rewritten.** The recognizer's codes (`speech-*`,
  `microphone-*`, `recognizer-*`, `no-audio-input`, `turn-failed`, `no-answer`, `not-played`,
  `synthesis-*`) are gone. It is now Alia's call codes (`not-authenticated`,
  `credential-not-supported`, `plan-required`, `credits-exhausted`, `agent-unavailable`,
  `invalid-request`, `resume-unavailable`, `realtime-unavailable`, `realtime-limited`,
  `realtime-rejected`, `realtime-failed`), the device's (`mic-denied`, `mic-unavailable`,
  `connection-lost`, `voice-unavailable`) and dictation's (`too-long`,
  `transcription-unavailable`, `transcription-limited`, `transcription-rejected`,
  `transcription-failed`). An app with its own translations replaces its keys.
- **Removed:** `createAliaVoiceTurnSender` and the `VoiceTurn*` types, the device recognizers
  (`speech-recognition*`, `chooseSpeechRecognizer`), `isInterruption` and the rest of
  `voice-text`, and the **`expo-speech-recognition` peer** — a host app removes it and its config
  plugin. Read-aloud (`useTTS`, `/v1/audio/speech`) is unchanged.
- `VoiceSession` takes `conversationId`, `agentId`, `locale` and `voice`; `VoiceControls` takes
  `callState` and shows `reconnecting` and `usingTool` (new labels).
- The `./voice` entry still holds the call: `scripts/check-entry-isolation.mjs` now also proves the
  root entry never reaches `react-native-audio-api` (nor `expo-speech-recognition`).

## 14.1.0

An "Ask Alia" button can show her live avatar and react to what she is doing.

- **`AliaAvatarIcon`**: a Bloom icon component (`icon={AliaAvatarIcon}`) that draws the live avatar
  at the icon size under its own `AgentAvatarProvider` on `ALIA_CHARACTER_RUNTIME_URL`, not interactive.
- **`useAliaActivity()`** returns `'idle' | 'thinking' | 'working' | 'writing'`, the busiest of the
  turns running in this app (`useAliaChat` now publishes its lifecycle to a shared store) and the
  server's `alia:activity` events for the signed-in person (one shared `socket.io-client` connection
  per API origin, none while signed out, closed with the last consumer). New dependency:
  `socket.io-client`. Needs the API that emits `alia:activity` (an older API simply never sends it:
  buttons then follow local turns only).
- The header mark and the buttons read a turn from one function (`turnActivityState`).

## 14.0.0

Read-aloud asks the server every time, and the server answers a clip it already made from storage:
a message read aloud twice, or a sentence voice mode says again, is synthesized and paid for once.

- **Breaking: `useTTS().readAloud(messageId, text, conversationId?)`** loses its fourth argument,
  `audioUrl`. A message no longer carries a stored clip of its own: `POST /v1/audio/speech` finds
  the clip by its text, voice, speed and speech model, for the signed-in person, and answers a
  stored one at once. There is no "play the stored link, remake it if it has gone" path any more.
- **Breaking: `ChatMessage.audioUrl` is removed.** `GET /conversations/:id` no longer sends it.
- `requestSpeechClip`'s `conversationId` + `messageId` now file the clip under that conversation,
  so deleting or clearing the conversation deletes it. The route still answers 404 for a message
  the person does not hold, and `requestId` is present only when the clip was made by that request.

A voice call says "Listening…" only while something listens.

- **`useVoiceRoom` stays `connecting` until the recognizer has started** (`roomState` is
  `'connected'` and `agentState` `'listening'` from the first session's start, not from
  `connect()`), and a session that does not start within 8 s ends the call as
  `recognizer-not-started`.
- **An `aborted` nobody asked for is a failure.** Chrome runs one microphone recognition per
  browser and a new one aborts the live one, in any tab; the engines now report that as the
  failure code `interrupted` (only the abort the caller asked for stays silent), and a call cut
  off three times in a row ends as `recognizer-aborted` instead of restarting forever. The web
  engine serializes its own sessions, so a page never aborts itself.
- **The call watches itself while it listens:** voice-level sound for 5 s with no word back ends
  it as `recognizer-unresponsive`; five sessions in a row that end without listening end it with
  their error's code; a microphone silent for 10 s raises **`warning` / `warningCode`**
  (`no-audio-input`) without ending the call. Recognizer errors are logged as a structured
  `console.warn`, never with the transcript.
- **`VoiceErrorCode` gains** `recognizer-not-started`, `recognizer-unresponsive`,
  `recognizer-aborted` and `no-audio-input` (an app with its own translations adds them);
  `VoiceControls` takes a `notice` it shows in place of "Listening…". Dictation reports an
  interrupted session as `recognizer-aborted` too.

## 13.1.1

- **The avatar flights load the runtime too.** 13.1.0 mounted the character runtime provider inside
  the chat, but the sheet's avatar-flight layer (the avatar that flies from the welcome into the
  header) is drawn outside it, so it asked the host for its own `/bloom-character/runtime.mjs` and got
  the app's HTML back ("Expected a JavaScript-or-Wasm module script but the server responded with
  a MIME type of text/html"). `AliaChatSheet` and `AliaChatScreen` now wrap everything they draw in the
  provider, once; `AliaChatContent` no longer mounts one (it is not an entry point on its own).

## 13.2.0

One composer for the sheet, the screen and the Alia app: the app's composer moved here and the
app consumes it.

- **`AliaComposer`** (exported) is Bloom's `ComposerPanel` plus what every Alia surface needs the
  same way: files by paste and drop (read with real progress, retried, refused with a sentence),
  dictation, the suggestions over the field and the questions Alia asked, docked above it. What
  differs per surface is a prop: `addMenu` / `onAddMenuSelect`, `modes` / `mode` /
  `onModeChange` (a power-level selector), `attachments` / `onAddAttachment` /
  `onRemoveAttachment` (a composer given no `onAddAttachment` takes no paste or drop),
  `attachmentKinds` (`['image']` refuses a document with a sentence), `suggestions`, `questions`,
  `status`, `emptyAction`, `accessory`, `onKeyPress`, `speechLanguage`, `labels`, `onError`.
  `AliaChatContent` (so the sheet and the screen) renders it with photos, voice and suggestions;
  a host gets today's behaviour with no setup.
- **The sheet's composer is the panel, not the pill.** The pill has no mode selector, status tab
  or question slot, which the Alia app needs; the sheet and the app now draw the same card. The
  agent-working light (`ComposerLoader`) is not drawn around it, as in the app: a turn in flight
  is its stop control and the thread's thinking line.
- **Photos are `AliaAttachment`s** (exported type): the chat's picked photos wait as the same
  tiles a dropped or pasted image becomes, with the same remove and error states.
- **`AliaChatLabels` gains** `composerMessage`, `composerAddMenu`, `composerModes`,
  `composerVoice`, `composerSend`, `composerStop`, `composerRemove`, `composerRetry`,
  `composerUntitled`, `fileReadFailed`, `fileTooLarge`, `fileEmpty`, `fileUnsupported`,
  `dropHint`, `dropUnavailable` and `voiceError(code)`, all with English defaults. A nested
  `AliaChatLabelsProvider` now refines the labels already in reach instead of resetting them.
- **`usePendingQuestions(messages, isStreaming)`** (exported) is the "asked above the composer,
  put away until she asks again" rule both the chat and the app used to keep a copy of.
- **`classifyIntake` / `MAX_ATTACHMENT_BYTES`** (from `@alia.onl/sdk/tools`) are the rules a file
  passes to be attached.
- **The sheet focuses its composer once it has presented.** `AliaChatSheet` hands each sheet's
  `animatedProgress` (Bloom's own "fully presented" signal, no timer) to its chat, whose composer
  takes focus when it reads `1`: the person can type at once and the keyboard opens on native. It
  focuses once per `present()` for the main sheet and for the conversation sheet over it; dragging
  a sheet part-way and letting go does not take the focus again. `AliaChatContent` takes
  `presentedProgress` for a host that builds its own sheet; the screen and the app's own screens
  pass none and keep their focus. Not verified on a device.

A voice call that cannot speak ends and says why, instead of listening on in silence:

- **`requestSpeechClip` throws a `SpeechClipError`** (exported) with the route's HTTP `status`,
  its typed `code` (`SPEECH_UNAVAILABLE`, `SPEECH_LIMIT_REACHED`, `SPEECH_REJECTED`,
  `SPEECH_PROVIDER_FAILED`, `SPEECH_GENERATION_FAILED`, `INVALID_REQUEST`, `NOT_AUTHENTICATED`, or
  `null`), `retryable` and `requestId`. An empty token is `NOT_AUTHENTICATED` without a request.
- **`useVoiceRoom` ends the call when a clip cannot be made or played**, after the answer has
  finished streaming into the transcript, with `errorCode` `synthesis-unavailable`,
  `synthesis-limited`, `synthesis-rejected`, `synthesis-failed`, `not-authenticated` (no session
  token) or `not-played`; `synthesisError` is the `SpeechClipError` behind it. A turn no longer
  skips a sentence it could not speak, and `turnErrorCode` is no longer `not-played`.
- `VoiceErrorCode` gains the four `synthesis-*` codes; an app that translates every code needs
  their sentences.

## 13.1.0

The chat works in any app without host setup it did not document in code:

- **The avatar loads.** The chat mounts Bloom's `AgentAvatarProvider` itself, pointing at Alia's
  shared runtime (`ALIA_CHARACTER_RUNTIME_URL`, served with CORS open); a host that serves its own
  passes `characterRuntimeUrl`. Before, an app that had not hosted the 214 MB runtime showed
  Bloom's "unavailable" state.
- **The empty chat greets.** With no `welcomeGreeting` it greets the signed-in person by name
  (`labels.greeting` / `labels.greetingNamed`). Before, it drew nothing.

## 13.0.0

Fixes found by driving the sheet end to end (the sheet shows plans, links citations, nests lists):

- **A plan is drawn.** `plan_preview` was parsed but the sheet passed no handlers, so the card
  never showed. `useAliaChat` now returns `approvePlan` / `rejectPlan` (approve collapses the
  card to "approved"; reject collapses it and stops the turn) and `AliaChatContent` uses them
  unless the host passes its own.
- **Citations link.** `[n]` markers in a reply link to their sources (`linkifyCitations`,
  `normalizeCitationMarkers`, `citationLabel` are exported from `@alia.onl/sdk/tools`; the app
  re-exports them instead of keeping a copy).
- **Nested lists** draw under their parent instead of inline beside it.
- A finished research step reads "Researched", not "Researching".
- A turn that ends at a question card with no sentence before it counts as answered.

- **BREAKING: an agent is drawn with the look the server stores for it.** `agentCharacter(id)` (a
  look hashed from the id) is removed; `readAgentCharacter(value)` parses a stored character
  (Bloom's `parseAvatarCharacter`) and falls back on `DEFAULT_AGENT_CHARACTER`. The `alia.agent`
  event carries `agentCharacter`, and `agentInfo` has `character`. `AliaChatAgent` has `character`;
  `AliaChatSheet` / `AliaChatScreen` take `agents` (the host's directory) so a delegation's
  thinking avatar is the agent's own before its answer arrives. Needs a server that sends
  `agentCharacter`; release this SDK first, since the stream parser rejects unknown keys.
- **The one who answers thinks with its own avatar, and it is the same avatar that settles under
  the reply** (Bloom's `AgentReplyIdentity`, as in the multi-agent chat). While Alia works, her
  avatar is the indicator, large with "Thinking…", where the `AgentThinking` line was; when her
  text starts it shrinks under it with her name. A call to an agent (`delegateToAgent` /
  `askAgent`, its `agentId` and `agentName` or `agent` arguments) opens the agent's message at
  once, empty and thinking, and its answer fills that same message, so the avatar never remounts;
  an agent that never answers leaves no message. Alia's reply now carries her identity row, as the
  agents' do.
  The reasoning is part of that same component (`AgentReplyIdentity`'s `reasoning`): while the
  turn thinks, "Thinking… ⌃" folds it under the avatar's row, and once the reply starts it is the
  closed "Thought for N seconds" block above it (`ThinkingBlock` draws nothing while it streams, so
  there is one thinking indicator, not two).
- **No jumps of height, and no flash of the wrong thinker.** A reply, a new row, the reasoning and
  a thinking agent's avatar open and close with their height eased (Bloom's `Collapsible`, now
  with `appear`) instead of popping. Alia is shown thinking only once she has for a moment, so a
  turn she hands to an agent at once shows the agent thinking, not Alia for an instant first.
- **Bubbles are equal on every side as the eye reads them.** An agent's bubble sets its top and
  bottom padding from the reply's text metrics (`AgentReplyBubble`'s `text`, 16 on 28 here), so
  the gap from the edge to the text is the same above, below and at the sides. Nothing is cut:
  an open `Collapsible` no longer clips.
- **The greeting's avatar flies up into the header's profile** as the conversation begins
  (Bloom's `avatar-flight`: `useAvatarFlights`, `AvatarAnchor`, `AvatarFlightLayer`), across the
  main and conversation sheets. `AgentProfile`'s new `avatarHidden` keeps the header's avatar
  waiting for it. Needs a Bloom with `avatar-flight` (after 10.3).
- **`AliaChatSheet` opens the conversation in a second sheet stacked over the main one.** The
  main sheet stays on the greeting, the suggestions and the composer; the first turn (typed or a
  suggestion) opens a fresh conversation sheet on top, whose back button (and the menu's Clear)
  closes just that sheet, back to the main screen. A phone gets sheets flush with the screen
  edges, with the composer clearing the home indicator; from tablet width (768 px) they float.
  `AliaChatContent` gains `onStart` (hand an empty chat's first turn to the host) and
  `initialTurn` (a turn sent once on mount).
- **The empty chat looks and behaves like the Alia app's, from the same code.** The avatar sits
  beside the greeting (`AliaWelcomeMessage`, now just the greeting: always side by side, no
  `hideMark`, no suggestions) and the header shows Alia's profile only once there is a
  conversation. The suggestions are one-line rows **over the composer** (`ComposerSuggestions`),
  and from two typed characters they become matches with the typed part highlighted, arrows /
  Enter / Escape through the composer's `onKeyPress`. The app now draws its greeting and its
  suggestions with these same components and only supplies its API's data.
- **Several agents in one turn.** A delegated agent's answer (`alia.agent`) is now its own
  message with its name and avatar, placed before Alia's reply as the app places it, so a turn
  with Lumi, Atlas and Sol shows three speakers. Before, every answer was merged into one message
  under the last agent's name. Alia's reply is dropped when she said nothing after handing over.
- **A delegated agent shows its 3D avatar.** The speaker line of an agent's message is Bloom's
  `AgentAvatar`, not an image (an agent's account has none): the character comes from the agent's
  id (`agentCharacter(id)`, exported), so the same agent looks the same everywhere and two agents
  in a turn are told apart. The app draws its agents' messages with the same avatar.
- **Agents are bubbles, and the header holds the team.** As in Bloom's multi-agent chat, a
  delegated agent's reply is a tinted bubble with its avatar and name beneath it. Once agents have
  answered, the header profile stacks Alia with up to two of them and names them together
  ("Alia + Lumi + Atlas"). `headerLeading` / `actions` receive `agents` in their state
  (`AliaChatState`, `AliaChatAgent`), and `AliaChatHeader` takes `agents`.
- **The row under every reply is Bloom's multi-agent one**: helpful, unhelpful and copy as 22px
  tiles with 12px icons (read aloud is a fourth tile where the host reads), replacing the
  `AiChatFeedbackRow`. New label keys `helpful` and `unhelpful`.
- **Built on Bloom's `agent-reply`** (peer `@oxy.so/bloom ^10.1.1`): replies, their identity line and
  action tiles, and the header profile are Bloom's `AgentReply`, `AgentReplyBubble`,
  `AgentReplyIdentity`, `AgentReplyActions` and `AgentProfile`, the pieces `MultiAgentChat` is made
  of, not copies. Pressing the profile makes every avatar in it wave.
- **Questions are asked above the composer, not in the thread.** What Alia asks in her last turn
  (`askUserQuestion`) docks above the composer as Bloom's `Questionnaire`, with a dismiss; typing a
  reply answers just as well. The thread keeps the questions as plain lines (`AskedQuestions`).
  **Breaking:** `QuestionCard` is now the docked questionnaire (`onSubmit` required, new
  `onDismiss`) and no longer draws a read-only variant; the `onAnswerQuestions` prop of the message
  list is gone. `pendingQuestions` joins `@alia.onl/sdk/tools`.
- **The voice bar is Bloom's voice controls.** `VoiceControls` draws Bloom's `@oxy.so/bloom/voice`
  `VoiceControls` (microphone and end) under the status text, instead of `CallControls`, which is
  made for a dark call stage and lost its captions on the chat's light surface.
- **The header is back, the profile, share and a menu.** Bloom's `PageHeader` with a back button at
  its start, and at its end share and a three-dots menu (Bloom's `DropdownMenu`, aligned to its
  button) holding Clear and the host's rows. Over the empty chat there is no bar: nothing to do
  there. In the sheet, back returns to the main screen (a fresh chat) and the sheet stays open.
  **Breaking:** `AliaChatHeader` / `AliaChatSheet` / `AliaChatScreen` lose `onClose`; they take
  `onBack` (screen), `onShare` and `headerMenu`; the labels `close` becomes `back`, `share`,
  `more`.
- **The chat follows Bloom's theme, not the system's scheme.** `AliaMarkdown` and the sheet read
  the app's resolved mode: a person who chose light on a dark OS got white text on a light surface.
- **Every icon is Bloom's.** The voice button is `RiVolumeUpLine` (it was Entypo); the app's clock,
  robot and connector glyphs are `RiTimeLine`, `RiRobot2Line`, `RiPlugLine` and the SVG generator
  is gone; `@expo/vector-icons` is no longer a peer of the SDK.
- **Greeting.** The avatar (88px) above the text, both centred; `max-w-xs`, so it always sets in two lines; more room above than below. The Alia app draws the same.
- Peer `@oxy.so/bloom ^10.2.1` (scrollbar, pill groups, header scrim, voice controls).
- **Breaking:** `WelcomeSuggestion { id, title, description }` becomes `AliaSuggestion { id, text }`
  (`text` is what is shown and what is sent). New optional props on the sheet, screen and content:
  `suggestionMatches` and `onSuggestionQuery(query)`, so a host can search as the person types.
  New exports: `ComposerSuggestions`, `useComposerSuggestions`, `useSuggestionQuery`,
  `composerCompletions`, `Completion`, `AliaSuggestion`.

## 12.0.0

Breaking: Bloom 10 peer; the `header` render prop replaces the breadcrumb path (`title`, `actions`)
and the mark-state context. Hosts on Bloom 9 stay on 11.1.0.

- **The `@oxy.so` peers are open-ended** above their floors (`bloom >=10.0.0`, `core >=3.0.0`,
  `services >=8.0.0`). The `^10.0.0`, `^4.0.0` and `^11.0.0` caps made each new Oxy major a peer
  conflict in every app until this package republished; apps always run the latest Oxy SDK.

- **`AmbientField` takes `layout="sheet"`** for a short card (the chat's sheet): the blobs are
  drawn at the size of a phone screen, spread wider and shifted back to the right, cropped by the
  card's edges. It is asked for, not inferred from the field's height, so a short app screen is
  never reinterpreted. `AmbientField`, `AliaAvatar` and `AliaChatHeader` are memoised and the
  chat body no longer repaints them on every streamed token; read-aloud and starting a call no
  longer change identity per flush. `AliaAvatar` takes `portrait` (a still thumbnail, used for
  the sidebar's permanent mark).
- **One `header` render prop** on `AliaChatContent`, handed `hasMessages`, `clear` and the live
  avatar `markState`; the breadcrumb path (`title`, `actions`) and the mark-state context are gone.
- The profile and the screen's background are NativeWind classes with Bloom tokens
  (`bg-background-full`, `group-hover/profile:…`), not JS-computed colours.
- **Bloom is a peer at `^10.0.0`** (was `^9.0.0`). Bloom 10 makes an avatar one flat
  `AvatarCharacter`; `AliaAvatar` is `{ preset: 'blue_beret', accessory: 'none', color: 'orchid' }`
  and no longer builds a `config`. Hosts mount `AgentAvatarProvider` as before. Hosts on Bloom 9
  stay on the previous release.

## 11.1.0

Alia can ask clarifying questions, as ChatGPT and Claude do.

- **New:** `QuestionCard` (Bloom's `Questionnaire`: single or multiple choice, a free-text
  "Other", one question per step), drawn under a reply that asked. `AliaChatMessageList`
  renders it from the turn's `askUserQuestion` tool call; `AliaChatContent` sends the
  answers as the person's next message (`onAnswerQuestions` on the list, for hosts that
  compose their own).
- **New, pure** (root entry and `@alia.onl/sdk/tools`): `askedQuestions`, `formatAnswers`,
  `isQuestionInvocation`, `ASK_USER_QUESTION_TOOL`. The question is the stored tool call, so
  it survives a reload; it is answered once any later message exists, typed or picked.
- The turn **ends** at the card: the server stops after the call and writes no answer under it.

## 11.0.0

The chat UI is Bloom's, not a copy of it. Breaking:

- **Bloom is a peer dependency** (`@oxy.so/bloom ^9.0.0`; with `@oxy.so/services`
  11.2.0-oxy-one.5 and `@oxy.so/core` 4.5.0-oxy-one.1 it is the newest set that
  satisfies every peer range). The host must mount `BloomProvider`.
- **Alia's avatar is Bloom's 3D character.** The host mounts `AgentAvatarProvider`
  with the URL of the hosted `character-runtime` (see the README). New:
  `AliaAvatar`. `IdentityMark` stays only for an agent's likeness.
- **Removed exports:** `Button`, `buttonVariants`, `buttonTextVariants`, `Text`,
  `TextClassContext` (use `@oxy.so/bloom/button` and `typography`), and
  `ThinkingIndicator` (`AgentThinking`) and `Reasoning`, `ReasoningTrigger`,
  `ReasoningContent` (the reasoning block is `AgentThinking` with children). `zeego`, `class-variance-authority` and
  both `@radix-ui` packages are no longer dependencies.
- **Composer:** Bloom's `ComposerPill` with a Photos entry in its add menu; the picked photos are its own `attachments`, not a strip mounted above it. Photos are
  now actually sent, as `image_url` parts: `useAliaChat().send(text, { images })`
  (the old composer collected attachments and never sent them). The autocomplete
  props (`useSuggestions`, `onSuggestionUsed`) are gone; nobody passed them.
- **Sheet:** `AliaChatSheet` is Bloom's `BottomSheet`, detached, radius 40. The
  header is Bloom's `PageHeader` (avatar over a name capsule; press it for a wave).
  `AliaChatScreen` uses the same header; `headerLeft` and `headerRight` still work.
- **Chat parts:** the thread uses `AiChatUserMessage` and `AiChatFeedbackRow`, replies
  render code through Bloom's `CodeBlock`, research through `WebSearch`, and
  reasoning through `AgentThinking`. The welcome is the app's: the greeting at
  display size and the suggestions as compact rows.
- **Voice controls:** `VoiceControls` is Bloom's `CallControls`; its `primaryColor` prop
  is gone (Bloom paints from the theme). The plan card is `Card`, `Item` and `Button`;
  editing a message uses Bloom's `Textarea`; the agent line shows a Bloom `Avatar`.
  Colours come from Bloom's theme and tokens, not hard-coded values or the host's
  shadcn classes. `lucide-react-native` and `expo-blur` are no longer used here.
- **The turn's work is drawn as the app draws it.** Tool calls are Bloom's `TaskList` and
  `WebSearch`, driven by `revealed` from the calls that have really arrived, through one
  shared mapping: `webSearchLog`, `taskListLog` and `isWebInvocation` (root entry), and the
  pure `@alia.onl/sdk/tools` entry (`toolCallStatus`, `extractCitationSources`,
  `getToolDoneLabel`, `getToolPillLabel`), which the app now imports instead of keeping
  copies. `ResearchProgressCard` and the `onToolResultPress` prop are gone: research is a
  step of the `WebSearch` trail, and a tool row is not a button. The words of the log are
  English unless the host passes `labels.workLog` (a translator keyed like the app's).
- **One animated background.** The ambient gradient (three blurred, drifting colour fields
  that answer the live audio level) is the app's `AmbientField`, now exported by the SDK
  with `PARALLAX_DURATION` and `PARALLAX_EASE`; the chat draws it as its container's
  background and the app imports it from here. `VoiceOverlay`, `AudioWaveVisualizer` and the
  `primaryColor` props that fed them are gone.
- **Errors:** a failed voice call or dictation goes to `onError` when the host gives one and
  to Bloom's `toast` otherwise (the host needs a `ToastOutlet`; `OxyProvider` mounts one). A
  voice session reports why it ended: `onEnd(error?)`.
- **Thread:** the messages are a Bloom `AiChatThread` inside `AiChatContainer` with
  floating chrome, so the conversation scrolls behind the header and the composer with
  Bloom's edge fades. The `scrollOffsetY` plumbing is gone.
- **New:** `labels` on `AliaChatSheet` and `AliaChatScreen` to translate the chat's
  own copy; `AliaChatLabels` and `DEFAULT_LABELS` are exported.

## 10.1.1

`ChatTextInput` no longer passes `placeholderClassName`. No styling runtime ever
read it (react-native-css maps only `className` on `TextInput`, and the
placeholder colour comes from the `placeholder:text-muted-foreground` class), and
react-native-css 3.1.0-rc.0, the compiler Bloom 7.28+ requires, dropped the type
declaration that let it compile, so apps that type-check this package's source
failed on it. Nothing renders differently.

## 10.1.0

A failed turn is a typed error. Alia now answers an inference failure before any
output with its error envelope (an in-stream error frame, or an HTTP 503/500)
instead of an "all models are busy" answer. `AliaChatStreamError` (now exported,
with `AliaChatFailure`) carries `status`, `code`, `retryable`, `retryAfter` and
`reference` from either. The stream reader also accepts `alia.context` and
`alia.agent_turn`, which it used to reject as unknown events, ending a streaming
turn before its answer or its error could be read.

## 10.0.4

Admit `@oxy.so/services` 11 and `@oxy.so/core` 4 alongside the earlier majors.
Services 11 / core 4 move Android identity to Commons over signature-protected
IPC (OxyHQ/oxy#1388); the SDK imports only `useOxy` from
`@oxy.so/services/ui/client`, unchanged, and nothing from core. No code changed.

## 10.0.3

Admit `@oxy.so/services` 10 alongside 8 and 9. The SDK uses the unchanged
`useOxy` client API; this peer-only patch supports apps upgrading to Bloom 6.

## 10.0.2

### Oxy through `@oxy.so/services/ui/client`

`useAliaChat`, `useTTS` and `useVoiceRoom` import `useOxy` from
`@oxy.so/services/ui/client` instead of the root barrel. The root re-exports
every sign-in panel and the Commons QR encoder, and Metro does not tree-shake,
so a consumer of either entry shipped all of them; in Mention they reached the
initial web bundle. `ui/client` exports the same `useOxy` in services 8 and 9,
so the peer range is unchanged. `check:entries` now fails if either entry
imports the root again.

## 10.0.1

### `@oxy.so/services` 9 is admitted

The `@oxy.so/services` peer is now `^8.0.0 || ^9.0.0`. Services 9.0.0 changes
only its Bloom peer (to Bloom 5); the one thing this package takes from it,
`useOxy`, is the same in both, so an app can move to Bloom 5 without this
package refusing the services it needs. No code changed.

## 10.0.0

### Peers: `@oxy.so/core` `^3.0.0`, `@oxy.so/services` `^8.0.0`

**Breaking.** Core 3 is the namespaced Oxy client (`oxyServices.session`,
`oxyServices.users`, …): the SDK now reads the session token as
`oxyServices.session.accessToken` instead of `getAccessToken()` /
`httpService`, so it runs only on a host with core 3 and services 8 — one app
holds one Oxy SDK. Nothing in the SDK's own API changes.

### `AliaMarkdown` builds its parser once

`react-native-markdown-display` evaluates its `markdownit`,
`allowedImageHandlers` and `topLevelMaxExceededItem` defaults on every render,
so each render of each block built a Markdown parser and rebuilt its renderer
and styles. `AliaMarkdown` now passes one shared parser and those defaults'
own values, created once. Output is unchanged; a 1,000-message thread holds
7 MiB less heap in the app.

### Voice errors have codes

Additive. `useSpeechToText` returns `errorCode` beside `error`, and
`useVoiceRoom` returns `errorCode` and `turnErrorCode` beside `error` and
`turnError`: a `VoiceErrorCode` (exported from both entries with
`VOICE_ERROR_MESSAGES`, the English copy) so an app can say what went wrong in
its own language. The English strings are unchanged.

`VoiceControls` takes `labels` (defaults in `VOICE_CONTROLS_LABELS`) for every
word it shows, and its mute and end buttons are named buttons for screen
readers, mute as a toggle.

`useSpeechToText` unmounted mid-dictation now also clears `useSTTStore`. It used
to abort the recognizer but leave the store reading `isRecording: true`, which
`useAmbientWave` then drew as dictation for as long as the page lived.

## 9.0.0

### The full-screen chat clears the gesture bar and the keyboard

`AliaChatScreen` padded only the top safe-area inset, so on edge-to-edge
Android its composer sat under the gesture bar (OxyHQ/Mention#1140). It now pads
the bottom inset too, and wraps the chat in a keyboard-avoiding view that
measures its own position in the window (keyboard-controller's
`automaticOffset`): the composer rises onto the keyboard, and because that view
already ends above the inset, the inset is not added on top of the keyboard. The
avoiding view `PromptInput` carries measured its parent-relative layout and so
never lifted inside the screen. The web `KeyboardAvoidingView` accepts and
ignores `automaticOffset`. Also released for 7.x as 7.2.9.

### Real models, and no model identifier in the package

Alia has no models of its own: `GET /catalogue` now lists the real models Oxy
serves (`publisher/model`), with the server's `defaultModelId` and
`featuredIds`. The SDK follows it, and the product modes and routing profiles
(`mode:*`, `route:*`) are gone from it.

**Breaking:**

- `PREFERRED_CHAT_MODEL_ID` and `PREFERRED_VOICE_MODEL_ID` are removed. With no
  `model`, `useAliaChat`, the voice turn sender, `useTTS` and `useVoiceRoom` send
  no `model` and the server's default (chat or speech) answers.
- `parseCatalogue` and `fetchCatalogue` return a `Catalogue`
  (`{ entries, defaultModelId, featuredIds }`), and `CatalogueEntry` is the new
  model shape (`name`, `publisher`, `contextWindow`, `reasoningEfforts`,
  `pricing`, …). `CatalogueEntryKind` is removed.
- `resolveSelection(requestedId, catalogue)` and `resolveModelId(apiUrl,
  requestedId?)` take no preferred id; an identifier the catalogue no longer
  lists resolves to `undefined` (omit `model`) instead of a substitute.
- The `alia.model_switch` stream event is no longer accepted; the server no
  longer sends it.

**Added:** `AliaMarkdown` takes `renderCodeBlock` to draw fenced code with the
host's own code card (the Alia app passes Bloom's `CodeBlock`).

### The consumer-backend path is documented

Documentation only; no code, wire or default changed, and no version is cut for
it.

The package now has a README. It says which endpoint `useAliaChat` calls and
why it is `/v1/chat/completions` rather than `/alia/chat`: this package ships
raw source and compiles into apps on origins Alia does not enumerate, and
`/alia/chat` answers CORS preflights only for Alia's own origins. It then
documents the path that works from any origin today — `useAliaChat({ apiUrl })`
pointed at the consumer's own backend, which calls `POST /alia/chat`
server-to-server, forwards the user's Oxy token, and streams the SSE body back
unchanged — with a minimal relay. The `apiUrl` option's JSDoc says the same in
short. Issue #244 records the two other shapes and why neither is available
yet.

## 8.0.0

### Voice runs on the device

Dictation and voice calls work again. Both used Alia endpoints that called
speech providers directly — `POST /v1/voice/transcribe` and a LiveKit room from
`POST /v1/voice/token` — and both have been refusing since Alia's inference
moved behind Oxy, which serves chat and speech synthesis but no transcription or
realtime session. Those endpoints are removed from the API.

- **`useSpeechToText`** recognizes on the device (Web Speech API on web,
  `expo-speech-recognition` on iOS/Android). Its shape is unchanged —
  `startRecording`, `stopAndTranscribe`, `cancel`, the three states,
  `useSTTStore` metering — and it gains `lang` and `isSupported`.
- **`useVoiceRoom`** is a turn loop: on-device listening with end-of-utterance
  detection, each utterance sent through the chat path (`sendTurn`, by default
  `createAliaVoiceTurnSender`, which posts `/v1/chat/completions` with
  `responseMode: 'voice'`), the answer spoken sentence by sentence through
  `/v1/audio/speech`, and barge-in. `connect`, `disconnect`, `roomState`,
  `agentState`, `messages`, `isMuted`, `toggleMute` and `error` keep their
  meaning; it adds `turnError` and the options `sendTurn`, `chatModel`, `lang`,
  `endOfUtteranceMs` and `bargeIn`.
- The call asks `/v1/audio/speech` for the product voices `male` / `female`;
  it no longer sends upstream voice names.

**Breaking:**

- `livekit-client` is no longer a peer dependency; `expo-speech-recognition`
  is a new one (the root entry's dictation reaches it on native), and a native
  app needs a new build with its config plugin.
- `useVoiceRoom().room` is a `VoiceLevelSource` (live capture and playback
  levels), not a LiveKit `Room`; `useAudioLevelMonitor` takes that.
- `livekit-client` is gone from the package entirely; nothing in either entry
  reaches it (`check:entries` asserts that).
- The cohost is removed. `useVoiceRoom` no longer returns `cohostActive`,
  `roundComplete`, `enableCohost`, `disableCohost` or `continueCohost`, and
  `currentSpeaker` is `'primary' | 'user' | null`. `VoiceControls` no longer
  takes `cohostActive`, `currentSpeaker`, `roundComplete`, `onEnableCohost`,
  `onDisableCohost` or `onContinueCohost`, and draws no cohost button or
  "Continue conversation" prompt. `ChatMessage.speaker` and
  `VoiceMessage.speaker` are `'primary'` only, and the message list draws no
  "Cohost" label.
- `useSpeechToText` no longer takes `apiUrl` or `accessToken`; dictation never
  talks to the Alia API. Pass `lang` or nothing.
- The pre-Bloom composer is no longer public. `PromptInput`,
  `PromptInputTextarea`, `PromptInputActions`, `PromptInputSubmitButton`,
  `PromptInputMicButton`, `PromptInputAddMenu`, `PromptInputAttachments`,
  `PromptInputAutocomplete`, `PromptInputContext`, `usePromptInput`,
  `useIsFullscreen`, `ChatTextInput` and the types `PromptInputProps`,
  `PromptInputContextType`, `Attachment` and `Completion` are removed from the
  root entry. `AliaChatScreen` / `AliaChatSheet` still draw their composer;
  build your own from the primitives if you composed one from these parts.
- Dependencies trimmed: `@tanstack/react-query`,
  `@tanstack/react-query-persist-client` and
  `@tanstack/query-async-storage-persister` are no longer dependencies (no
  module imported them), and `socket.io-client` and `expo-font` are no longer
  peer dependencies (likewise unused). Keep them in your app if your app uses
  them itself.

**Server side, alongside this release:** the `alia_sk_*` developer keys are
retired and refused by the Alia API. The SDK never used them — it sends the
signed-in user's Oxy session — but a backend that relays the SDK's requests
with such a key must forward the user's Oxy token instead (see the README).

## 7.2.8

### One Oxy runtime and a native-only notifications boundary

The Alia app now consumes the canonical `@oxy.so/*` packages throughout, so
the provider and SDK hooks resolve the same Services context. Its notification
setup also loads `expo-notifications` only after confirming a native platform;
web no longer evaluates Expo's unsupported device push-token listener.

## 7.2.7

### Compatible Oxy 1.0 peers

The SDK now accepts the current `@oxy.so/core` and `@oxy.so/services` 1.x patch
line from 1.0.1 onward. Applications therefore share one canonical Oxy runtime
instead of installing duplicate 1.0.0 peer copies.

## 7.1.1

### A stream either answers or fails

Text chat now uses the linked Oxy client, so the session manager performs its
preflight refresh and its one supported 401 retry. The SDK no longer copies a
bearer token into a raw `fetch` call.

The response must be SSE and must satisfy the Alia/OpenAI stream contract: valid
UTF-8 and JSON, typed product events, a finish chunk, a visible assistant answer,
and terminal `[DONE]`. A malformed, truncated, empty or error stream is a failed
turn and receives the existing visible retry message instead of becoming an
empty successful assistant bubble.

Active text requests are cancelled when their component unmounts, when a sheet
starts closing, when the user stops the turn, or when another send supersedes
it. Parser failures cancel the response reader as well. The parser bounds total
bytes, buffered frame size and line count so a broken stream cannot grow memory
without limit.

The 7.1.0 sampled-audio behavior and the root/voice entry split are unchanged.

## 7.1.0

### The read-aloud field answers the audio

`useTTS` drove the ambient field from a four-keyframe loop keyed on "is it
playing?" — the same animation for every clip, and for silence. It now reads the
player's own samples through `setAudioSamplingEnabled`, and both sources of the
field, dictation and playback, share one curve: `levelFromDbfs` in
`src/lib/audio-level.ts`, the logarithmic -60 dBFS floor dictation already used.
A linear reading of the same audio puts a normal speaking voice near the bottom
of the range, which is why the two looked nothing alike.

Nothing in the public surface changed shape: the hook keeps its signature and
its return type. What changed is what the field does while a message plays.

## 7.0.0

### `AliaMark` is now `IdentityMark`

**Breaking, and a rename with no alias behind it.** `AliaMark`,
`AliaMarkProps` and `AliaMarkState` are gone; the exports are `IdentityMark`,
`IdentityMarkProps` and `IdentityMarkState`. The artwork, the animation states,
the props and the defaults are unchanged, so upgrading is the rename and
nothing else.

The old name said the mark belonged to Alia. It does not: the same component
draws every AGENT in Alia too, differing only in the colour it is handed, and
an agent's Oxy account carries no avatar image at all — so this is the whole of
an agent's likeness. A second component had been copied out of this one for
that job, with the artwork duplicated and a tinted disc behind it. Two
components drawing one thing is how they drift, and the disc was never wanted.
Both are now this one, and where a face would otherwise go it is the SIZE that
adapts, never a background.

### The mark is only a button when you give it `onPress`

Without `onPress` it renders as a plain view rather than a `Pressable`. It had
always mounted one, to carry a spin-and-haptics flourish on tap, and a
`Pressable` captures the touch whether or not the caller wanted a control —
which is what stops a row it sits inside from opening when you tap the face on
it. Passing `onPress` keeps the flourish exactly as before.

## 6.0.0

### Licence: this package now has one, and it is Apache-2.0

**Every version up to and including `5.1.0` was published with no `license`
field and no LICENSE file.** Under copyright law that is not permissive by
default, it is all rights reserved: nobody who installed this package had
permission to use, copy or modify it. At roughly ten thousand installs a week,
that was the most consequential thing wrong with this package, and it had
nothing to do with the code.

`6.0.0` is Apache-2.0. It ships a verbatim `LICENSE` and a `NOTICE`, and the
manifest declares `"license": "Apache-2.0"`, so automated policy checks in
consuming companies stop seeing an unlicensed dependency.

This is a pure widening: it grants rights where there were none. Nothing any
existing user is doing becomes non-compliant, and no code, API surface or
behaviour changed in this release.

Apache-2.0 rather than something else because this is a client SDK, the layer
Oxy licenses permissively on purpose: it is a dependency you either can or
cannot add, and one an engineer must be able to add without opening a legal
ticket.

The version is bumped to a major rather than the field being slipped into a
patch. A licence is part of what a package is, and the previous licence changes
in this ecosystem went out inside patch releases, which is how consumers ended
up on terms they never chose. Not repeating that is worth a major.

## 5.1.0

### Changed

- **The `@oxy.so/services` peer range now admits 24.x, 25.x and 26.x**
  (`^23.0.1 || ^24.0.0 || ^25.0.0 || ^26.0.0`). An app on `@oxy.so/services@26`
  previously got `warn: incorrect peer dependency` on every install, which reads
  as a broken integration and is the reason this range is stated rather than
  widened to `>=23.0.1`: each major in the union was audited, and a future one
  will be too before it is added.

  Nothing in this package changed, because nothing needed to. The whole surface
  it consumes from `@oxy.so/services` is one import in four hooks — `useOxy`,
  then `oxyServices.httpService.getAccessToken()` — and every link in that chain
  is byte-identical across services 23.0.1 through 26.0.0 and the `@oxy.so/core`
  13 through 17 those versions pull in. Services 24.0.0 and 25.0.0 were majors
  solely because they raised their own `@oxy.so/core` range; 26.0.0 is the
  RFC 6749 token endpoint, whose `HttpService` changes are confined to
  `URLSearchParams` request encoding and an `error_description` error field.

  This is a compatibility declaration, not a deduplication fix. `@oxy.so/services`
  is a peer dependency here and always has been, so an unsatisfied range emitted
  a warning but never nested a second copy — verified on a clean install.

## 5.0.0

### Breaking

- **Voice is now an injected capability on `AliaChatScreen` and
  `AliaChatSheet`.** Pass `voiceSession={VoiceSession}` (from
  `@alia.onl/sdk/voice`) to offer voice calls; without it the chat is text-only
  and the microphone button is not rendered.

  ```tsx
  import { AliaChatScreen } from '@alia.onl/sdk';
  import { VoiceSession } from '@alia.onl/sdk/voice';

  <AliaChatScreen voiceSession={VoiceSession} />;
  ```

  `voiceSession` may be a `React.lazy` component — the chat renders it inside
  its own `Suspense` boundary.

  v4.0.0 moved the voice exports out of the root barrel so that text-chat
  consumers would stop compiling `livekit-client`, but `AliaChatContent` still
  imported `useVoiceRoom` and `useAudioLevelMonitor` directly from their
  modules, and `AliaChatScreen`/`AliaChatSheet` reach it. Since this package
  ships raw source, that put the whole LiveKit client (1,204,825 bytes raw,
  ~250 KiB gzip) back into every text-chat consumer's module graph. The split
  could not be made real while the shell owned voice, so it no longer does.

### Added

- `VoiceSession` (`@alia.onl/sdk/voice`) — the LiveKit half of the chat as one
  component. It dials on mount, ends the call on unmount, renders
  `VoiceControls`, and reports room state, agent state, audio amplitude, and the
  transcript back to the chat shell.
- `VoiceSessionComponent`, `VoiceSessionProps`, and `VoiceSessionState` types,
  exported from both entries.

### Fixed

- An unexpected room drop now always ends voice mode. It previously required a
  non-empty pre-call transcript, so a dropped call in a fresh chat left the
  voice UI up with no room behind it.

### Internal

- `bun run --filter @alia.onl/sdk check:entries` walks the real import graph and
  fails if the root entry can reach `livekit-client` (or if the voice entry
  cannot). Wired into CI alongside a new SDK typecheck step.

## 4.1.0

### Changed

- Every `lucide-react-native` import is now a per-icon subpath
  (`lucide-react-native/icons/<name>`) instead of the package barrel, and the
  dependency moved from `^0.562.0` to `^1.24.0` (the first line that exposes
  `./icons/*` in its `exports` map, with per-icon type declarations).

  The barrel statically re-exports ~1750 icon modules and Metro does not
  tree-shake, so a single named import pulled roughly 1.2 MB of unused icon
  source into every consumer bundle. Measured with a real Metro build of the
  same eight icons: 1755 modules / 1 656 869 bytes via the barrel versus
  16 modules / 18 312 bytes via subpaths.

- **Consumers must enable Metro's package-exports resolution.** Set
  `resolver.unstable_enablePackageExports = true` in `metro.config.js`. It is
  the default in Expo SDK 53+ and Metro 0.82+, so most projects already have
  it. Without it the bundle fails at build time with
  `Unable to resolve module lucide-react-native/icons/…` — a loud failure, not
  a silent runtime one.

The public API is unchanged: no icon is re-exported from `.` or `./voice`, and
no exported component, hook, or type was added, removed, or renamed.

## 4.0.1

- Expose `./package.json` in the `exports` map.

## 4.0.0

### Breaking

- The voice surface moved from the root entry to `@alia.onl/sdk/voice` so
  text-chat consumers no longer pull `livekit-client` through the export
  barrel. Update imports of `AudioWaveVisualizer`, `VoiceOverlay`,
  `VoiceControls`, `useVoiceRoom`, `useAudioLevelMonitor`, `useAudioLevels`,
  `useAmbientWave`, `useSoundEffects`, `useVoiceSoundEffects`, and the
  `RoomState` / `AgentState` / `VoiceMessage` / `VoiceToolInvocation` types.

  Note that rendering `AliaChatScreen` or `AliaChatSheet` still reaches
  `livekit-client`: `AliaChatContent` imports `useVoiceRoom` and
  `useAudioLevelMonitor` directly. Only consumers composing the leaf
  primitives themselves avoid it.
- An `exports` map was introduced, so deep imports into package internals no
  longer resolve. Only `.`, `./voice`, and `./package.json` are public.
