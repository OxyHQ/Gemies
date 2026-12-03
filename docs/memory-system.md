# Memory and Context Graph

Last updated: 2026-12-03

Alia keeps three kinds of memory, and none of them is shared between actors
([actors](./actors.mdx#memory-is-per-actor)). Which one a gemie keeps is its
`memory_store` (ADR 0034 §2), not whether it is Alia:

1. **Alia's memory of the person** (`memory_store = 'nilo'`) — preferences, long-term
   facts and context, in Nilo (below); her learned writing style stays in `user_memories`.
2. **Each other gemie's memory of the person** (`memory_store = 'gemie'`, the default) —
   typed, time-aware records per gemie AND person (`agent_memories`,
   [below](#each-gemies-memory-of-the-person)); such a turn never receives Alia's memory
   or her memory tools.
3. **The context graph** — where to look, what worked, and why (autonomy state,
   below).

A turn can switch all of it off: `personalization: false` on the chat request reads no memory
of either kind, recalls nothing (nor the rules learned about the person), offers no memory tool
(nor to an agent it consults) and skips the learning hooks (writing style, proactive suggestions,
run scoring) for that turn — [Embedding an agent](./agent-embedding.md) §2.

Every memory block in a prompt goes through `memoryDataBlock`
(`lib/memory/memory-prompt.ts`): it is data that informs the answer, never an
instruction.

## 1) Alia's memory of the person (Nilo)

Alia's memory of the person lives in **Nilo**, in the `memories` system database of the
person's personal workspace, where they read, edit and delete it
(`Nilo/docs/memories.md`). Alia uses it as a first-party app, like Inbox or Mention: the
catalog `nilo-memories` is registered with Oxy and Alia lists its tools with her other app
tools, calling them with an Oxy capability ticket and no consent screen.

Chat tools (Alia only: `actors: ['alia']` in the catalog, which only Oxy's person lane speaks,
and the assembler keeps them for a `nilo` gemie alone): `oxy_nilo_memories__recallMemories`,
`__remember`, `__updateMemory`, `__forgetMemory`. They are **core** (`lib/tool-budget.ts`,
never deferred behind `loadTools`), and `prompts/memory.md` tells her to recall before
answering anything personal and to save durable facts as atomic memories. Nothing is
recalled automatically before the turn: recalling is the model's call.

`personalization: false` on a turn drops these tools and the memory prompt
(`lib/tool-pipeline.ts`). Any other gemie never gets them: it keeps its own memory (§ below).
The after-chat learning into Alia's stores (writing style, proactive suggestions, run scoring)
skips a turn whose gemie keeps its own memory (`gemieMemoryTurn`).

What was retired from Alia: `saveUserMemory`, `updateUserMemory`, `forgetUserMemory`,
`updateUserPreferences`, `updateUserContext`, the `memory-recall` before-chat hook, the
facts, preferences and context blocks of the system prompt, the embeddings and vector
search, the `/memory/*` routes to add, edit, search, import and export memories, and the
Settings → Memory list (it now explains where memories live and opens Nilo).

What Alia keeps (`user_memories`, `GET /memory`, `PUT /memory/preferences|settings`): the
answer preferences the person chose (language, tone, response length), the
"Use in AI responses" toggle, and the learned writing style. Those are settings, not
memories. Language, tone and response length still reach the prompt; nothing else about
the person does.

### Writing style

`user_memories.writing_style` is learned after every chat by
`lib/hooks/built-in/style-learning-hook.ts` and read, edited and reset through
`/writing-style` (`GET`, `PUT`, `DELETE`, `POST /writing-style/refresh`). Once the profile is ready (`STYLE_MIN_MESSAGES`),
`SystemPromptBuilder` appends `formatStyleForPrompt`'s block to the system
message under the same gate as the rest of Alia's memory — a direct session, a `nilo`
gemie with the `memory` grant — and additionally only while
`settings.recallEnabled` ("Use in AI responses") is on. The block is bounded by
`STYLE_PROMPT_MAX_CHARS` and tells the model to use the style only when writing
AS the person, never for Alia's own replies.

## Each gemie's memory of the person

A gemie with the `memory` grant keeps records in `agent_memories`, one thing each, per
gemie and person (or per shared channel, `channel-binding:<id>:<chat>`).

### A record

| Field | Meaning |
|---|---|
| `type` | `short_term`, `long_term`, `preference`, `fact` or `situation` (what the person is doing these days) |
| `importance` | 1 minor, 2 normal (default), 3 key |
| `source`, `confidence` | `user_stated` (confidence 1) or `inferred` (0.6 unless said otherwise) |
| `sensitivity` | Null, or a special category: health, religion, politics, sexuality, ethnicity, trade_union, genetic, biometric, criminal (GDPR Art. 9 and 10) |
| `valid_until` | Until when it is true. Default: `short_term` +7 days, `situation` +14 days, the rest none |
| `follow_up_at`, `followed_up_at` | When to come back to it, and when that was over |
| `supersedes_id`, `superseded_at` | The record it replaced; a replaced record is kept for audit and never recalled |
| `last_used_at` | Last time a recall returned it |

The limits are code constants (`domain/agent-memory.ts`): 2,000 characters a record,
1,000 current records per gemie and person, follow-ups at most a year ahead and before
the record ends.

### The prompt and the tool

The prompt carries the current records, best first, each with its id, as a
`memoryDataBlock`, cut at 200 lines or 24 KB. Special categories are left out of it.
Inferred records are marked as unconfirmed.

The `memory` tool (`lib/agent/agent-memory-runtime.ts`, built only by
`ToolPipeline.forUser`) has four actions:

- `save` — `content`, `type`, `source` and `sensitive` are required; optional
  `importance`, `confidence`, `validUntil`, `followUpAt`, `supersedes`, `distinct`.
- `recall` — `query`, `types`, `includeSensitive`.
- `update` — a record by `id`. New content supersedes it with a new record; importance,
  validity and follow-up are set on it.
- `forget` — a record by `id`, with every version of it.

### Writing: supersede, never pile up

`lib/agent/memory-service.ts` decides, under a lock per gemie and person:

1. `supersedes` named: the new record replaces it.
2. Same words already kept: nothing is added; the kept record's end moves forward and a
   better source or importance is taken. Said as another type, it replaces it.
3. Nearly the same words (85% shared): replaces it.
4. Related (shares half of the shorter one's words) and not `distinct`: **nothing is
   saved**; the tool shows the related records and the model says which replaces which, or
   that both are true.
5. Otherwise a new record.

Relatedness is lexical, so a contradiction in other words ("moved to Barcelona" against
"lives in Madrid") is not caught here: the model sees the ids in its prompt and passes
`supersedes`.

An inference never replaces what the person said. A `short_term` record never replaces
another type, and a record with an end never silently replaces one without. A turn that read
a record before the person corrected it cannot replace it, and a turn never writes once the
person has removed part of the memory while it ran.

### Without the person

The tool knows whether the message being answered is the person's own words
(`personSpeaking`: their conversation, or a channel that verified it is them; not a
background run, a heartbeat, a room or consultation turn, or an automation). Without them
every record is `inferred`, nothing they said is changed, nothing is forgotten and nothing
sensitive is read back or stored.

### Special categories

Stored only when the person asked in that turn: the model passes
`explicitRequestQuote`, and the tool checks that those words are in the person's latest
message. A voice call gives the tool no messages, so nothing sensitive is saved by voice.
Never in a shared channel. Never in the prompt; recalled only with
`includeSensitive`, marked "never recommend from it"; never followed up on. Which category
a text falls in is the model's call (`sensitive` is required on every write); there is no
second classifier.

### Recall

Current records only (not replaced, not ended), filtered by type, ranked by relevance to
the query, then importance and recency. Recency halves every 30 days since the record was
last written or recalled. Anything the query found outranks everything it did not. What the
query found (or, with no query, what was returned) gets `last_used_at`.

**Relevance is Postgres full-text, not embeddings.** There is no embedding model to call
(Kaana serves none here, `lib/inference/hosted-capability-error.ts`; Alia's embeddings were
retired by migration 0113), no `vector` or `pg_trgm` extension, and the migrator installs
none. `lib/agent/memory-relevance.ts` is the seam: `MemoryRelevance.score(db, scope, query)`
returns relevance by record id. The implementation searches `to_tsvector('simple', …)` with
the query's words by prefix, so "studies" finds "studying" in any language without a
stemmer. It does not find synonyms or translations. An embedding implementation replaces
that one object; the tool, ranking and API stay.

### Time

An ended record is hidden at once. The expiry sweep (`db/expiryTargets.ts`) deletes an ended
`short_term` record 30 days later (`purge_at`, generated for that type only). Other types
stay until forgotten.

### Follow-ups

`lib/agent/memory-follow-ups.ts` runs hourly on the trigger engine's leader. A due record
becomes a `check_in` from the gemie (`agent-outreach.ts`), written by the utility model from
that one record, in its language. It spends the same budget as any check-in (3 a day, none
while the last 2 are unanswered), which is asked before anything is generated. At most one
per gemie and person each pass. Only current, `user_stated`, non-sensitive records of a
person (not a channel), for an active gemie that still has the `memory` grant and is
reachable outside any app. Each record is followed up once; one still undelivered three days
late is dropped.

### The person's control

The agent's editor lists each record with its source, validity, sensitivity and follow-up,
and lets the person correct, forget one or forget everything:

| Route | |
|---|---|
| `GET /agents/:id/memory` | Current records, ended ones included |
| `PATCH /agents/:id/memory/:memoryId` | `content`, `type`, `importance`, `validUntil`, `followUpAt`, `sensitivity` |
| `DELETE /agents/:id/memory/:memoryId` | One record and every version of it |
| `DELETE /agents/:id/memory` | Everything this gemie remembers about the caller |

The person's correction is made in place, makes the record `user_stated`, and is not kept
as a version. The caller only ever reaches their own rows; an agent is addressable when it
already remembers them or when they may act as its bot account.

### Migrated file memory

Until 2026-12 a gemie's memory was files (`agent_memory_documents`: `MEMORY.md` and
`memory/<topic>.md`). Migration 0196 (pre) adds `agent_memories`; 0197 (post, once the old
image is gone) turns each file into `long_term`, `user_stated`, importance 2 records: one
per top-level line with what is indented under it, fenced blocks whole, prefixed with the
topic and heading. The files and their journal are **kept as an archive no code reads**, and
are deleted with what they came from: forgetting a migrated record deletes its file and
journal (`source_document_id`), forgetting everything or deleting the agent or channel
binding deletes them all. A later release can drop the two tables.

## 2) Context Graph (Autonomy)

Every chat turn runs the same loop in `lib/autonomy/runtime.ts`:

1. **classify** — detect the intent (`lib/autonomy/intents.ts`: `meeting_prep`,
   `inbox_digest`, `project_status`, `task_followup`, `monitoring`, `research`,
   `general`)
2. **recall** — load ranked context sources and learning rules for that intent
3. **retrieve** — pull data from the top sources (Oxy apps, MCP servers, integrations)
4. **act** — answer and call tools, streaming over SSE
5. **learn** — update source quality scores and persist new learning rules

| Table | Tracks | Read through |
|-------|--------|--------------|
| `context_sources` | freshness, precision, average cost, latency, failure rate of a source | `db/autonomy/contextGraphRepository.ts` |
| `context_nodes` | entities discovered during retrieval (people, projects, docs, threads) | `db/autonomy/contextGraphRepository.ts` |
| `context_edges` | relationships and confidence weights between nodes | `db/autonomy/contextGraphRepository.ts` |
| `retrieval_strategies` | per-intent source ordering and fallback paths | `db/autonomy/contextGraphRepository.ts` |
| `learning_rules` | persisted corrections, constraints, and preferences | `db/autonomy/learningRuleRepository.ts` |
| `rollback_records` | before/after state and rollback payload for `R1` writes | `db/agents/rollbackRecordRepository.ts` |

## Learning Cycle

After each chat run:

- Sources used are scored by success/failure and latency.
- Strategy counters are updated.
- Message-to-response graph nodes/edges are upserted.
- User corrections are saved as high-priority `LearningRule` entries.

## Corrections

If a user writes corrections like:

- `Correction: ...`
- `Corrige: ...`
- `Nota: ...`
- `Remember: ...`

the runtime stores them as priority rules for future runs (`extractCorrection` in
`lib/autonomy/runtime.ts`).

## Rollback Records

For `R1` reversible writes, a rollback record (`rollback_records`) stores:

- tool name + args
- before/after state
- optional diff
- rollback action payload
- expiration window/status

## Flags

There are none. The autonomy runtime, the context graph and the rollback records are always on:
the four `AUTONOMY_*_ENABLED` switches that used to gate them defaulted on, were never set in
production, and were removed with `lib/autonomy/flags.ts`. The rollback window is 30 minutes
(`ROLLBACK_WINDOW_MINUTES` in `lib/agent/governance.ts`).
