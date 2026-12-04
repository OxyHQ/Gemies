import { and, desc, eq, gt, isNull } from 'drizzle-orm';
import type { ApiDatabase, Executor } from '../index.js';
import {
  externalAgentLinks,
  externalAgentPairings,
  externalAgentSessions,
  externalAgentToolCalls,
} from '../schema/external-agents.js';
import type { ExternalAgentCli, ExternalToolCallOutcome } from '../../domain/external-agent.js';

export async function createPairing(
  db: ApiDatabase,
  input: {
    id: string;
    codeHash: string;
    ownerOxyUserId: string;
    expiresAt: Date;
    /** The agent a reconnect code is for; omitted for a new connection. */
    agentId?: string;
  },
): Promise<void> {
  await db.insert(externalAgentPairings).values(input);
}

/** Who minted a redeemed code, and the agent it reconnects (null: a new connection). */
export interface RedeemedPairing {
  readonly ownerOxyUserId: string;
  readonly agentId: string | null;
}

/**
 * Consumes a code in ONE conditional UPDATE, so two daemons racing for the same code cannot both
 * win, and answers whose it was: the code is the authorisation (ADR 0038), so its row, not the
 * caller, says which account the redemption acts for. `null` for an unknown, used or expired code.
 */
export async function redeemPairing(
  db: Executor,
  input: { codeHash: string; now: Date },
): Promise<RedeemedPairing | null> {
  const [row] = await db
    .update(externalAgentPairings)
    .set({ redeemedAt: input.now })
    .where(
      and(
        eq(externalAgentPairings.codeHash, input.codeHash),
        isNull(externalAgentPairings.redeemedAt),
        gt(externalAgentPairings.expiresAt, input.now),
      ),
    )
    .returning({
      ownerOxyUserId: externalAgentPairings.ownerOxyUserId,
      agentId: externalAgentPairings.agentId,
    });
  return row ?? null;
}

interface ExternalLinkMachine {
  agentId: string;
  ownerOxyUserId: string;
  cli: ExternalAgentCli;
  hostName: string;
  /** SHA-256 of the credential the daemon will present. */
  credentialHash: string;
  /** The pairing the link came from: its gemies share one machine (ADR 0043). */
  machineId?: string;
  /** A `chatgpt` link only (ADR 0047): the consent the person accepted when they connected it. */
  consentVersion?: string;
  consentAt?: Date;
}

export async function createExternalLink(db: Executor, input: ExternalLinkMachine): Promise<void> {
  await db.insert(externalAgentLinks).values(input);
}

/**
 * Points a live link of this owner at the machine that redeemed a reconnect code: its CLI, its
 * computer and its new credential. The previous credential stops opening the relay at once. It leaves
 * the pairing it came from (`machineId`): that computer's other gemies may not be on this one, and
 * routing switched on for either must never leave through the other (ADR 0053).
 * Returns false when the link is gone or not the owner's (revoked since the code was minted).
 */
export async function replaceExternalLinkCredential(
  db: Executor,
  input: ExternalLinkMachine,
): Promise<boolean> {
  const rows = await db
    .update(externalAgentLinks)
    .set({
      cli: input.cli,
      hostName: input.hostName,
      credentialHash: input.credentialHash,
      machineId: input.machineId,
    })
    .where(
      and(
        eq(externalAgentLinks.agentId, input.agentId),
        eq(externalAgentLinks.ownerOxyUserId, input.ownerOxyUserId),
        isNull(externalAgentLinks.revokedAt),
      ),
    )
    .returning({ agentId: externalAgentLinks.agentId });
  return rows.length > 0;
}

/** The live link of an agent, or `undefined` when it is an ordinary agent or was revoked. */
export async function findExternalLink(db: Executor, agentId: string) {
  const [row] = await db
    .select()
    .from(externalAgentLinks)
    .where(and(eq(externalAgentLinks.agentId, agentId), isNull(externalAgentLinks.revokedAt)))
    .limit(1);
  return row;
}

