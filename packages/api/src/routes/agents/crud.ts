import { recheckInboxWakeBudget } from '../../lib/agent/heartbeat.js';
import { MAX_INBOX_WAKES_PER_HOUR } from '../../domain/agent.js';
import { establishAgentWork, stopAgentWork } from '../../lib/agent/work.js';
import { releaseGemieTelegramBot } from '../../lib/gemie-telegram-bot-setup.js';
import { listExternalLinks } from '../../db/agents/externalAgentRepository.js';
import { externalAgentPresence } from '../../lib/external-agents/presence.js';
import { avatarCharacterFor, parseAvatarCharacter, type AvatarCharacter } from '@oxy.so/contracts';
import { Router } from 'express';
import { authenticateToken, optionalAuth } from '../../middleware/auth.js';
import { getDb } from '../../db/index.js';
import {
  CommandKeyReuseError,
  commitWithReceipt,
  readCommandReceipt,
  type CommandKey,
} from '../../db/coordination/commandReceiptRepository.js';
import {
  COMMAND_ID_HEADER,
  InvalidCommandIdError,
  COMMAND_REPLAY_HEADER,
  parseCommandId,
  type CommandReceipt,
  type CommandReceiptKind,
} from '../../domain/command-receipts.js';
import { createHash } from 'node:crypto';
import {
  createAgent,
  type AgentRecord,
  type CreateAgentInput,
  deleteAgent,
  findAgentById,
  withoutInternalAgentBindings,
  withoutSystemPrompt,
  listAgentCatalogue,
  listActiveAgentsByAuthor,
  listAgentsByAuthor,
} from '../../db/agents/agentRepository.js';
import {
  isPersonsOwnAssistant,
  loadAgentForActor,
  refusalMessage,
  refusalStatus,
  callerMayEditAgent,
  setAgentAccountCharacter,
  verifyAgentAccount,
  type AgentAccountRefusal,
} from '../../lib/agent-account.js';
import { agentOpensOn } from '../../lib/agent-availability.js';
import { findAgentByOxyHandle } from '../../lib/agent-identity.js';
import { appSurfaceOf } from '../../lib/app-surface.js';
import {
  agentPromptName,
  attachAgentIdentities,
  attachAgentIdentity,
} from '../../lib/agent-identity.js';
import { gemieOxyAccountId } from '../../lib/gemie-oxy-actor.js';
import { isAgentColor } from '../../lib/agent-color.js';
import { latestMessagePerAgent, unreadPerAgent } from '../../db/chat/conversationRepository.js';
import {
  AGENT_ACCESS,
  AGENT_ARCHETYPES,
  AGENT_COMPUTER_SOURCES,
  AGENT_STATUSES,
  type AgentAccess,
  type AgentArchetype,
  type AgentStatus,
} from '../../domain/agent.js';
import { log } from '../../lib/logger.js';
import { z } from 'zod';
import {
  DEFAULT_NEW_AGENT_GRANTS,
  formatCapabilityGrant,
  isCapabilityGrant,
  withoutRetiredGrants,
} from '../../domain/capability-grants.js';
import {
  listMcpServersForUser,
  serializeMcpServer,
  type McpServerRow,
} from '../../db/integrations/mcpServerRepository.js';
import { registryLogoIds } from '../../lib/connector-logos.js';
import { refuseFeatureGates } from '../../lib/agent-features.js';
import { refusePrimaryTools } from '../../lib/agent-primary-tools.js';
import {
  GATED_FEATURES,
  MAX_AGENT_STARTERS,
  MAX_STARTER_PROMPT_LENGTH,
  MAX_STARTER_TITLE_LENGTH,
  type GatedFeature,
} from '../../domain/agent-features.js';
import {
  MAX_AGENT_PRIMARY_TOOLS,
  PRIMARY_TOOL_KEY_PATTERN,
} from '../../domain/agent-primary-tools.js';
import type { Request, Response } from 'express';
import {
  agentAnswer,
  applyAgentEdit,
  refuseUnknownModel,
  withChildLists,
} from '../../lib/agent-update.js';
import { publishGemieChanged } from '../../lib/realtime/account.js';

const router = Router();

/** The refusal shape every write path here answers with. */
function answerRefusal(res: Response, refusal: AgentAccountRefusal | 'agent_not_found'): Response {
  if (refusal === 'agent_not_found') return res.status(404).json({ error: 'Agent not found' });
  return res.status(refusalStatus(refusal)).json({ error: refusalMessage(refusal) });
}

