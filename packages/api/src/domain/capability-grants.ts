/**
 * What an agent may reach, in ONE vocabulary, partitioned by tool family.
 *
 * ## The three it replaces, and why none of them worked
 *
 * `agents` carried three parallel answers to "what can this agent touch", and
 * they contradicted each other before they failed:
 *
 *  - **`capabilities`** — eight free-text ids the agent editor wrote and the
 *    catalogue searched. The ASSEMBLER never read them once. Decorative for as
 *    long as the column existed.
 *  - **`permissions`** — six booleans, the only one with a real consumer, and
 *    that consumer honoured TWO of the six (`mcp_servers` and `communications`)
 *    while the other four reached a stub in the autonomous runner and nothing
 *    anywhere else. It never persisted either: `PATCH /agents/:id` is `strict()`
 *    and does not name it, so every autosave the editor sent was a 400.
 *  - **`archetypeConfig.knowledgeSources`** (and its twin `dataSources`) — three
 *    string lists naming integrations, MCP servers and Oxy services, spliced
 *    into the Q&A and status prompts as PROSE. They told the model a source
 *    existed; they did not decide whether its tools were in the set.
 *
 * Between the first two the same concept was spelled twice and differently:
 * `web-browsing`/`network` shared a label, `code-execution`/`shell` shared an
 * icon, `file-management`/`file System` shared a description, and
 * `google-search` and `web-scraping` were both subsets of `network`. Fourteen
 * rows for nine ideas, and an owner had to set both lists to mean one thing.
 *
 * ## The families are derived from the assembler, not invented beside it
 *
 * Each family below names tools `lib/tool-pipeline.ts` actually constructs, and
 * `lib/__tests__/capability-grants.test.ts` proves it: it grants one family at a
 * time, runs the real assembler, and asserts the difference is exactly that
 * family's tools. A tool belonging to no family shows up there as a name in the
 * all-granted run that no single-family run produced.
 *
 * ## Denying is the default, and that is a deliberate behaviour change
 *
 * `permissions` was the other way round: a NULL meant allowed and only a stored
 * `false` denied, so an agent nobody had configured could reach everything its
 * owner could. An agent now acts in the world under its own name, from its own
 * Oxy account, so the absence of a decision cannot keep meaning permission. An
 * agent with no grants gets {@link UNGRANTED_TOOLS} and nothing else.
 *
 * Alia is a gemie too (ADR 0034 §2). Her fixed families are her row's grants,
 * and her `reach = 'person'` is what makes every instanced row the person's —
 * see {@link readGemieGrants}.
 */

/**
 * A family whose tool names are written in code, granted whole.
 *
 * The name is the same in the grant string, in the wire schema and in the UI.
 */
export const FIXED_CAPABILITY_FAMILIES = [
  'web',
  'browser',
  'artifacts',
  'memory',
  'automation',
  'calls',
  'delegation',
  'computer',
] as const;

/**
 * A family whose members are ROWS, granted one row at a time.
 *
 * The rule is not a judgement call: a family is instanced exactly when nobody
 * can enumerate its members at the time this file is written, so a grant has to
 * name one. `mcp` generates its tool NAMES from those rows as well —
 * `mcp_<connector>__<tool>` is built from `mcp_servers` rows, one per connected
 * account — and for it a whole-family grant is a blank cheque over rows that do
 * not exist yet, which is precisely what an agent inheriting *all* of its
 * owner's connectors was.
 *
 * `agent` is instanced for the first reason and not the second: its single tool
 * is written here (`sendMessage`, ADR 0042), and what the grant names is which
 * gemies it may write to, within what the person could open themselves. The tool
 * is not built at all when the selection resolves to none, so the family is
 * still absent rather than inert.
 * {@link EVERY_ROW_FAMILIES} is where its bare grant is argued.
 */
export const INSTANCED_CAPABILITY_FAMILIES = ['mcp', 'agent'] as const;

/**
 * Own Oxy tools come from the live platform catalogue (ADR 0022). They do not
 * belong to Alia's configurable capability families and have no per-app levels.
 * `oxy_*` uses the verified requester's effective account; `self_*` uses the
 * actor's bot account only when the requester may operate it. Oxy validates
 * requester/task proof and product resource ownership at execution time.
 */