/** Whether `agentId` has a live link: the question every agent turn asks, so it reads one column. */
export async function hasExternalLink(db: ApiDatabase, agentId: string): Promise<boolean> {
  const rows = await db
    .select({ agentId: externalAgentLinks.agentId })
    .from(externalAgentLinks)
    .where(and(eq(externalAgentLinks.agentId, agentId), isNull(externalAgentLinks.revokedAt)))
    .limit(1);
  return rows.length > 0;
}

export async function listExternalLinks(db: ApiDatabase, ownerOxyUserId: string) {
  return db
    .select()
    .from(externalAgentLinks)
    .where(
      and(
        eq(externalAgentLinks.ownerOxyUserId, ownerOxyUserId),
        isNull(externalAgentLinks.revokedAt),
      ),
    )
    .orderBy(desc(externalAgentLinks.createdAt));
}

/** The consent on a `chatgpt` link (ADR 0047), as the daemon, the card and the router read it. */
export interface ChatgptConsent {
  readonly active: boolean;
  readonly version: string;
  readonly at: Date;
}

/** Accepted and not withdrawn since; `null` for a link that never recorded one. */
export function chatgptConsentOf(link: {
  consentVersion: string | null;
  consentAt: Date | null;
  consentRevokedAt: Date | null;
}): ChatgptConsent | null {
  if (link.consentVersion === null || link.consentAt === null) return null;
  return {
    active: link.consentRevokedAt === null || link.consentRevokedAt < link.consentAt,
    version: link.consentVersion,
    at: link.consentRevokedAt ?? link.consentAt,
  };
}

/** The person's live `chatgpt` link, if they have one (a person has at most one). */
export async function findChatgptLinkOf(db: ApiDatabase, ownerOxyUserId: string) {
  const [row] = await db
    .select()
    .from(externalAgentLinks)
    .where(
      and(
        eq(externalAgentLinks.ownerOxyUserId, ownerOxyUserId),
        eq(externalAgentLinks.cli, 'chatgpt'),
        isNull(externalAgentLinks.revokedAt),
      ),
    )
    .orderBy(desc(externalAgentLinks.createdAt))
    .limit(1);
  return row;
}

/**
 * Revokes every live `chatgpt` link of this person, so connecting again replaces the previous
 * computer instead of leaving two. Returns the ids revoked, whose daemons are cut off.
 */
export async function revokeChatgptLinksOf(
  db: Executor,
  ownerOxyUserId: string,
): Promise<string[]> {
  const rows = await db
    .update(externalAgentLinks)
    .set({ revokedAt: new Date() })
    .where(
      and(
        eq(externalAgentLinks.ownerOxyUserId, ownerOxyUserId),
        eq(externalAgentLinks.cli, 'chatgpt'),
        isNull(externalAgentLinks.revokedAt),
      ),
    )
    .returning({ agentId: externalAgentLinks.agentId });
  return rows.map((row) => row.agentId);
}

/**
 * Records, or withdraws, the person's consent to background use on their `chatgpt` link. Returns the
 * consent as it now stands, or `undefined` when the owner has no live `chatgpt` link with this id.
 */
export async function setChatgptConsent(
  db: ApiDatabase,
  input: { ownerOxyUserId: string; agentId: string; active: boolean; version: string; now: Date },
): Promise<ChatgptConsent | undefined> {
  const [row] = await db
    .update(externalAgentLinks)
    .set(
      input.active
        ? { consentVersion: input.version, consentAt: input.now, consentRevokedAt: null }
        : { consentRevokedAt: input.now },
    )
    .where(
      and(
        eq(externalAgentLinks.agentId, input.agentId),
        eq(externalAgentLinks.ownerOxyUserId, input.ownerOxyUserId),
        eq(externalAgentLinks.cli, 'chatgpt'),
        isNull(externalAgentLinks.revokedAt),
      ),
    )
    .returning();
  if (row === undefined) return undefined;
  return chatgptConsentOf(row) ?? { active: false, version: input.version, at: input.now };
}