// GET /agents - list published agents (public, optional auth)
router.get('/', optionalAuth, async (req: Request, res: Response) => {
  try {
    const { category, search, featured, trending, page = '1', limit = '50' } = req.query;

    const pageNum = Math.max(1, parseInt(page as string, 10) || 1);
    const limitNum = Math.min(100, Math.max(1, parseInt(limit as string, 10) || 50));

    const { agents, total } = await listAgentCatalogue(getDb(), {
      ...(typeof category === 'string' && { category }),
      ...(typeof req.query.archetype === 'string' && { archetype: req.query.archetype }),
      featured: featured === 'true',
      trending: trending === 'true',
      ...(typeof search === 'string' && search !== '' && { search }),
      limit: limitNum,
      offset: (pageNum - 1) * limitNum,
    });

    res.json({
      agents: await attachAgentIdentities(agents.map(withoutInternalAgentBindings)),
      total,
      page: pageNum,
      limit: limitNum,
    });
  } catch (error: unknown) {
    log.agents.error({ err: error }, 'Error listing agents');
    res.status(500).json({ error: 'Failed to list agents' });
  }
});

// GET /agents/me - list current user's agents (must be before /:id)
router.get('/me', authenticateToken, async (req: Request, res: Response) => {
  try {
    if (!req.user?.id) {
      return res.status(401).json({ error: 'Unauthorized' });
    }

    /*
     * The ORDER is the repository's, and every step below preserves it: the
     * sidebar draws this array as it arrives, so `listAgentsByAuthor` deciding
     * that the agent last spoken to comes first only holds if nothing here
     * re-sorts or re-groups. Both hydration steps are `map`s over the same
     * array for that reason.
     */
    const owned = await listAgentsByAuthor(getDb(), req.user.id);

    /*
     * The newest line of each thread, so the sidebar can read like a list of
     * chats rather than a list of names. ONE query for the whole list — asking
     * per agent would be a query per row, which is the shape this exists to
     * avoid — and scoped to the caller, because the line belongs to their own
     * thread with the agent and not to the agent's busiest stranger.
     *
     * It needs only `owned`, so it runs BESIDE hydration rather than after it.
     * Awaited in sequence it sat behind `attachAgentIdentities`, which is an
     * HTTP call to Oxy: a database round trip queued behind a network one, on
     * every sidebar load.
     */
    const [identified, latest, unread, externalLinks] = await Promise.all([
      Promise.all(owned.map(withChildLists)).then(attachAgentIdentities),
      latestMessagePerAgent(
        getDb(),
        req.user.id,
        owned.map((agent) => agent._id),
      ),
      // The row's badge: what arrived in its thread while the person was not watching.
      unreadPerAgent(
        getDb(),
        req.user.id,
        owned.map((agent) => agent._id),
      ),
      listExternalLinks(getDb(), req.user.id),
    ]);
    const byAgent = new Map(latest.map((row) => [row.agentId, row]));
    // External agents (ADR 0030) carry whether their computer is connected, for the sidebar.
    const linkOf = new Map(externalLinks.map((link) => [link.agentId, link]));
    const presence = await externalAgentPresence([...linkOf.keys()]);

    res.json({
      agents: identified.map((agent) => {
        const thread = byAgent.get(agent._id);
        return {
          ...withoutInternalAgentBindings(agent),
          // `null` rather than absent: an agent with no thread yet is the
          // ordinary case — you have just made it — and the client renders that
          // as its own line rather than as a gap.
          lastMessage: thread?.lastMessage ?? null,
          lastMessageAt: thread?.updatedAt.toISOString() ?? null,
          unreadCount: unread.get(agent._id) ?? 0,
          external: linkOf.has(agent._id)
            ? { cli: linkOf.get(agent._id)?.cli, online: presence.get(agent._id) === true }
            : null,
        };
      }),
    });
  } catch (error: unknown) {
    log.agents.error({ err: error }, 'Error listing user agents');
    res.status(500).json({ error: 'Failed to list your agents' });
  }
});

/**
 * GET /agents/capability-connectors — the ROWS this caller can grant an agent.
 *
 * Two capability families are granted one row at a time (`mcp:<id>`,
 * `agent:<id>`), because nobody can enumerate their members in advance. A
 * screen offering those grants has to know which rows exist, and only this
 * service knows both. Each connected account of a connector is its own row, so
 * an agent is granted one account, never "Notion" in general. Oxy app/resource delegation is deliberately absent: it is edited in
 * Oxy Settings and stored in Oxy's normalized DelegationGrant records.
 *
 * `?agent=<id>` is the agent being EDITED, left out of its own list. Cosmetic
 * only — the assembler excludes the calling agent whatever is stored — but an
 * inert switch that grants an agent a conversation with itself is worse than no
 * switch.
 *
 * The `grant` STRING is built here rather than in the client. It is the value
 * that goes into `capability_grants` verbatim, so a client that assembled it
 * from a family and an id would be a second place the separator is written —
 * and `family:instanceId` disagreeing across the seam is silent in both
 * directions: an unrecognised grant is refused on write and dropped on read.
 *
 * Every source FAILS OPEN and independently. A connector service being down
 * costs its own section, not the whole screen — the same reasoning the tool
 * pipeline's `bulkFailure` gives one layer down.
 */
