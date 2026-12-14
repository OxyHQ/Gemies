# Changelog

All notable changes to Alia are documented here.

## [2026-12-14]

### Changed

- `gemies.ai` is titled `Gemies: AI teammates you create and put to work | Oxy`.
- The home's HTML answers what Gemies is, who it is for, how to sign in, where it runs and where
  its code is, and ends in a footer naming Oxy with the privacy, terms and source links. The same
  footer is under the signed-out intro.
- The structured data describes Gemies' own organization, site and app, with Oxy as its parent.
- `robots.txt` lets Google-Extended fetch everything. The other training crawlers stay out.

### Fixed

- The signed-out home keeps what its HTML said once the app has loaded: the headline is the page's
  one H1, and the sections and footer stay below it. The HTML is on screen until the app has painted
  the same words.

## [2026-12-04]

### Added

- "Route traffic through this computer" (ADR 0053): a person's own gemies' browser can leave through
  one of their computers, for sites that refuse datacenter addresses. Off for everybody; switched on
  per computer in Settings with a consent step, and allowed on the computer (`@gemies/cli` 1.10.0:
  `gemies connect <code> --cli network`, `gemies egress on|off`). It fails closed and never moves a
  session to another address. Migration 0200.

### Changed

- `gemies.ai/` and `/agents` carry their headline and what they are about in the HTML before the
  app loads. `/download` leaves `sitemap.xml` and `llms.txt` until it has more to say.
- `sitemap.xml` says when each page last changed, and `robots.txt` keeps training crawlers out.

### Fixed

- `gemies.ai` answers a path that is no page, and a file it does not have, with a real 404. The
  routes come from Expo Router's own manifest over `app/`; a one-segment path is a page only as an
  `@handle`.
- Each page's HTML carries its canonical URL, one description and the site's structured data, and
  the home has its headline in the HTML before the app loads. Private pages are `noindex`.
- `sitemap.xml` lists Gemies' own public pages instead of Alia's, `robots.txt` no longer names
  sitemaps that do not exist, and `llms.txt` exists.

## [2026-12-03]

### Changed

- A gemie's memory of a person is typed records instead of files: type, importance, how long it
  holds, who it came from, and a special category when it reveals one. A change supersedes what it
  changes, recall ranks by relevance, importance and recency, and the person can view, correct and
  forget each one. Existing files become long-term memories (migrations 0196 and 0197); the files
  are kept as an archive until a later release. `GET /agents/:id/memory` now lists records, and
  writing a file (`PUT`) is gone (`docs/memory-system.md`).

### Added

- A gemie follows up on what the person told it when the date it set arrives, as a budgeted
  check-in; never about anything sensitive or inferred.

### Fixed

- Every way a chat turn ends now settles once (ADR 0051): a hold whose process died is reconciled,
  a group or external-agent turn gets its terminal control state, an external agent is no longer cut
  at 80 s, a Stop on it ends as stopped, a failed deep research is a failed turn refunded once, and
  abandoned agent chat sessions are failed.
- The usage-window refusal keeps its `details` on the stream, so the app shows the usage-limit
  dialog for it.

### Added

- Usage limits with a reset time are stored and told to the client (`resetsAt`), including a model
  provider's. Automatic resume after the reset is built behind a code default, off. Migration for
  `usage_limit_waits`; `@gemies/sdk` 10.13.0.

### Added

- Credit packs sold by Oxy through Peable, in euros with VAT included, on the web only, on sale
  since the billing catalogue's `purchasesEnabled` and `euConsumerChargesEnabled` were switched
  on. `/billing/credit-packs`, migration 0193 (`docs/credit-purchases.md`).
- The legacy US dollar Stripe credit checkout (`/billing/checkout/custom-credits`,
  `/billing/credit-price`, own-Stripe pack checkout) is removed.
- `@gemies/sdk` 10.8.0: the plan card collapses, copies its plan and downloads it as Markdown, and
  the question card can be answered, navigated and dismissed from the keyboard on web.
- Moving around a long conversation: find in the conversation (⌘F / Ctrl+F or the chat menu), a
  list of turns to jump to, and a line over the composer while a follow-up is queued or on its way
  to a waiting agent. Shared conversations' replies can be copied. `@gemies/sdk` 10.9.0.