const OXY_SERVICE_TOOL_SOURCE = 'oxy_service' as const;

/**
 * The instanced family whose BARE grant is a decision rather than a blank
 * cheque: every row I have, resolved again on every turn.
 *
 * `mcp` alone is refused above, and the argument is about what a future row
 * carries. An MCP connector can hold or forward a CREDENTIAL,
 * so "every one I will ever install" hands an agent
 * access nobody has considered yet — one row at a time is the only honest
 * grant.
 *
 * `agent` is the case where that argument does not hold, because its rows are
 * themselves SUBJECTS of this vocabulary. A gemie written to reaches only what
 * its own configuration allows for the person present (its families, its
 * requester's live account and resource authority), so an agent created after the grant was written
 * cannot widen it. What the bare grant actually authorises is a CONVERSATION
 * with agents the person could open themselves (`canReachAgent`), which is why
 * "a new agent joins on its own, a deactivated one drops out" is the feature
 * rather than the hazard.
 */
export const EVERY_ROW_FAMILIES = ['agent'] as const;

/**
 * What a NEW agent is granted when its creator names no grants: to write to any gemie the person present
 * could open themselves. Gemies are meant to talk to each other (ADR 0042), and one born with no grant
 * answers "I have no tool for that" to the plainest request, as one did. The argument above for
 * {@link EVERY_ROW_FAMILIES} is why this one family may be the default: it authorises a conversation
 * with gemies the person could open anyway, billed to them, within the chain's bounds.
 *
 * Only for a creator that sends no grants. An explicit list — empty included — is the owner's choice
 * and is kept, and agents that already exist are never changed by this.
 */
export const DEFAULT_NEW_AGENT_GRANTS: readonly string[] = ['agent'];

/**
 * Families that EXISTED and were retired, so a stored or echoed grant naming
 * one is known debris rather than a typo.
 *
 * `shell` and `files` granted the autonomous runner's `shell` and `file_edit`
 * primitives, which acted through a sandbox container on a docker host that
 * production never configured: every call answered "no sandbox". The host went
 * first; these two went with the clean cut, because a switch an owner can turn
 * on and that can never do anything is a lie told in the editor.
 *
 * Their successor is the `computer` family — a NEW name on purpose, so no
 * grant stored before it existed can turn it on.
 *
 * `integration` granted the hand-written Google and Microsoft integrations, which
 * were replaced by the providers' own MCP servers (granted as `mcp:<id>` like any
 * connector); no agent held one when it went (migration 0155).
 *
 * `messaging` granted the tools of a person's connected WhatsApp and Telegram. They
 * are the PERSON's accounts, granted by the person one account at a time
 * ({@link ACCOUNT_GRANTED_TOOLS}), so a family switch over them would grant
 * nothing; migration 0157 removed it from every gemie.
 *
 * Migration 0071 removed `shell` and `files` from `agents.capability_grants`. They are listed
 * here so the wire can DROP them instead of refusing the whole save — an editor
 * still holding one from before the deploy would otherwise 400 on every
 * autosave, which is exactly the failure this vocabulary was built to end — and
 * so `capability-grants.test.ts` can pin that they stay gone. Anything else
 * outside the vocabulary is still refused.
 */
export const RETIRED_CAPABILITY_FAMILIES = ['shell', 'files', 'integration', 'messaging'] as const;

/** A grant list with every retired family's entries removed, and nothing else touched. */
export function withoutRetiredGrants(grants: readonly string[]): string[] {
  const retired: readonly string[] = RETIRED_CAPABILITY_FAMILIES;
  return grants.filter((grant) => !retired.includes(grant.split(':', 1)[0] ?? grant));
}