router.get('/capability-connectors', authenticateToken, async (req: Request, res: Response) => {
  if (!req.user?.id) return res.status(401).json({ error: 'Unauthorized' });
  const oxyUserId = req.user.id;

  const excludeAgentId = typeof req.query.agent === 'string' ? req.query.agent : undefined;
  const [mcp, ownAgents, logos] = await Promise.all([
    listMcpServersForUser(getDb(), oxyUserId).catch(connectorFailure<McpServerRow>('mcp')),
    grantableAgentRows(oxyUserId, excludeAgentId).catch(
      connectorFailure<GrantableConnectorRow>('agent'),
    ),
    registryLogoIds(getDb()).catch(() => new Map<string, string>()),
  ]);

  res.json({
    connectors: [
      ...ownAgents,
      ...mcp.map((server) => {
        const shown = serializeMcpServer(server, logos.get(server.registryId ?? '') ?? null);
        return {
          grant: formatCapabilityGrant('mcp', server.id),
          family: 'mcp',
          label: shown.accountLabel
            ? `${shown.displayName} · ${shown.accountLabel}`
            : shown.displayName,
          // What the agent would actually gain. A connector with no tools grants
          // nothing, and saying so is better than an inert toggle.
          detail: `${server.tools.length} tool${server.tools.length === 1 ? '' : 's'}`,
          logoUrl: shown.logoUrl,
        };
      }),
    ],
  });
});

/** One grantable row, exactly as the agent editor renders it. */
interface GrantableConnectorRow {
  grant: string;
  family: string;
  label: string;
  detail: string;
  /** A connector's logo, on the API's origin (`GET /mcp/logos/:id`); absent for agents. */
  logoUrl?: string | null;
}

/**
 * The caller's own active agents, plus the ONE row that means all of them.
 *
 * The bare `agent` grant is a real grant string and is assembled here like
 * every other, so the client still never writes the separator — or its absence.
 * It is offered only when there is at least one agent to reach, because a
 * switch labelled "all of them" over none is a promise about an empty set.
 *
 * Names come from Oxy in one batch and FAIL OPEN: an account that does not
 * resolve keeps its row under the generic name, since the tagline beside it is
 * Alia's own and still says which agent this is.
 */
async function grantableAgentRows(
  oxyUserId: string,
  excludeAgentId: string | undefined,
): Promise<GrantableConnectorRow[]> {
  const owned = (await listActiveAgentsByAuthor(getDb(), oxyUserId)).filter(
    (agent) => agent._id !== excludeAgentId,
  );
  if (owned.length === 0) return [];

  const named = await attachAgentIdentities(owned);
  return [
    {
      grant: formatCapabilityGrant('agent'),
      family: 'agent',
      label: 'All your active agents',
      detail: 'New agents join automatically; switching one off removes it',
    },
    ...named.map((agent) => ({
      grant: formatCapabilityGrant('agent', agent._id),
      family: 'agent',
      label: agentPromptName(agent),
      detail: agent.tagline,
    })),
  ];
}

/** A connector source that could not be listed contributes nothing, loudly. */
function connectorFailure<T>(family: string): (err: unknown) => T[] {
  return (err: unknown) => {
    log.agents.warn({ err, family }, 'Could not list grantable connectors for a family');
    return [];
  };
}

/**
 * GET /agents/:id — the agent's card, and its prompt only for whoever may edit
 * it.
 *
 * ## The prompt does not leave here for anybody else
 *
 * This route is `optionalAuth`, `findAgentById` selects every column and
 * `toAgentRecord` carries `system_prompt`, so a published agent's instructions
 * were served to anyone who asked — unauthenticated. Anybody could copy an
 * agent by reading its card. The catalogue had always withheld it; the single
 * agent had not, which is the shape that reads as closed without being.
 *
 * Who may see it is who may EDIT it — `account:act_as` on the bot account,
 * which is the same question `PATCH /agents/:id` asks, so the editor loads what
 * it saves. Deliberately NOT everyone who may USE it: an agent shared with you
 * is one you can run, and running it is not copying it.
 *
 * A draft stays owner-only, now asked as act-as rather than as
 * `author === caller`: an agent under an organization is administered by people
 * the column does not name, and the column is a listing index rather than a
 * gate — `db/schema/agents.ts` says so where it is declared.
 */
