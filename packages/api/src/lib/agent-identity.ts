/**
 * An agent's name, handle and colour — the ONE place they are resolved, from either identity.
 *
 * A gemie's identity lives in one of two places (ADR 0036, `StoredAgentIdentity`): an Oxy `bot`
 * account (`identity = 'oxy'`), or its own row (`identity = 'local'`, a name and a colour and no
 * handle). Every reader gets both the same way, through {@link attachAgentIdentities}, so no surface
 * asks which kind of gemie it is drawing.
 *
 * An `oxy` gemie's row stores an `oxy_account_id` and nothing else about who it is.
 * Every response that renders it therefore has to resolve that account,
 * and this is the one place that does it: ONE batch call for a whole page
 * through {@link hydrateOxyUsers}, which wraps `POST /users/by-ids` (cap 100,
 * deduplicated and chunked by the SDK). A per-agent `getUserById` in a loop is
 * the shape this exists to prevent — a catalogue page of fifty agents would be
 * fifty round trips.
 *
 * ## An unresolvable account renders as nulls, and that is deliberate
 *
 * `hydrateOxyUsers` FAILS OPEN: an id Oxy cannot resolve — deleted, federated,
 * or simply unreachable because Oxy is having a bad afternoon — is absent from
 * the map. So `name`, `handle` and `avatar` are nullable ON THE WIRE, and a
 * client renders its own fallback. The alternative is letting an identity
 * lookup decide whether a marketplace listing can be displayed at all, when the
 * listing itself — the tagline, the rating, the price — is stored right here.
 *
 * ## The colour is the account's, and it paints the character
 *
 * A gemie's colour is `User.color` — a Bloom preset key or any hex, which Oxy stores for every account — and
 * nothing else: the character this service stores keeps its shape and features and carries no paint
 * (`@oxy.so/contracts` 7 has no paint). Every response that draws a gemie therefore carries this `color`
 * beside its `character`, and a client paints the one in the other (`readAgentCharacter` in
 * `@gemies/sdk`), as Bloom does for a bot account anywhere Alia's own client does not reach.
 */

import { randomUUID } from 'crypto';
import {
  USERNAME_MAX_LENGTH,
  isValidUsername,
  stripDisallowedUsernameCharacters,
} from '@oxy.so/contracts';
import { getErrorStatus } from '@oxy.so/core';
import type { Executor } from '../db/index.js';
import {
  findAgentByOxyAccountId,
  findHireableAgentByOxyAccountId,
  type AgentRecord,
} from '../db/agents/agentRepository.js';
import type { StoredAgentIdentity } from '../domain/agent.js';
import { oxy } from './oxy.js';
import { agentOpensOn } from './agent-availability.js';
import { log } from './logger.js';
import { hydrateOxyUsers } from './oxy-user-hydration.js';

/** What a client renders for an agent. Every field nullable — see the file comment. */
export interface AgentIdentity {
  /** `name.displayName` when Oxy resolved one, else the normalized handle. */
  name: string | null;
  /** The Oxy username. Globally unique across the whole account graph. Null for a `local` gemie, which has none. */
  handle: string | null;
  /**
   * The gemie's colour: a Bloom colour preset key — `"blue"`, `"lagoon"` — or any hex
   * (`"#ff8b67"`). Its character is painted in it.
   *
   * Oxy gives every account one, so null means the account did not resolve (or Oxy did not serve
   * the field), and a client paints the gemie in its fallback. `lib/agent-color.ts` says what
   * this service may offer.
   */
  color: string | null;
  /**
   * The AUTHOR's display name — the person who created the agent, which is a
   * different account from the agent's own and a separate claim on the listing.
   *
   * Resolved in the SAME batch as the bot account, because both are Oxy account
   * ids and `POST /users/by-ids` does not care which is which. Two calls would
   * be two round trips for one card.
   *
   * There is no `authorVerified` beside it. That was an Alia column asserting
   * something about somebody else's account, written by exactly one code path
   * and true of zero rows; a verification claim belongs to the service that
   * owns the identity.
   */
  authorName: string | null;
}

/**
 * The identity of an account Oxy did not resolve: every field null.
 *
 * Exported because failing open is a CONTRACT, not an implementation detail —
 * a caller resolving identities in a batch has to render the rows Oxy could not
 * answer for, and inventing a second empty identity beside this one is how two
 * surfaces start disagreeing about what an unresolved agent looks like.
 */
export const UNRESOLVED_IDENTITY: AgentIdentity = {
  name: null,
  handle: null,
  color: null,
  authorName: null,
};

/**
 * Resolve many bot accounts in ONE round trip.
 *
 * Returns a map rather than an array so a caller can attach identities to rows
 * in whatever order it already holds them, and so an unresolved id is a MISSING
 * KEY rather than a hole at an index that has to be lined up by position.
 */