/**
 * A family only a reviewed change to this repository grants: a migration writes it on a row, and no
 * owner, editor, generator or tool can. It is outside {@link CAPABILITY_FAMILIES}, so the wire never
 * accepts it ({@link isCapabilityGrant} is false for it), the repository drops it from every write and
 * keeps what the row already holds.
 *
 * `support:<tenant>` is customer support for one tenant (`lib/support/tenants.ts`): the tenant's
 * published knowledge and its human handoff. It decides more than tools. Its gemie is answered by
 * nobody's credits and may be reached by a visitor with no account, so the grant is also what puts
 * every turn of that gemie behind the guarded entry (`lib/support/guarded-entry.ts`) and what closes
 * every other way to run it. An owner who could write it could open free inference.
 */
const OPERATOR_GRANT = /^support:([A-Za-z0-9_-]{1,40})$/;

/** The tenant whose customer support a gemie is, from its stored grants; `null` for every other. */
export function supportTenantGrant(stored: readonly string[]): string | null {
  for (const grant of stored) {
    const match = OPERATOR_GRANT.exec(grant);
    if (match?.[1]) return match[1];
  }
  return null;
}

/** A grant list with the operator's entries removed: what anybody but a migration may write. */
export function withoutOperatorGrants(grants: readonly string[]): string[] {
  return grants.filter((grant) => !OPERATOR_GRANT.test(grant));
}

export const CAPABILITY_FAMILIES = [
  ...FIXED_CAPABILITY_FAMILIES,
  ...INSTANCED_CAPABILITY_FAMILIES,
] as const;

export type FixedCapabilityFamily = (typeof FIXED_CAPABILITY_FAMILIES)[number];
type InstancedCapabilityFamily = (typeof INSTANCED_CAPABILITY_FAMILIES)[number];
export type InstancedToolSource = InstancedCapabilityFamily | typeof OXY_SERVICE_TOOL_SOURCE;
export type CapabilityFamily = (typeof CAPABILITY_FAMILIES)[number];

/**
 * The tools each fixed family contributes, as `ToolPipeline.forUser` builds them.
 *
 * Stated here as well as in the assembler so the agent editor can say what a
 * toggle actually does, and so the gate has something to compare the assembler
 * against. The two cannot drift: the gate derives the real answer by running
 * the assembler and fails on any difference in either direction.
 *
 * A tool is in exactly one family. `deepResearch` sits under `web` rather than
 * beside `delegation` because what it does is read the open web; `generateFile`
 * sits under `artifacts` because it writes nothing and
 * hands the content back for rendering, which is what `canvas` does too.
 */
export const FIXED_FAMILY_TOOLS: Readonly<Record<FixedCapabilityFamily, readonly string[]>> = {
  web: [
    'webSearch',
    'webScraper',
    'deepResearch',
    // The card tools read the open web at a named service rather than at
    // whatever a search turns up. Denying `web` has to deny them too, or the
    // grant would stop the search and leave the forecast and the quote.
    'getWeather',
    'getMarketQuote',
    'getFairCoin',
  ],
  browser: ['browser'],
  artifacts: ['canvas', 'generateFile'],
  /**
   * `searchThread` is here rather than in a family of its own because the
   * family is "reach what this person has already told you". `memory` writes
   * that down deliberately; this one reads back what was said in passing.
   * An owner who denies an agent memory is denying it exactly that, and a
   * separate family would let it recall the whole thread anyway.
   */
  memory: [
    // The agent's OWN records about this person
    // (`lib/agent/agent-memory-runtime.ts`). Memory is per actor: Alia's memory of
    // the person is Nilo's `memories` (`oxy_nilo_memories__*`, declared for `alia`
    // only in the catalog), so it is in no agent family.
    'memory',
    'searchThread',
  ],
  automation: ['createAutomation'],
  // Calling the person by voice (docs/calls-api.md): a way of interrupting them, so its own switch.
  calls: ['calls'],
  delegation: ['createAgent', 'listMyAgents', 'updateAgent', 'searchAgents', 'delegate'],
  /**
   * The agent's own sandboxed Linux machine (`lib/computer/computer-tools.ts`)
   * and the browser on it (`lib/computer/browser-tools.ts`) — one machine, one
   * switch. Built only on a runtime turn AND when GemiesOS is
   * configured, so a grant on a deployment without one adds nothing — see
   * `actions.ts`.
   */
  computer: [
    'computer_status',
    'computer_start',
    'computer_stop',
    'run_computer_command',
    'list_computer_files',
    'read_computer_file',
    'write_computer_file',
    'browser_open',
    'browser_read',
    'browser_screenshot',
    'browser_click',
    'browser_type',
    'browser_key',
    'browser_scroll',
    'browser_close',
  ],
};