- Comments on diff lines: in the diff viewer of the files an agent changed, comment on a line or a
  run of lines; the comment becomes a chip over the composer and goes with the next message
  (`@gemies/sdk` 10.10.0). On the web the highlighted viewer draws them in place; elsewhere the plain
  lines do.
- `@gemies/cli` 1.8.0: a finished edit sends the files it changed (`diff`, `changes`), so the
  "N files changed" chip shows for real agents (ADR 0043 §5). Claude Code sends its recorded patch
  and the file's text; Codex only paths and kinds, which is all `codex exec --json` records.
  Computers already paired update with `npx @gemies/cli@latest connect`.
- Every API request has a trace id (a chat turn's is its run id): `X-Request-Id` on the response,
  `traceId` on every error body and stream error frame, `traceId` on every log line, and one
  `trace.span` line per request and per chat turn. See `docs/observability.md`.
- Metrics for event-loop lag, heap and resident memory, heap spikes (with the spans suspected of
  them) and `ObservabilityExportFailures`.
- `@gemies/sdk` 10.11.0: error rows end in `Ref <id>`, a refused request's included.
- `@gemies/cli` tests replay what Claude Code, Codex and OpenCode print through their adapters.
- Per-turn checkpoints for coding agents (ADR 0052). The daemon snapshots the agent's folder around
  every write turn on hidden git refs, never on the person's branch, and the conversation shows what
  the turn changed with a file tree, and the whole conversation's changes beside it. Reverting to
  before a turn restores only the files those turns changed, and refuses when anything else changed
  them, the folder was shared, the branch moved or the CLI's conversation cannot be rolled back. The
  revert ships off (`CHECKPOINT_REVERT_ENABLED`). Migration 0195.
- `@gemies/cli` 1.9.0: checkpoints and revert.
- `@gemies/sdk` 10.14.0: a turn's checkpoint in the diff viewer, a changed-files tree, and the
  `listTurnCheckpoints` / `revertTurnCheckpoint` host callbacks.
- ChatGPT on your computer (ADR 0047), behind `GEMIES_CHATGPT_RELAY_ENABLED` (off by default): a new
  `chatgpt` kind of external connection. `gemies connect <code> --cli chatgpt` signs in with ChatGPT
  on the person's computer and answers their own one-to-one chat turns with their own plan, with
  explicit, revocable consent; Settings gets the "ChatGPT (your computer)" card; `computer/chatgpt`
  is offered in the model picker only while it can answer. Migration 0191.
- `@gemies/cli` 1.7.0: `gemies consent`, `gemies logs`, a status file the service writes (`connect`
  and `status` read it, not the log), the exact `enable-linger` command and a linger check in
  `status`, old Codea 3.x pairings listed with their fix. `THIRD_PARTY_NOTICES.md` ships with it.
- `@gemies/sdk` 10.6.0: `computer/<model>` is a device model.

### Changed

- Chat streams are protected from slow readers (ADR 0050): token deltas are coalesced in a 50 ms
  window, and a connection that stops reading is bounded (1024 frames, 4 MiB, 30 s stalled) and then
  closed, to be resumed from its cursor. On by default; no environment variables.
- `@gemies/cli`: new Codex, Claude and OpenCode pairings are read-only unless `--write` is passed.
  Agents already paired keep their access.

## [2026-03-07]

### Added

- Unified autonomy runtime for all chat surfaces (`/alia/chat` and `/v1/chat/completions`).
- Context graph persistence with new models:
  - `ContextNode`
  - `ContextEdge`
  - `ContextSource`
  - `RetrievalStrategy`
  - `LearningRule`
  - `RollbackRecord`
- Intent-oriented recall and planning (`meeting_prep`, `inbox_digest`, `project_status`, `task_followup`, `monitoring`, `research`, `general`).
- Governance engine with risk levels `R0` to `R3`.
- Real approval lifecycle (`threat -> approval request -> decision -> execution`).
- Standardized named SSE events with `eventVersion`.
- Oxy event idempotency log (`OxyServiceEventLog`) and autonomous session bootstrap.

### Changed

- Trigger engine is now the single scheduled execution path.
- App trigger UI now uses `/triggers` endpoints directly.
- Chat runtime now emits plan preview, approval, and agent-session events consistently.

### Removed

- Legacy `automations` routes, model, and scheduler.
- Public direct model-resolution and usage-report routes:
  - `/v1/resolve-model`
  - `/v1/report-usage`

## [2026-02-11]

### Initial

- Initial public release of Alia app + API + multi-surface clients.