/**
 * One agent's card for a caller, by the row already found: the shared half of
 * `GET /agents/:id` and `GET /agents/handle/:username`, so the two can never disagree about who may
 * see what. Every refusal is the same 404 — a draft, an agent confined to another app and an agent
 * that does not exist look alike.
 */
async function respondWithAgent(
  req: Request,
  res: Response,
  found: NonNullable<Awaited<ReturnType<typeof findAgentById>>>,
): Promise<void> {
  const mayEdit = await callerMayEditAgent(found, {
    oxyUserId: req.user?.id,
    accessToken: req.accessToken,
  });

  /**
   * Who may grant it their own connected accounts (ADR 0035 as amended): its editors, and on every
   * person's own assistant (Alia) every person. Her card is theirs to read for that, though she is
   * not listed (a draft-like `is_published = false` until her Oxy account exists). A gemie with no
   * Oxy account has no actor to use one with (ADR 0036). The same rule as `loadGrantableGemie`.
   */
  const mayGrantAccounts =
    isPersonsOwnAssistant(found) || (mayEdit && gemieOxyAccountId(found) !== null);

  // A draft is not in the catalogue and not addressable by a stranger.
  if (!found.isPublished && !mayEdit && !mayGrantAccounts) {
    res.status(404).json({ error: 'Agent not found' });
    return;
  }
  // Nor is an agent Oxy confines to another app (ADR 0021). Whoever may edit it
  // or grant it their accounts still loads it for that: editing is not
  // opening. (Alia's account does not exist in Oxy yet, so Oxy places her
  // nowhere; her card is for granting her the person's own accounts.)
  if (
    !mayEdit &&
    !mayGrantAccounts &&
    (await agentOpensOn(found, await appSurfaceOf(req))) !== 'reachable'
  ) {
    res.status(404).json({ error: 'Agent not found' });
    return;
  }

  const agent = await withChildLists(found);
  res.json({
    agent: {
      ...(await attachAgentIdentity(
        withoutInternalAgentBindings(mayEdit ? agent : withoutSystemPrompt(agent)),
      )),
      /** What this caller may do with it, so a client offers only that (its editor, its accounts). */
      viewer: { mayEdit, mayGrantAccounts },
    },
  });
}

router.get('/:id', optionalAuth, async (req: Request, res: Response) => {
  try {
    const found = await findAgentById(getDb(), String(req.params.id));
    if (!found) return res.status(404).json({ error: 'Agent not found' });
    await respondWithAgent(req, res, found);
  } catch (error: unknown) {
    log.agents.error({ err: error }, 'Error getting agent');
    res.status(500).json({ error: 'Failed to get agent' });
  }
});

/**
 * GET /agents/handle/:username — the same card as `GET /agents/:id`, for the agent whose Oxy
 * handle this is: what `/@username/details` and `/@username/edit` read, since the address of an
 * agent is its handle. The rules are `respondWithAgent`'s, so a username that is no agent, a draft
 * and an agent out of reach answer one 404.
 */
router.get('/handle/:username', optionalAuth, async (req: Request, res: Response) => {
  try {
    const record = await findAgentByOxyHandle(getDb(), String(req.params.username), {
      hireableOnly: false,
    });
    if (record === null) return res.status(404).json({ error: 'Agent not found' });
    const found = await findAgentById(getDb(), record._id);
    if (!found) return res.status(404).json({ error: 'Agent not found' });
    await respondWithAgent(req, res, found);
  } catch (error: unknown) {
    log.agents.error({ err: error }, 'Error getting an agent by handle');
    res.status(500).json({ error: 'Failed to get agent' });
  }
});

/**
 * The archetypes and statuses, as Zod enums built from the domain lists.
 *
 * Rebuilt here rather than restated: `AGENT_ARCHETYPES` and `AGENT_STATUSES`
 * are the same arrays the CHECK constraints derive from, so a value this
 * accepts is a value the column accepts, and adding an archetype cannot leave
 * the wire schema behind.
 */
const archetypeSchema = z.enum(
  AGENT_ARCHETYPES as unknown as [AgentArchetype, ...AgentArchetype[]],
);
const statusSchema = z.enum(AGENT_STATUSES as unknown as [AgentStatus, ...AgentStatus[]]);
const accessSchema = z.enum(AGENT_ACCESS as unknown as [AgentAccess, ...AgentAccess[]]);