/**
 * The tools no grant governs, and the reason each one is not a capability.
 *
 * A deny-by-default vocabulary needs this list to be short, named and argued,
 * because "harmless" is otherwise a judgement anyone can extend. Every entry
 * here either describes the turn it is already inside or drives Alia's own
 * composer; none of them reads data, reaches the network or touches another
 * service.
 *
 *  - `getCurrentDate` — the clock. Already unconditional even for a trigger
 *    whose author switched tools off entirely.
 *  - `getDeviceInfo` — describes the device the surface already told us about.
 *    It cannot describe one it was not given.
 *  - `planPreview` — an SSE frame Alia's composer draws. Gated already on the
 *    caller being that composer.
 *  - `plan` — the autonomous runner's own checklist AND its completion signal.
 *    An agent denied it could never finish a session, so it is protocol rather
 *    than capability.
 *  - `askUserQuestion` — shows the person a card of clarifying questions and
 *    ends the turn; the answers come back as their next message. It reads
 *    nothing and reaches nothing, so there is nothing to grant.
 *  - `suggestNewConversation` — proposes that the next stretch of the thread
 *    start fresh, and is structurally incapable of starting one: its whole
 *    effect is an SSE frame the person may ignore. It reads nothing, writes
 *    nothing and reaches nothing outside the process, so there is no capability
 *    to grant — and it is not `delegation`, which it would be nearest to, since
 *    it delegates to nobody.
 */
export const UNGRANTED_TOOLS: readonly string[] = [
  'getCurrentDate',
  'getDeviceInfo',
  'planPreview',
  'plan',
  'suggestNewConversation',
  'askUserQuestion',
];

/**
 * The tools a person's CONNECTED ACCOUNT grant governs, not a gemie's capability grants (ADR 0035 as
 * amended): built for a turn only when its person granted its gemie one of their WhatsApp or Telegram
 * accounts (`connected_account_grants`, `tools/accounts.ts`, `tools/telegram.ts`), and only over the
 * accounts granted. The grant is the account owner's, written on their account, so it is not in this
 * vocabulary: a gemie's owner cannot grant another person's account, and Alia, one row shared by
 * everybody, is granted per person like any other gemie.
 */
export const ACCOUNT_GRANTED_TOOLS: readonly string[] = [
  'sendTelegramMessage',
  'listAccountChats',
  'readAccountMessages',
  'sendAccountMessage',
];

/** `family` or `family:instanceId`, which is how a grant is stored and sent. */
const GRANT = /^([a-z_]+)(?::(.+))?$/;

function isFamily(value: string): value is CapabilityFamily {
  return (CAPABILITY_FAMILIES as readonly string[]).includes(value);
}

function isInstancedFamily(family: CapabilityFamily): family is InstancedCapabilityFamily {
  return (INSTANCED_CAPABILITY_FAMILIES as readonly string[]).includes(family);
}

/** Whether this family's bare grant means "every row" — see {@link EVERY_ROW_FAMILIES}. */
function grantsEveryRow(family: CapabilityFamily): boolean {
  return (EVERY_ROW_FAMILIES as readonly string[]).includes(family);
}

/**
 * Whether a stored grant string is one this vocabulary recognises.
 *
 * A fixed family carries no instance. An instanced one requires a non-empty
 * instance id unless it is in {@link EVERY_ROW_FAMILIES}: `mcp` alone is
 * refused rather than read as "every connector", which is the blank cheque the
 * instanced families exist to prevent, while `agent` alone is the owner saying
 * "all of mine" — argued where that list is declared.
 */
export function isCapabilityGrant(value: string): boolean {
  const match = GRANT.exec(value);
  if (match === null) return false;
  const [, family, instanceId] = match;
  if (!isFamily(family)) return false;
  if (!isInstancedFamily(family)) return instanceId === undefined;
  return instanceId !== undefined || grantsEveryRow(family);
}