async function resolveOxyIdentities(
  oxyAccountIds: readonly string[],
): Promise<Map<string, AgentIdentity>> {
  const users = await hydrateOxyUsers(oxyAccountIds);
  const identities = new Map<string, AgentIdentity>();
  for (const [id, user] of users) {
    identities.set(id, {
      name: user.displayName,
      handle: user.username,
      color: user.color ?? null,
      // Filled in by `attachAgentIdentities`, which is the only caller that
      // knows which author goes with which agent. A bare account id has no
      // author of its own.
      authorName: null,
    });
  }
  return identities;
}

/** The identity a `local` gemie keeps on its row: its name and colour, and no handle. */
function localIdentity(identity: { name: string; color: string }): AgentIdentity {
  return { name: identity.name, handle: null, color: identity.color, authorName: null };
}

/**
 * Attach an identity to every row, whichever source it lives in.
 *
 * Generic over the row so it serves an `AgentRecord`, a team's projected agent
 * and a session's embedded one without three copies. The identity fields are
 * spread LAST, so a row that somehow carried a stale `name` of its own cannot
 * win over the resolved one.
 */
export async function attachAgentIdentities<
  T extends { identity: StoredAgentIdentity; author?: string },
>(rows: readonly T[]): Promise<(T & AgentIdentity)[]> {
  if (rows.length === 0) return [];
  // ONE batch for both kinds of account. `hydrateOxyUsers` deduplicates, so an
  // agent whose author is also its own bot account costs one entry, not two.
  const identities = await resolveOxyIdentities([
    ...rows.flatMap((row) => (row.identity.source === 'oxy' ? [row.identity.oxyAccountId] : [])),
    ...rows.flatMap((row) => (typeof row.author === 'string' ? [row.author] : [])),
  ]);
  return rows.map((row) => {
    const own =
      row.identity.source === 'local'
        ? localIdentity(row.identity)
        : (identities.get(row.identity.oxyAccountId) ?? UNRESOLVED_IDENTITY);
    const author = typeof row.author === 'string' ? identities.get(row.author) : undefined;
    return { ...row, ...own, authorName: author?.name ?? null };
  });
}

/** One row. Still one round trip, and the same failure-open contract. */
export async function attachAgentIdentity<T extends { identity: StoredAgentIdentity }>(
  row: T,
): Promise<T & AgentIdentity> {
  const [hydrated] = await attachAgentIdentities([row]);
  return hydrated;
}

/** An agent record with its identity already resolved. */
export type HydratedAgent = AgentRecord & AgentIdentity;

/**
 * The name a PROMPT gives the model. NEVER null.
 *
 * `AgentIdentity.name` is nullable because a client can render a fallback and
 * an unresolvable account must not blank a whole listing. A system prompt has
 * no such luxury: `You are ${null}.` is a sentence the model will believe, and
 * it is the one string in this file that must always be a name. The handle is
 * tried first because it is still the agent's own identity; only when Oxy
 * resolved nothing at all does the generic word stand in.
 */
export function agentPromptName(agent: AgentIdentity): string {
  return agent.name ?? agent.handle ?? 'Agent';
}

/** Oxy's public profile of an account, as `GET /profiles/username/:username` answers it. */
export type OxyPublicProfile = Awaited<ReturnType<typeof oxy.users.byUsername>>;

/**
 * Oxy's public profile of a handle: `null` when Oxy knows no such handle (its 404 `Profile not
 * found`, the caller's typo and no fault). Any other failure (Oxy down, auth, a 5xx) is thrown: a
 * caller that must tell "no such account" from "Oxy did not answer" (gemies.ai's pages,
 * `routes/webDocuments.ts`) can, and {@link findAgentByOxyHandle} folds it into its null. Oxy's
 * client keeps a profile for minutes, so a second read of the same handle costs no round trip.
 */
export async function oxyProfileOfHandle(username: string): Promise<OxyPublicProfile | null> {
  try {
    return await oxy.users.byUsername(username);
  } catch (error: unknown) {
    if (getErrorStatus(error) === 404) return null;
    throw error;
  }
}

/**
 * The Oxy account a handle names, with its avatar's file id when it has one: `null` when Oxy knows
 * no such handle. Throws as {@link oxyProfileOfHandle} does.
 */
export async function oxyAccountOfHandle(
  username: string,
): Promise<{ id: string; avatar: string | null } | null> {
  const profile = await oxyProfileOfHandle(username);
  if (profile === null || typeof profile.id !== 'string' || profile.id === '') return null;
  const avatar =
    typeof profile.avatar === 'string' && profile.avatar !== '' ? profile.avatar : null;
  return { id: profile.id, avatar };
}