/**
 * One capability grant: `family`, or `family:instanceId` for the three families
 * whose members are rows.
 *
 * REFUSED here rather than dropped, which is the difference between this and
 * `readCapabilityGrants`. The reader runs at request time on a value already in
 * the database, where the only useful answer is to ignore what it cannot parse.
 * This runs while somebody is still on the other end of the connection and can
 * be told the grant was not written — the failure mode the three vocabularies
 * this replaces all had, in different ways.
 */
const capabilityGrantSchema = z
  .string()
  .refine(isCapabilityGrant, { message: 'Not a capability grant' });

/**
 * The whole list, with RETIRED families dropped before each entry is checked.
 *
 * The one exception to "refused rather than dropped", and a narrow one: a
 * family that used to exist (`RETIRED_CAPABILITY_FAMILIES`) is not a mistake
 * the sender can fix — an editor that loaded the agent before `shell`/`files`
 * were retired echoes them back on every autosave, and refusing that would 400
 * the whole save, prompt and all. Any other unknown grant is still a 400.
 */
const capabilityGrantsSchema = z
  .array(z.string())
  .transform(withoutRetiredGrants)
  .pipe(z.array(capabilityGrantSchema));

/**
 * What `POST /agents` accepts.
 *
 * `oxyAccountId` is REQUIRED and is the only identity field on the whole
 * request: `name`, `handle`, `avatar` and `authorName` used to be here and are
 * Oxy's now. Sending one is a 400 rather than a silent drop — `strict()` —
 * because a client still writing `name` believes it is setting the agent's
 * name, and quietly ignoring it would leave the agent called something else
 * with nothing to say why.
 *
 * The predecessor was a hand-rolled type-guard prelude plus a 28-line block of
 * conditional spreads. Both are gone.
 *
 * THIS is now the reference for the agents domain, and it inherited the role
 * rather than invented it: the pattern came from `routes/agent-teams.ts`, which
 * was deleted with the teams feature. That router was the only one in the domain
 * that validated with a schema — its four siblings each hand-rolled something
 * different — so the one good example was about to leave with a feature nobody
 * used. It is reproduced here instead: a `z.object(...).strict()`, `.parse()`d
 * once at the top of the handler with the parsed value used from then on, and a
 * `z.ZodError` branch in the catch that turns anything the schema does not name
 * into a 400 with the field errors attached.
 */
/**
 * A character as a client writes it: the shape is checked here, the ids by the client that draws
 * them. It carries no paint (`@oxy.so/contracts` 7 refuses one): a gemie's colour is its account's.
 */
const characterSchema = z
  .unknown()
  .refine((value) => parseAvatarCharacter(value) !== null, {
    message: 'Invalid character: its shape and features, without a colour (the account has it)',
  })
  .transform((value) => parseAvatarCharacter(value) as AvatarCharacter);

const createAgentSchema = z
  .object({
    oxyAccountId: z.string().min(1),
    /** What the agent looks like; absent, one is picked for it (`avatarCharacterFor`). */
    character: characterSchema.optional(),
    tagline: z.string().min(1).max(200),
    description: z.string().min(1).max(5000),
    category: z.string().min(1).max(100),
    tags: z.array(z.string()).optional(),
    price: z.number().int().nullable().optional(),
    capabilityGrants: capabilityGrantsSchema.optional(),
    skills: z.array(z.string()).optional(),
    knowledge: z.array(z.string()).optional(),
    isPublished: z.boolean().optional(),
    access: accessSchema.optional(),
    systemPrompt: z.string().optional(),
    /** A power level, a `publisher/model` from `GET /catalogue`, or null for `auto`. */
    modelId: z.string().min(1).max(200).nullable().optional(),
    archetype: archetypeSchema.optional(),
    archetypeConfig: z.unknown().optional(),
  })
  .strict();

/**
 * The command a request is, when the client named it with an `Idempotency-Key`; null when it did
 * not, and the route behaves exactly as before. A malformed key is refused rather than ignored: a
 * client that believes its retries are safe and is not is the worse failure.
 */
function commandKeyOf(req: Request, kind: CommandReceiptKind): CommandKey | null {
  const header = req.header(COMMAND_ID_HEADER);
  if (header === undefined) return null;
  const commandId = parseCommandId(header);
  if (commandId === null || !req.user?.id) throw new InvalidCommandIdError();
  return {
    scope: `user:${req.user.id}`,
    commandId,
    kind,
    fingerprint: createHash('sha256')
      .update(JSON.stringify(req.body ?? null))
      .digest('hex'),
  };
}