export async function markExternalLinkConnected(db: ApiDatabase, agentId: string): Promise<void> {
  await db
    .update(externalAgentLinks)
    .set({ lastConnectedAt: new Date() })
    .where(eq(externalAgentLinks.agentId, agentId));
}

/** Returns true when a live link of this owner was revoked. */
export async function revokeExternalLink(
  db: ApiDatabase,
  ownerOxyUserId: string,
  agentId: string,
): Promise<boolean> {
  const rows = await db
    .update(externalAgentLinks)
    .set({ revokedAt: new Date() })
    .where(
      and(
        eq(externalAgentLinks.agentId, agentId),
        eq(externalAgentLinks.ownerOxyUserId, ownerOxyUserId),
        isNull(externalAgentLinks.revokedAt),
      ),
    )
    .returning({ agentId: externalAgentLinks.agentId });
  return rows.length > 0;
}

/** Records one call an external agent made to its tools (ADR 0039). */
export async function recordExternalToolCall(
  db: ApiDatabase,
  input: {
    id: string;
    agentId: string;
    ownerOxyUserId: string;
    toolName: string;
    riskLevel: 'R0' | 'R1' | 'R2' | 'R3';
    outcome: ExternalToolCallOutcome;
    durationMs: number;
  },
): Promise<void> {
  await db.insert(externalAgentToolCalls).values(input);
}

/**
 * Records the folder a conversation with an external agent works in. The first call wins: a session
 * keeps its folder, so a replayed request cannot move a conversation somewhere else. Returns the
 * stored folder.
 */
export async function openExternalSession(
  db: ApiDatabase,
  input: {
    conversationId: string;
    agentId: string;
    ownerOxyUserId: string;
    cwd: string;
    cliSessionId?: string;
  },
): Promise<{ cwd: string; agentId: string; ownerOxyUserId: string }> {
  await db.insert(externalAgentSessions).values(input).onConflictDoNothing();
  const [row] = await db
    .select({
      cwd: externalAgentSessions.cwd,
      agentId: externalAgentSessions.agentId,
      ownerOxyUserId: externalAgentSessions.ownerOxyUserId,
    })
    .from(externalAgentSessions)
    .where(eq(externalAgentSessions.conversationId, input.conversationId))
    .limit(1);
  // The row exists: the insert made it or another one did.
  return row as { cwd: string; agentId: string; ownerOxyUserId: string };
}

/**
 * The folder, and the terminal session if it continues one, of a conversation's session with this
 * agent; `undefined` when it has none.
 */
export async function findExternalSession(
  db: ApiDatabase,
  input: { conversationId: string; agentId: string },
): Promise<{ cwd: string; cliSessionId: string | null } | undefined> {
  const [row] = await db
    .select({ cwd: externalAgentSessions.cwd, cliSessionId: externalAgentSessions.cliSessionId })
    .from(externalAgentSessions)
    .where(
      and(
        eq(externalAgentSessions.conversationId, input.conversationId),
        eq(externalAgentSessions.agentId, input.agentId),
      ),
    )
    .limit(1);
  return row;
}

/** The folders this agent's sessions worked in most recently, newest first, once each. */
export async function recentExternalFolders(
  db: ApiDatabase,
  input: { agentId: string; ownerOxyUserId: string; limit: number },
): Promise<string[]> {
  const rows = await db
    .select({ cwd: externalAgentSessions.cwd })
    .from(externalAgentSessions)
    .where(
      and(
        eq(externalAgentSessions.agentId, input.agentId),
        eq(externalAgentSessions.ownerOxyUserId, input.ownerOxyUserId),
      ),
    )
    .orderBy(desc(externalAgentSessions.createdAt))
    .limit(input.limit * 5);
  return [...new Set(rows.map((row) => row.cwd))].slice(0, input.limit);
}