/**
 * The agent behind an @handle — two hops, because a handle is Oxy's.
 *
 * A delegation says `@researcher`, and Alia has no column to match that against
 * any more. So the handle is resolved to an ACCOUNT at Oxy and the account to an
 * agent here, which is why `agents.oxy_account_id` is UNIQUE.
 *
 * `hireableOnly` is a parameter rather than two functions because the two
 * callers differ in exactly that predicate and nothing else — and because a
 * caller choosing between two near-identical function names is how the
 * published/active check goes missing.
 *
 * Returns null for every failure, and they are genuinely the same answer to the
 * caller: no such handle, a handle that is a person rather than an agent, an
 * agent that is unpublished, and Oxy being unreachable all mean "you cannot
 * delegate to this right now". The Oxy failure is logged so a spike is visible
 * as something other than users mistyping handles.
 *
 * A hireable agent is also one that opens with no app around it: delegation
 * runs inside an agent session, which is in no app, so an agent Oxy confines
 * to an app is never hireable (ADR 0021).
 */
export async function findAgentByOxyHandle(
  db: Executor,
  handle: string,
  options: { hireableOnly: boolean },
): Promise<AgentRecord | null> {
  // A leading `@` is how a person writes a handle and is not part of it.
  const username = handle.replace(/^@/, '').trim();
  if (username === '') return null;

  let accountId: string;
  try {
    const account = await oxyAccountOfHandle(username);
    if (account === null) return null;
    accountId = account.id;
  } catch (error: unknown) {
    // Only what is NOT a plain not-found (Oxy down, auth, 5xx) reaches here, and is worth a warning.
    log.general.warn({ err: error, username }, 'Oxy could not resolve an agent handle');
    return null;
  }

  if (!options.hireableOnly) return findAgentByOxyAccountId(db, accountId);
  const hireable = await findHireableAgentByOxyAccountId(db, accountId);
  if (hireable === null) return null;
  return (await agentOpensOn(hireable, null)) === 'reachable' ? hireable : null;
}

/** The label a bot's handle ends in. Lower-case: the comparison folds case. */
const BOT_USERNAME_SUFFIX = 'bot';

/**
 * Label a proposed handle, so what Alia sends is what Oxy will take.
 *
 * Every account Alia mints is `kind: 'bot'`, and Oxy holds that one kind to a
 * tighter username rule than the other four: everything {@link isValidUsername}
 * already demanded, plus a handle that ENDS in `bot`. So `garden-helper` is
 * refused where `garden-helperbot`, `garden-bot` and `GardenBOT` are not — the
 * label says what the account is at the point where the handle is read, which
 * is the only part of an account that travels into a URL or a mention.
 *
 * ## Applied at the EDGE, after the collision suffix, never before it
 *
 * {@link suggestAgentUsername} proposes a base and `createAgentBotAccount`
 * labels it on the way out, so a retry rewrites the base and the label goes
 * back on top of the rewrite: `nadia` → taken → `nadia-i` → `nadia-ibot`.
 * Labelling first would produce `nadiabot-i`, refused for exactly the reason
 * the first attempt was, five times in a row — a loop that only terminates
 * because somebody bounded it.
 *
 * ## This lives here TEMPORARILY
 *
 * `@oxy.so/contracts` owns the rule — `usernameSchema` and the length live
 * there — but it does NOT publish this function yet. Measured against the
 * registry: `0.34.0`, today's `latest`, exports `usernameSchema`,
 * `isValidUsername`, `stripDisallowedUsernameCharacters` and the three length
 * constants, and nothing named `applyBotUsernameSuffix`. So bumping the
 * dependency does not retire this; the helper has to be published upstream
 * first, and only then does this go and the import take its place — same name,
 * same behaviour, so no call site here moves. Nothing else in Alia may restate
 * the rule in the meantime.
 *
 * It APPENDS and never inserts, leaving the separator to whoever chose the
 * name, and it truncates to leave room rather than overflowing
 * {@link USERNAME_MAX_LENGTH}. The label is ASCII alphanumeric, so appending it
 * to a handle the schema accepts yields another one — it can introduce neither
 * a repeated separator nor an edge one.
 *
 * Case-insensitive and therefore idempotent, folded exactly as Oxy's own unique
 * index folds (`lower(btrim(username))`): `mybot` and `MYBOT` come back
 * untouched rather than becoming `mybotbot`.
 */
export function applyBotUsernameSuffix(candidate: string): string {
  const trimmed = candidate.trim();
  if (trimmed.toLowerCase().endsWith(BOT_USERNAME_SUFFIX)) return trimmed;
  return trimmed.slice(0, USERNAME_MAX_LENGTH - BOT_USERNAME_SUFFIX.length) + BOT_USERNAME_SUFFIX;
}