/** The original answer to a gemie creation this request repeats: the gemie it made. */
async function answerReplayedAgent(res: Response, receipt: CommandReceipt): Promise<void> {
  res.setHeader(COMMAND_REPLAY_HEADER, 'true');
  const agentId = typeof receipt.result.agentId === 'string' ? receipt.result.agentId : null;
  const agent = agentId === null ? null : await findAgentById(getDb(), agentId);
  if (!agent) {
    res.status(410).json({ error: 'The gemie this request created no longer exists' });
    return;
  }
  res.status(201).json({ agent: await attachAgentIdentity(withoutInternalAgentBindings(agent)) });
}

// POST /agents - create agent
router.post('/', authenticateToken, async (req: Request, res: Response) => {
  try {
    if (!req.user?.id || req.accessToken === undefined) {
      return res.status(401).json({ error: 'Unauthorized' });
    }

    const data = createAgentSchema.parse(req.body);

    /**
     * A retry of the same action (the client reuses its `Idempotency-Key`) answers with the gemie the
     * first attempt made instead of making another. Looked up before anything else runs, so a replay
     * calls nobody; the write below is what guarantees it when two attempts race (ADR 0049).
     */
    const command = commandKeyOf(req, 'agent.create');
    if (command) {
      const earlier = await readCommandReceipt(getDb(), command);
      if (earlier) return answerReplayedAgent(res, earlier);
    }

    const modelRefusal = await refuseUnknownModel(data.modelId);
    if (modelRefusal) return res.status(400).json(modelRefusal);

    /**
     * The account is verified BEFORE the row is written, and all three
     * questions are one call: does it exist, is it a `bot`, and may this caller
     * act as it. Writing first and checking after would leave an agent bound to
     * somebody else's account on any failure between the two.
     */
    const verdict = await verifyAgentAccount({
      oxyUserId: req.user.id,
      accessToken: req.accessToken,
      oxyAccountId: data.oxyAccountId,
      // A WRITE. Never a cached verdict — see `lib/agent-account.ts`.
      cache: false,
    });
    if (!verdict.permitted) return answerRefusal(res, verdict.refusal);

    /**
     * The account is the source of the look: an agent made without choosing one takes the one its
     * bot account was born with, and a look the person chose is put on the account first, so the
     * two never differ and every other app draws what this one stores.
     */
    const character = data.character ?? verdict.character ?? avatarCharacterFor(data.oxyAccountId);
    if (data.character !== undefined) {
      try {
        await setAgentAccountCharacter({
          accessToken: req.accessToken,
          oxyAccountId: data.oxyAccountId,
          character,
        });
      } catch (error: unknown) {
        log.agents.warn({ err: error, oxyAccountId: data.oxyAccountId }, 'Oxy refused the look');
        return res.status(502).json({ error: 'Could not set the agent’s look on its account' });
      }
    }

    const agentInput: CreateAgentInput = {
      identity: { source: 'oxy', oxyAccountId: data.oxyAccountId },
      ownerOxyAccountId: verdict.ownerAccountId,
      character,
      tagline: data.tagline,
      description: data.description,
      authorOxyUserId: req.user.id,
      category: data.category,
      tags: data.tags ?? [],
      price: data.price ?? null,
      scheduleInterval: 60,
      capabilityGrants: data.capabilityGrants ?? [...DEFAULT_NEW_AGENT_GRANTS],
      skillIds: data.skills ?? [],
      libraryFileIds: data.knowledge ?? [],
      /**
       * Published by default and PRIVATE by default, which is one decision
       * about two questions: it appears in the catalogue, and using it takes
       * the owner's say-so. Before these were one flag, "listed" and "anyone
       * may run it" could not be told apart.
       */
      isPublished: data.isPublished ?? true,
      access: data.access ?? 'private',
      ...(data.systemPrompt !== undefined && { systemPrompt: data.systemPrompt }),
      ...(data.modelId !== undefined && { modelId: data.modelId }),
      ...(data.archetype !== undefined && { archetype: data.archetype }),
      ...(data.archetypeConfig !== undefined && { archetypeConfig: data.archetypeConfig }),
    };
    let agent: AgentRecord;
    if (command) {
      const outcome = await commitWithReceipt(getDb(), command, async (tx) => {
        const created = await createAgent(tx, agentInput);
        return { status: 'accepted', result: { agentId: created._id }, value: created };
      });
      // Two attempts raced and the other committed first: answer with its gemie, run nothing more.
      if (outcome.replayed) return answerReplayedAgent(res, outcome.receipt);
      agent = outcome.value;
    } else {
      agent = await createAgent(getDb(), agentInput);
    }

    if (agent.ownerOxyAccountId === req.user.id) {
      await establishAgentWork(agent._id, req.user.id).catch((err) =>
        log.agents.warn({ err, agentId: agent._id }, 'Work setup will retry'),
      );
    }
    void publishGemieChanged(req.user.id, agent._id, 'created');
    res.status(201).json({ agent: await attachAgentIdentity(withoutInternalAgentBindings(agent)) });
  } catch (error: unknown) {
    if (error instanceof z.ZodError) {
      return res.status(400).json({ error: 'Invalid input', details: error.issues });
    }
    if (error instanceof InvalidCommandIdError) {
      return res.status(400).json({ error: 'Invalid Idempotency-Key' });
    }
    if (error instanceof CommandKeyReuseError) {
      // The same key for a different request: neither run it nor answer it with the other's result.
      return res
        .status(422)
        .json({ error: 'Idempotency-Key was already used for another request' });
    }
    log.agents.error({ err: error }, 'Error creating agent');
    res.status(500).json({ error: 'Failed to create agent' });
  }
});