/** The canonical string for a grant, and the only place the separator is written. */
export function formatCapabilityGrant(family: CapabilityFamily, instanceId?: string): string {
  return instanceId === undefined ? family : `${family}:${instanceId}`;
}

/**
 * What a turn may reach, asked family by family.
 *
 * An INSTANCE question is separate from the family question on purpose:
 * `allows('mcp')` says whether any connector at all was granted, and
 * {@link instances} says which. A caller that fetched every connector because
 * `allows` was true would be back to the blank cheque.
 */
export interface CapabilityGrantSet {
  allows(family: CapabilityFamily): boolean;
  /**
   * The granted rows of an instanced family.
   *
   * `null` means EVERY row, resolved by the source at the moment it is asked.
   * A `reach = 'person'` gemie answers it for every instanced family
   * ({@link readGemieGrants}); a `grants` gemie answers it only for a family in
   * {@link EVERY_ROW_FAMILIES} whose bare grant the owner actually wrote, and an
   * ARRAY — empty when nothing was granted — for the others. That is what keeps
   * `mcp` a per-row decision no matter what is stored, since the same array is
   * also what a denied family answers.
   */
  instances(family: InstancedCapabilityFamily): readonly string[] | null;
}

/**
 * Read a stored `capability_grants` array.
 *
 * Unrecognised entries are DROPPED rather than throwing: the column has no
 * CHECK, because a CHECK would fail a turn on a family renamed later — so a
 * value written before a family was renamed must not take the turn down with
 * it. The wire schema is where a bad grant is refused, at the moment somebody
 * can still be told about it.
 */
export function readCapabilityGrants(stored: readonly string[]): CapabilityGrantSet {
  const families = new Set<CapabilityFamily>();
  const instances = new Map<InstancedCapabilityFamily, string[]>();
  /**
   * The families granted WITHOUT an instance, which for an instanced family is
   * the "every row" grant. Kept apart from `families` because the two questions
   * differ: `agent:x` grants the family too, and only the bare entry means all.
   */
  const everyRow = new Set<CapabilityFamily>();
  for (const family of INSTANCED_CAPABILITY_FAMILIES) instances.set(family, []);

  for (const entry of stored) {
    if (!isCapabilityGrant(entry)) continue;
    const match = GRANT.exec(entry);
    if (match === null) continue;
    const family = match[1] as CapabilityFamily;
    families.add(family);
    if (!isInstancedFamily(family)) continue;
    if (match[2] === undefined) everyRow.add(family);
    else instances.get(family)?.push(match[2]);
  }

  return {
    allows: (family) => families.has(family),
    // `grantsEveryRow` as well as the stored entry: a bare instanced grant
    // outside that list is refused above, and asking here too means a family
    // added to one list and not the other cannot become a blank cheque.
    instances: (family) =>
      everyRow.has(family) && grantsEveryRow(family) ? null : (instances.get(family) ?? []),
  };
}

/**
 * What a gemie may reach, by its `reach` (ADR 0034 §2).
 *
 * Its FIXED families are always its stored `capability_grants`, so a family a gemie lacks is
 * configuration: Alia's row holds no `computer` (and no `browser`), which is "she has no machine".
 *
 * Its INSTANCED families depend on whose assistant it is. A `grants` gemie reaches the rows its owner
 * named, one at a time, for the reason {@link INSTANCED_CAPABILITY_FAMILIES} argues: a connector can
 * carry a credential, and "every one I will ever install" would be a blank cheque to a persona with an
 * account of its own. A `person` gemie IS the person's own assistant, and the connectors, integrations
 * and agents in question are the person's own, chosen by the person: she reaches every row, resolved
 * again on every turn — which is what Alia always did.
 */
export function readGemieGrants(gemie: {
  /** `AGENT_REACHES` in `domain/agent.ts`; anything but `person` reads as `grants`. */
  readonly reach: string;
  readonly capabilityGrants: readonly string[];
}): CapabilityGrantSet {
  const stored = readCapabilityGrants(gemie.capabilityGrants);
  if (gemie.reach !== 'person') return stored;
  return { allows: (family) => stored.allows(family), instances: () => null };
}