/**
 * A username to OFFER Oxy for a new agent's bot account.
 *
 * The three copies of this slugify-then-suffix block — the generate route, the
 * chat tool, and `POST /agents` — are one function now, and it lost the half
 * that was wrong: each copy asked Alia's own `agents` table whether the handle
 * was free, then inserted, which is a check-then-insert race AND the wrong
 * question, since Oxy's `User.username` index spans the whole account graph.
 *
 * So this proposes and never decides. `POST /accounts` is the authority, its
 * duplicate answer is the only true one, and the CLIENT retries with a fresh
 * suggestion — it is the only layer with the person in front of it.
 *
 * ## It SHAPES a candidate and lets the schema judge it
 *
 * `@oxy.so/contracts` owns the username rules — one Zod schema, replacing the
 * seven copies that used to disagree. This was the eighth, and it re-encoded a
 * SUBSET, which is the worst of both: it knew about empty slugs and leading
 * digits, and it did not know about the minimum length, so "Al" proposed `al`
 * and collected a 400 from a server it had never asked.
 *
 * It also invented a rule. Leading digits are FINE — `isValidUsername('123')`
 * is true — so agents named "1984" were being handed a random fallback for a
 * name the server would have taken.
 *
 * What is left here is shaping, which is style rather than law: lowercase,
 * whitespace to a single hyphen, disallowed characters removed by the schema's
 * own `stripDisallowedUsernameCharacters`, and a cut at the schema's own
 * maximum. Truncating can land on a separator, and a trailing one is refused,
 * so it is trimmed — an improvement to the proposal, not a verdict on it.
 * `isValidUsername` gives the verdict, and it gives it last.
 *
 * ## Compatibility-normalise FIRST, lowercase SECOND
 *
 * Oxy refuses a username with a capital (`USERNAME_NOT_LOWERCASE`, ADR 0074) and
 * never folds it, so a proposal must already be lowercase. The order is what
 * makes that true. `NFKD` turns characters that have NO lowercase mapping into
 * plain capitals — `ℍ` (double-struck), `𝐀` (mathematical bold), `ᴬ` (modifier
 * letter), `Ａ` (fullwidth, which does fold) — so lowercasing before it, as this
 * did, let `ℍello` through as `Hello`. Lowercasing after it folds every letter
 * `NFKD` can produce, and `stripDisallowedUsernameCharacters` (which keeps
 * `A-Z`, because it is a character filter and not the policy) then has nothing
 * uppercase left to keep.
 *
 * ## It proposes a NAME, and the minter adds the label
 *
 * What comes back does not end in `bot` and is not meant to: this is the base a
 * bot handle is built from, and {@link applyBotUsernameSuffix} is applied by
 * whoever sends it to Oxy — `createAgentBotAccount` here, `createBotAccount` in
 * the app. The label has to go on LAST, after any collision suffix, or the
 * suffix lands outside it and the handle stops conforming: this is the layer
 * that makes `nadia2` possible, and the edge is what makes it `nadia2bot`.
 *
 * ## `null` means "I have nothing to offer"
 *
 * Better than proposing something the server will refuse. The caller supplies
 * {@link fallbackAgentUsername}, which is not this function's judgement to
 * make — a screen with somebody in front of it may want to ask instead.
 *
 * A COLLIDING username is nobody's business here: `POST /accounts` is the
 * authority on uniqueness, its answer is the only true one, and the client
 * retries.
 */
export function suggestAgentUsername(name: string): string | null {
  const shaped = stripDisallowedUsernameCharacters(
    name.normalize('NFKD').toLowerCase().trim().replace(/\s+/g, '-'),
  )
    .slice(0, USERNAME_MAX_LENGTH)
    .replace(/[-_]+$/, '');

  return isValidUsername(shaped) ? shaped : null;
}

/**
 * A username for an agent whose name proposes none.
 *
 * Built from a UUID rather than `Math.random().toString(36)`, whose suffix can
 * come back SHORT — `(0).toString(36).slice(2, 8)` is the empty string, which
 * makes `agent-`, which ends in a separator and is refused. Rare enough never
 * to be seen and certain enough to be avoided.
 *
 * Asserted valid by the suite rather than by reading: a fallback that the
 * schema refuses would turn "no name to propose" into "cannot create an agent".
 *
 * A base like the one above, and unlabelled for the same reason: the minter
 * appends `bot` after resolving any collision, so this one becomes
 * `agent-3f2a91bcbot` on the way out.
 */
export function fallbackAgentUsername(): string {
  return `agent-${randomUUID().replace(/-/g, '').slice(0, 8)}`;
}