/** What the agent's empty chat offers to send, replaced whole. */
const startersSchema = z
  .array(
    z
      .object({
        title: z.string().trim().min(1).max(MAX_STARTER_TITLE_LENGTH),
        prompt: z.string().trim().min(1).max(MAX_STARTER_PROMPT_LENGTH),
      })
      .strict(),
  )
  .max(MAX_AGENT_STARTERS);

/**
 * An app id and one of its feature keys, in the catalogue's own spelling
 * (`@oxy.so/contracts` `catalogFeatureSchema`). Whether they name something
 * real is asked of the live catalogue in the handler, not here.
 */
const featureGateSchema = z
  .object({
    app: z.string().trim().min(1).max(255),
    feature: z
      .string()
      .max(128)
      .regex(/^[a-z][a-z0-9_-]*(?:\.[a-z][a-z0-9_-]*)*$/),
  })
  .strict();

/** Alia feature → the app feature that unlocks it, replaced whole. Only Alia's gated features. */
const featureGatesSchema = z
  .object(
    Object.fromEntries(GATED_FEATURES.map((key) => [key, featureGateSchema.optional()])) as Record<
      GatedFeature,
      z.ZodOptional<typeof featureGateSchema>
    >,
  )
  .strict();

/** The app tools active from an agent's first step, replaced whole (`domain/agent-primary-tools.ts`). */
const primaryToolsSchema = z
  .array(z.string().regex(PRIMARY_TOOL_KEY_PATTERN))
  .max(MAX_AGENT_PRIMARY_TOOLS);

/**
 * What `PATCH /agents/:id` accepts.
 *
 * `name` and `color` are who the gemie is, written where that lives
 * (`applyAgentEdit`): a `local` gemie's row (ADR 0036), or an `oxy` gemie's
 * account, at Oxy, as the caller. No `avatar` (the `character` is the look) and no `creditBalance`,
 * which named a column nothing ever spent. `oxyAccountId` is absent too —
 * rebinding an agent to a different account is not an edit, it is a different
 * agent.
 *
 * Every member is optional and `undefined` never reaches the repository, which
 * builds its SET clause from DEFINED keys only: `{ x: undefined }` would be a
 * NULL write.
 */
const updateAgentSchema = z
  .object({
    /** Its name, as for a person. */
    name: z.string().trim().min(1).max(100).optional(),
    /** Its colour: what an account may wear (`lib/agent-color.ts`). */
    color: z.string().refine(isAgentColor, { message: 'Not a colour a gemie may wear' }).optional(),
    /** The agent's look, replaced whole. */
    character: characterSchema.optional(),
    tagline: z.string().min(1).max(200).optional(),
    description: z.string().min(1).max(5000).optional(),
    starters: startersSchema.optional(),
    featureGates: featureGatesSchema.optional(),
    primaryTools: primaryToolsSchema.optional(),
    category: z.string().min(1).max(100).optional(),
    tags: z.array(z.string()).optional(),
    price: z.number().int().nullable().optional(),
    capabilityGrants: capabilityGrantsSchema.optional(),
    isPublished: z.boolean().optional(),
    status: statusSchema.optional(),
    /** Whose computer it works on: `alia` (the default, owner only) or its `own`. */
    computerSource: z.enum(AGENT_COMPUTER_SOURCES).optional(),
    access: accessSchema.optional(),
    systemPrompt: z.string().optional(),
    /** A power level, a `publisher/model` from `GET /catalogue`, or null for `auto`. */
    modelId: z.string().min(1).max(200).nullable().optional(),
    /** Legacy attention value. Null turns attention off. */
    scheduleInterval: z.number().int().min(5).max(1440).nullable().optional(),
    inboxWakesPerHour: z.number().int().min(1).max(MAX_INBOX_WAKES_PER_HOUR).optional(),
    archetype: archetypeSchema.optional(),
    archetypeConfig: z.unknown().optional(),
    skills: z.array(z.string()).optional(),
    knowledge: z.array(z.string()).optional(),
  })
  .strict();

// PATCH /agents/:id - update agent (anyone who may act as the bot account)
router.patch('/:id', authenticateToken, async (req: Request, res: Response) => {
  try {
    if (!req.user?.id || req.accessToken === undefined) {
      return res.status(401).json({ error: 'Unauthorized' });
    }

    const id = String(req.params.id);
    const data = updateAgentSchema.parse(req.body);
    const modelRefusal = await refuseUnknownModel(data.modelId);
    if (modelRefusal) return res.status(400).json(modelRefusal);
    if (data.featureGates !== undefined) {
      let gateRefusal: string | null;
      try {
        gateRefusal = await refuseFeatureGates(data.featureGates);
      } catch (error: unknown) {
        log.agents.warn({ err: error, agentId: id }, 'Could not read the catalogues for a gate');
        return res.status(503).json({
          error: 'The app catalogues could not be read to check the feature gates. Try again.',
        });
      }
      if (gateRefusal !== null) {
        return res.status(400).json({ error: gateRefusal, param: 'featureGates' });
      }
    }
    if (data.primaryTools !== undefined) {
      let toolRefusal: string | null;
      try {
        toolRefusal = await refusePrimaryTools(data.primaryTools);
      } catch (error: unknown) {
        log.agents.warn({ err: error, agentId: id }, 'Could not read the catalogues for a tool');
        return res.status(503).json({
          error: 'The app catalogues could not be read to check the primary tools. Try again.',
        });
      }
      if (toolRefusal !== null) {
        return res.status(400).json({ error: toolRefusal, param: 'primaryTools' });
      }
    }

    const { name, color, ...edit } = data;
    const outcome = await applyAgentEdit({
      agentId: id,
      userId: req.user.id,
      accessToken: req.accessToken,
      edit,
      identity: { name, color },
    });
    if (!outcome.ok) return res.status(outcome.status).json({ error: outcome.error });

    if (
      data.status === 'idle' ||
      data.status === 'offline' ||
      data.scheduleInterval === null ||
      data.isPublished === false
    ) {
      await stopAgentWork(id, true);
    } else if (outcome.agent.ownerOxyAccountId === req.user.id) {
      await establishAgentWork(id, req.user.id);
    }

    if (data.inboxWakesPerHour !== undefined) {
      await recheckInboxWakeBudget(id).catch((err: unknown) =>
        log.agents.warn(
          { err, agentId: id },
          'Could not reschedule an inbox wake after budget edit',
        ),
      );
    }

    // The SAME shape `GET /agents/:id` answers with, child lists attached (`agentAnswer`).
    res.json({ agent: await agentAnswer(outcome.agent) });
  } catch (error: unknown) {
    if (error instanceof z.ZodError) {
      return res.status(400).json({ error: 'Invalid input', details: error.issues });
    }
    log.agents.error({ err: error }, 'Error updating agent');
    res.status(500).json({ error: 'Failed to update agent' });
  }
});

// DELETE /agents/:id - delete agent (anyone who may act as the bot account)
router.delete('/:id', authenticateToken, async (req: Request, res: Response) => {
  try {
    if (!req.user?.id || req.accessToken === undefined) {
      return res.status(401).json({ error: 'Unauthorized' });
    }

    const id = String(req.params.id);
    const loaded = await loadAgentForActor(getDb(), {
      agentId: id,
      oxyUserId: req.user.id,
      accessToken: req.accessToken,
      // A WRITE. Never a cached verdict — see `lib/agent-account.ts`.
      cache: false,
    });
    if (!loaded.ok) return answerRefusal(res, loaded.refusal);

    /**
     * The Oxy `bot` account SURVIVES the agent, and that is the deliberate
     * choice. Alia owns the runtime, not the identity: archiving somebody's
     * account because a row in another service was deleted is a power this
     * service does not have, and the account may hold posts, a follower graph
     * and a credit balance of its own. The owner archives it from Oxy.
     */
    await stopAgentWork(id);
    // Its grants on connected accounts cascade; the accounts stay their people's (ADR 0035).
    // Its own Telegram bot stops answering for it (ADR 0037).
    await releaseGemieTelegramBot(id);
    const deleted = await deleteAgent(getDb(), id);
    if (deleted === 0) {
      return res.status(404).json({ error: 'Agent not found' });
    }
    void publishGemieChanged(req.user.id, id, 'deleted');

    res.json({ success: true });
  } catch (error: unknown) {
    log.agents.error({ err: error }, 'Error deleting agent');
    res.status(500).json({ error: 'Failed to delete agent' });
  }
});

export default router;
