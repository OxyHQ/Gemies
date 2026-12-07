/**
 * External agents (ADR 0030): pair a person's coding-agent CLI with Gemies so it appears as one of
 * their gemies.
 *
 *   POST   /agents/external/pair          the app mints a single-use code + the text to paste
 *   POST   /agents/external/redeem        the daemon trades the code for its agent's credential
 *   GET    /agents/external               the person's external agents, with live presence
 *   DELETE /agents/external/:agentId      revoke: the link dies and the daemon is cut off
 *   PUT    /agents/external/:agentId/consent   a `chatgpt` link's consent to background use (ADR 0047)
 *   PUT    /agents/external/computers/:computerId/egress   route the person's gemies' browser through
 *                                                          that computer, or stop (ADR 0053)
 *   POST   /agents/external/:agentId/approvals/:requestId     answer a CLI's permission question
 *   GET    /agents/external/:agentId/approval-grants          what was allowed for a session
 *   DELETE /agents/external/:agentId/approval-grants/:grantId take one allowance back
 *
 * The code is the authorisation (ADR 0038). The signed-in person mints it, so it is bound to them on
 * our side; `redeem` takes no session at all, because the machine that runs it has none and must
 * not need one. Redeeming returns a credential for THAT agent only, which the daemon presents on
 * `/ws/external-agent` for as long as the agent exists.
 *
 * A paired agent has no Oxy account (ADR 0036): it is a `local` gemie, its name and colour kept on
 * its own row and its owner the person who paired it. A CLI added for a while is not an account.
 */
import { Router, type NextFunction, type Request, type Response } from 'express';
import { randomUUID } from 'node:crypto';
import { avatarCharacterFor } from '@oxy.so/contracts';
import { z } from 'zod';
import { getDb } from '../../db/index.js';
import { createAgent, deleteAgent, findAgentById } from '../../db/agents/agentRepository.js';
import {
  chatgptConsentOf,
  createExternalLink,
  createPairing,
  findExternalLink,
  listExternalLinks,
  openExternalSession,
  recentExternalFolders,
  redeemPairing,
  replaceExternalLinkCredential,
  revokeChatgptLinksOf,
  revokeExternalLink,
  setChatgptConsent,
} from '../../db/agents/externalAgentRepository.js';
import {
  computerIdOf,
  disableComputerEgress,
  enableComputerEgress,
  listComputerEgress,
  egressActive,
} from '../../db/agents/externalEgressRepository.js';
import {
  CHATGPT_CONSENT_VERSION,
  EGRESS_CONSENT_VERSION,
  EXTERNAL_AGENT_CLI_COLORS,
  EXTERNAL_AGENT_CLI_LABELS,
  EXTERNAL_AGENT_CLIS,
  EXTERNAL_APPROVAL_DECISIONS,
  EXTERNAL_APPROVAL_FEEDBACK_MAX,
  EXTERNAL_APPROVAL_OPTION_ID_MAX,
  EXTERNAL_APPROVAL_REQUEST_ID,
  EXTERNAL_CLI_SESSION_ID,
  EXTERNAL_PAIRING_TTL_MS,
  EXTERNAL_SESSION_CWD_MAX,
  type ExternalAgentCli,
  isGemieCli,
} from '../../domain/external-agent.js';
import {
  listApprovalGrants,
  revokeAgentApprovalGrants,
  revokeApprovalGrant,
} from '../../db/agents/externalApprovalRepository.js';
import { authenticateToken } from '../../middleware/auth.js';
import { log } from '../../lib/logger.js';
import { checkWindowLimit } from '../../lib/sliding-window-limiter.js';
import {
  generateExternalAgentCredential,
  hashExternalAgentCredential,
} from '../../lib/external-agents/credential.js';
import { decideExternalApproval } from '../../lib/external-agents/decide-approval.js';
import { buildInvitePrompt, inviteLocaleOf } from '../../lib/external-agents/invite-prompt.js';
import {
  generatePairingCode,
  hashPairingCode,
  isWellFormedPairingCode,
} from '../../lib/external-agents/pairing-code.js';
import {
  answerExternalApproval,
  disconnectExternalAgent,
  ExternalAgentOfflineError,
  externalEgressReadiness,
  isExternalAgentReachable,
  listExternalAgentSessions,
  pushChatgptConsent,
  refreshExternalEgress,
} from '../../lib/external-agents/relay.js';
import { chatgptRelayEnabled } from '../../lib/external-agents/chatgpt-config.js';
import { publishGemieChanged } from '../../lib/realtime/account.js';

const router = Router();
const route =
  (handler: (req: Request, res: Response) => Promise<unknown>) =>
  (req: Request, res: Response, next: NextFunction) => {
    void handler(req, res).catch(next);
  };

const pairSchema = z
  .object({
    locale: z.string().max(35).optional(),
    /** Reconnect this external agent (a new machine, a lost credential) instead of adding one. */
    agentId: z.string().min(1).max(64).optional(),
    /**
     * `chatgpt`: the person's own ChatGPT plan on their computer (ADR 0047), when it is switched on.
     * `network`: a computer connected only to route their gemies' browser through (ADR 0053).
     */
    kind: z.enum(['chatgpt', 'network']).optional(),
  })
  .strict();

/**
 * `cli` is one CLI (what every daemon so far sends); `clis` is every CLI the computer has, so one
 * code pairs the whole machine (ADR 0043). Exactly one of the two.
 */
const redeemSchema = z
  .object({
    code: z.string().min(1).max(64),
    cli: z.enum(EXTERNAL_AGENT_CLIS).optional(),
    clis: z.array(z.enum(EXTERNAL_AGENT_CLIS)).min(1).max(EXTERNAL_AGENT_CLIS.length).optional(),
    hostName: z.string().trim().min(1).max(80),
    /** `chatgpt` only: the consent to background use the person accepted on their computer. */
    consent: z
      .object({ version: z.string().min(1).max(40) })
      .strict()
      .optional(),
  })
  .strict()
  .refine((body) => (body.cli === undefined) !== (body.clis === undefined))
  .refine((body) => body.clis === undefined || new Set(body.clis).size === body.clis.length)
  // ChatGPT and a network-only computer are their own connections (ADR 0047, 0053): never part of a
  // machine of coding CLIs.
  .refine((body) => body.clis === undefined || body.clis.every(isGemieCli))
  .refine((body) => body.consent === undefined || body.cli === 'chatgpt');

/** Five codes a minute per account is far more than a person pairing machines needs. */
const PAIRINGS_PER_MINUTE = 5;
/**
 * Redemptions a minute per address, used or not. A person redeems one code per machine; the limit
 * is there for whoever tries codes, who with ~79 bits per code and a handful live gets nowhere anyway.
 */
const REDEMPTIONS_PER_MINUTE = 10;

async function rateLimited(res: Response, key: string, perMinute: number): Promise<boolean> {
  // A Redis outage degrades to a per-instance limit, never to none: `redeem` is unauthenticated.
  const limit = await checkWindowLimit(key, perMinute, { onUnavailable: 'local' });
  if (limit.allowed) return false;
  res.setHeader('Retry-After', String(limit.resetInSeconds ?? 60));
  res.status(429).json({ error: 'rate_limited' });
  return true;
}

router.post(
  '/external/pair',
  authenticateToken,
  route(async (req, res) => {
    if (!req.user?.id) return res.status(401).json({ error: 'Unauthorized' });
    const parsed = pairSchema.safeParse(req.body ?? {});
    if (!parsed.success) return res.status(400).json({ error: 'invalid_request' });
    const userId = req.user.id;
    const { agentId, kind } = parsed.data;
    // Off means off: no code is minted for a kind that is not switched on (ADR 0047).
    if (kind === 'chatgpt' && (!chatgptRelayEnabled() || agentId !== undefined)) {
      return res.status(404).json({ error: 'Not found' });
    }
    if (kind === 'network' && agentId !== undefined) {
      return res.status(404).json({ error: 'Not found' });
    }
    if (agentId !== undefined) {
      // Only a live external gemie of the caller's can be reconnected; anything else is not found.
      const link = await findExternalLink(getDb(), agentId);
      if (link === undefined || link.ownerOxyUserId !== userId || !isGemieCli(link.cli)) {
        return res.status(404).json({ error: 'Not found' });
      }
    }
    if (await rateLimited(res, `rl:external-pair:${userId}`, PAIRINGS_PER_MINUTE)) return;

    const code = generatePairingCode();
    const expiresAt = new Date(Date.now() + EXTERNAL_PAIRING_TTL_MS);
    await createPairing(getDb(), {
      id: randomUUID(),
      codeHash: hashPairingCode(code),
      ownerOxyUserId: userId,
      expiresAt,
      ...(agentId === undefined ? {} : { agentId }),
    });
    res.status(201).json({
      code,
      expiresAt: expiresAt.toISOString(),
      prompt:
        kind === undefined
          ? buildInvitePrompt({ code, locale: inviteLocaleOf(parsed.data.locale) })
          : `npx -y @gemies/cli@latest connect ${code} --cli ${kind}`,
    });
  }),
);

/** One agent a redemption made or reconnected, and the credential it connects with. */
interface RedeemedAgent {
  readonly agentId: string;
  readonly name: string;
  readonly cli: ExternalAgentCli;
  readonly credentialHash: string;
}

/** What a redemption made: the agents the daemon now serves. */
interface Redemption {
  readonly ownerOxyUserId: string;
  readonly machineId: string;
  readonly agents: readonly RedeemedAgent[];
  readonly reconnected: boolean;
  /** The computer a reconnected gemie was on before. */
  readonly previousComputerId?: string;
}

/**
 * Consumes the code and makes its agents in ONE transaction: a failure after the code is consumed
 * rolls it back, so the person's code still works rather than being burnt on our error. A new
 * connection makes one gemie per CLI, sharing a machine (ADR 0043); a reconnect code replaces one
 * agent's credential, with the first CLI it names.
 */
async function redeem(input: {
  codeHash: string;
  clis: readonly { cli: ExternalAgentCli; credentialHash: string }[];
  hostName: string;
}): Promise<Redemption | null> {
  const { clis, hostName } = input;
  return getDb().transaction(async (tx) => {
    const pairing = await redeemPairing(tx, { codeHash: input.codeHash, now: new Date() });
    if (pairing === null) return null;
    const { ownerOxyUserId } = pairing;
    const machineId = randomUUID();

    if (pairing.agentId !== null) {
      const { cli, credentialHash } = clis[0];
      const previous = await findExternalLink(tx, pairing.agentId);
      const machine = {
        agentId: pairing.agentId,
        ownerOxyUserId,
        cli,
        hostName,
        credentialHash,
        machineId,
      };
      // Revoked since the code was minted: the code reconnects nothing.
      if (!(await replaceExternalLinkCredential(tx, machine))) return null;
      const agent = await findAgentById(tx, pairing.agentId);
      const name =
        agent?.identity.source === 'local'
          ? agent.identity.name
          : `${EXTERNAL_AGENT_CLI_LABELS[cli]} · ${hostName}`;
      return {
        ownerOxyUserId,
        machineId,
        agents: [{ agentId: pairing.agentId, name, cli, credentialHash }],
        reconnected: true,
        ...(previous ? { previousComputerId: computerIdOf(previous) } : {}),
      };
    }

    const agents: RedeemedAgent[] = [];
    for (const { cli, credentialHash } of clis) {
      const label = EXTERNAL_AGENT_CLI_LABELS[cli];
      const name = `${label} · ${hostName}`;
      const agent = await createAgent(tx, {
        identity: { source: 'local', name, color: EXTERNAL_AGENT_CLI_COLORS[cli] },
        // Picked from its name, so the agents of two computers look apart; its owner changes it.
        character: avatarCharacterFor(name),
        ownerOxyAccountId: ownerOxyUserId,
        tagline: `${label} on ${hostName}`,
        description: `${label} running on ${hostName}, connected to Gemies through the Gemies daemon.`,
        authorOxyUserId: ownerOxyUserId,
        category: 'Assistant',
        isPublished: false,
        access: 'private',
      });
      await createExternalLink(tx, {
        agentId: agent._id,
        ownerOxyUserId,
        cli,
        hostName,
        credentialHash,
        machineId,
      });
      agents.push({ agentId: agent._id, name, cli, credentialHash });
    }
    return { ownerOxyUserId, machineId, agents, reconnected: false };
  });
}

/**
 * ChatGPT on the person's computer (ADR 0047): the code makes a link and nothing else. There is no
 * gemie, no agent row: the link is only the credential, the consent and the presence. Connecting
 * again replaces the previous computer. Refused before the code is consumed when the kind is off,
 * or when the consent the daemon asked for is not the wording this Gemies knows.
 */
async function redeemChatgpt(
  res: Response,
  ip: string,
  input: { code: string; hostName: string; consent?: { version: string } },
): Promise<unknown> {
  if (!chatgptRelayEnabled()) return res.status(404).json({ error: 'Not found' });
  if (input.consent === undefined) return res.status(400).json({ error: 'consent_required' });
  if (input.consent.version !== CHATGPT_CONSENT_VERSION) {
    return res.status(400).json({ error: 'consent_version_unsupported' });
  }
  const credential = generateExternalAgentCredential();
  const credentialHash = hashExternalAgentCredential(credential);
  const agentId = randomUUID();
  const now = new Date();
  const made = await getDb().transaction(async (tx) => {
    const pairing = await redeemPairing(tx, {
      codeHash: hashPairingCode(input.code),
      now,
    });
    // A code to reconnect a coding agent is not this.
    if (pairing === null || pairing.agentId !== null) return null;
    const replaced = await revokeChatgptLinksOf(tx, pairing.ownerOxyUserId);
    await createExternalLink(tx, {
      agentId,
      ownerOxyUserId: pairing.ownerOxyUserId,
      cli: 'chatgpt',
      hostName: input.hostName,
      credentialHash,
      consentVersion: CHATGPT_CONSENT_VERSION,
      consentAt: now,
    });
    return { ownerOxyUserId: pairing.ownerOxyUserId, replaced };
  });
  if (made === null) {
    log.general.warn({ ip }, 'ChatGPT connection code refused: unknown, used or expired');
    return res.status(400).json({ error: 'invalid_or_expired_code' });
  }
  for (const previous of made.replaced) disconnectExternalAgent(previous, { reason: 'revoked' });
  log.general.info(
    { agentId, hostName: input.hostName, userId: made.ownerOxyUserId, ip },
    'ChatGPT on a computer connected',
  );
  return res.status(201).json({
    agentId,
    name: EXTERNAL_AGENT_CLI_LABELS.chatgpt,
    cli: 'chatgpt',
    credential,
    ownerUserId: made.ownerOxyUserId,
    consent: { active: true, version: CHATGPT_CONSENT_VERSION },
  });
}

/**
 * A computer connected only to carry its owner's gemies' browser (ADR 0053): a link and nothing else,
 * no gemie and no turns. Pairing it switches nothing on; the person does that in Settings, and the
 * computer allows it itself.
 */
async function redeemNetwork(
  res: Response,
  ip: string,
  input: { code: string; hostName: string },
): Promise<unknown> {
  const credential = generateExternalAgentCredential();
  const agentId = randomUUID();
  const made = await getDb().transaction(async (tx) => {
    const pairing = await redeemPairing(tx, {
      codeHash: hashPairingCode(input.code),
      now: new Date(),
    });
    // A code to reconnect a coding agent is not this.
    if (pairing === null || pairing.agentId !== null) return null;
    await createExternalLink(tx, {
      agentId,
      ownerOxyUserId: pairing.ownerOxyUserId,
      cli: 'network',
      hostName: input.hostName,
      credentialHash: hashExternalAgentCredential(credential),
    });
    return { ownerOxyUserId: pairing.ownerOxyUserId };
  });
  if (made === null) {
    log.general.warn({ ip }, 'Network connection code refused: unknown, used or expired');
    return res.status(400).json({ error: 'invalid_or_expired_code' });
  }
  log.general.info(
    { agentId, hostName: input.hostName, userId: made.ownerOxyUserId, ip },
    'A computer connected for browser routing',
  );
  return res.status(201).json({
    agentId,
    name: EXTERNAL_AGENT_CLI_LABELS.network,
    cli: 'network',
    credential,
    ownerUserId: made.ownerOxyUserId,
  });
}

/**
 * A reconnected gemie is on a different machine until proven otherwise: routing goes off on the
 * computer it left, and its other connections end their tunnels now.
 */
async function switchOffReconnected(ownerOxyUserId: string, computerId: string): Promise<void> {
  await disableComputerEgress(getDb(), {
    ownerOxyUserId,
    computerId,
    reason: 'reconnected',
    now: new Date(),
  });
  refreshComputers(await listExternalLinks(getDb(), ownerOxyUserId), [computerId]);
}

router.post(
  '/external/redeem',
  route(async (req, res) => {
    const ip = req.ip ?? 'unknown';
    if (await rateLimited(res, `rl:external-redeem:${ip}`, REDEMPTIONS_PER_MINUTE)) {
      log.general.warn({ ip }, 'External agent redemption rate limited');
      return;
    }
    const parsed = redeemSchema.safeParse(req.body);
    if (!parsed.success || !isWellFormedPairingCode(parsed.data.code)) {
      return res.status(400).json({ error: 'invalid_request' });
    }
    const { hostName } = parsed.data;
    if (parsed.data.cli === 'chatgpt') {
      return redeemChatgpt(res, ip, {
        code: parsed.data.code,
        hostName,
        ...(parsed.data.consent ? { consent: parsed.data.consent } : {}),
      });
    }
    if (parsed.data.cli === 'network') {
      return redeemNetwork(res, ip, { code: parsed.data.code, hostName });
    }
    const requested = parsed.data.clis ?? (parsed.data.cli === undefined ? [] : [parsed.data.cli]);
    // One credential per agent, shown once; only its hash is stored.
    const credentials = requested.map((cli) => {
      const credential = generateExternalAgentCredential();
      return { cli, credential, credentialHash: hashExternalAgentCredential(credential) };
    });

    const redemption = await redeem({
      codeHash: hashPairingCode(parsed.data.code),
      clis: credentials.map(({ cli, credentialHash }) => ({ cli, credentialHash })),
      hostName,
    });
    if (redemption === null) {
      log.general.warn(
        { ip, clis: requested },
        'External agent code refused: unknown, used or expired',
      );
      return res.status(400).json({ error: 'invalid_or_expired_code' });
    }

    const { ownerOxyUserId, machineId, reconnected } = redemption;
    for (const agent of redemption.agents) {
      // The machine that held the previous credential is cut off now, not when it next reconnects.
      if (reconnected) {
        if (redemption.previousComputerId) {
          await switchOffReconnected(ownerOxyUserId, redemption.previousComputerId);
        }
        disconnectExternalAgent(agent.agentId, {
          reason: 'credential-replaced',
          credentialHash: agent.credentialHash,
        });
      }
      log.general.info(
        {
          agentId: agent.agentId,
          cli: agent.cli,
          hostName,
          userId: ownerOxyUserId,
          ip,
          reconnected,
        },
        reconnected ? 'External agent reconnected' : 'External agent paired',
      );
      // The owner's gemies list shows it on every device (`gemies`, `docs/realtime.mdx`).
      void publishGemieChanged(ownerOxyUserId, agent.agentId, reconnected ? 'updated' : 'created');
    }
    const credentialOf = (cli: ExternalAgentCli) =>
      credentials.find((entry) => entry.cli === cli)?.credential ?? '';
    const agents = redemption.agents.map(({ agentId, name, cli }) => ({
      agentId,
      name,
      cli,
      credential: credentialOf(cli),
    }));
    if (parsed.data.cli !== undefined) {
      // What every daemon before machines reads: one agent, flat.
      return res.status(201).json(agents[0]);
    }
    res.status(201).json({ machineId, agents });
  }),
);

router.get(
  '/external',
  authenticateToken,
  route(async (req, res) => {
    if (!req.user?.id) return res.status(401).json({ error: 'Unauthorized' });
    const enabled = chatgptRelayEnabled();
    const all = await listExternalLinks(getDb(), req.user.id);
    const computers = await listComputers(req.user.id, all);
    const links = all.filter(
      // With ChatGPT switched off its connection does not exist for the person (ADR 0047). A
      // network-only computer is not a gemie: it is listed with the computers (ADR 0053).
      (link) => link.cli !== 'network' && (link.cli !== 'chatgpt' || enabled),
    );
    const agents = await Promise.all(
      links.map(async (link) => {
        const consent = link.cli === 'chatgpt' ? chatgptConsentOf(link) : null;
        return {
          agentId: link.agentId,
          cli: link.cli,
          hostName: link.hostName,
          machineId: link.machineId,
          online: await isExternalAgentReachable(link.agentId),
          createdAt: link.createdAt,
          lastConnectedAt: link.lastConnectedAt,
          ...(link.cli === 'chatgpt'
            ? {
                consent:
                  consent === null
                    ? null
                    : { active: consent.active, version: consent.version, at: consent.at },
              }
            : {}),
        };
      }),
    );
    res.json({
      agents,
      chatgptRelay: { enabled },
      computers,
      egress: { consentVersion: EGRESS_CONSENT_VERSION },
    });
  }),
);

type ExternalLink = Awaited<ReturnType<typeof listExternalLinks>>[number];

/** The person's computers a browser could leave through, and where routing stands on each. */
async function listComputers(ownerOxyUserId: string, links: readonly ExternalLink[]) {
  const grouped = new Map<string, ExternalLink[]>();
  for (const link of links) {
    if (link.cli === 'chatgpt' || link.credentialHash === null) continue;
    const computerId = computerIdOf(link);
    grouped.set(computerId, [...(grouped.get(computerId) ?? []), link]);
  }
  if (grouped.size === 0) return [];
  const rows = new Map(
    (await listComputerEgress(getDb(), ownerOxyUserId)).map((row) => [row.computerId, row]),
  );
  return Promise.all(
    [...grouped].map(async ([computerId, members]) => {
      const states = await Promise.all(
        members.map((link) => externalEgressReadiness(link.agentId)),
      );
      const row = rows.get(computerId);
      const active = egressActive(row);
      return {
        computerId,
        hostName: members[0]?.hostName ?? '',
        /** Connected only for routing: it has no gemie, and is removed as a computer. */
        networkOnly: members.every((link) => link.cli === 'network'),
        agentIds: members.map((link) => link.agentId),
        online: states.some((state) => state.online),
        allowedOnComputer: states.some((state) => state.allowed),
        egress: { active, at: active ? (row?.consentAt ?? null) : null },
      };
    }),
  );
}

/** Every daemon of a computer reads the switch again, and tunnels that may no longer run end. */
function refreshComputers(links: readonly ExternalLink[], computerIds: readonly string[]): void {
  for (const link of links) {
    if (computerIds.includes(computerIdOf(link))) refreshExternalEgress(link.agentId);
  }
}

const egressSchema = z.discriminatedUnion('active', [
  /** Switching on carries the wording of the consent the person just accepted. */
  z.object({ active: z.literal(true), consentVersion: z.string().min(1).max(40) }).strict(),
  z.object({ active: z.literal(false) }).strict(),
]);

/**
 * "Route traffic through this computer" (ADR 0053). Off by default for everybody; switching on takes
 * the consent text's version and switches any other computer of the person off; switching off ends
 * every open tunnel at once. The computer must allow it too (`gemies egress on`).
 */
router.put(
  '/external/computers/:computerId/egress',
  authenticateToken,
  route(async (req, res) => {
    // The person's own session only: an app acting for them never switches this.
    if (!req.user?.id || req.serviceApp) return res.status(401).json({ error: 'Unauthorized' });
    const parsed = egressSchema.safeParse(req.body);
    if (!parsed.success) return res.status(400).json({ error: 'invalid_request' });
    const userId = req.user.id;
    const computerId = String(req.params.computerId);
    const links = await listExternalLinks(getDb(), userId);
    const members = links.filter(
      (link) =>
        link.cli !== 'chatgpt' && link.credentialHash !== null && computerIdOf(link) === computerId,
    );
    if (members.length === 0) return res.status(404).json({ error: 'Not found' });
    const now = new Date();
    let affected = [computerId];
    if (parsed.data.active) {
      if (parsed.data.consentVersion !== EGRESS_CONSENT_VERSION) {
        return res.status(400).json({ error: 'consent_version_unsupported' });
      }
      const switched = await enableComputerEgress(getDb(), {
        ownerOxyUserId: userId,
        computerId,
        now,
      });
      if (!switched) return res.status(404).json({ error: 'Not found' });
      affected = [computerId, ...switched.switchedOff];
    } else {
      await disableComputerEgress(getDb(), {
        ownerOxyUserId: userId,
        computerId,
        reason: 'settings',
        now,
      });
    }
    refreshComputers(links, affected);
    log.general.info(
      { userId, computerId, active: parsed.data.active },
      'Browser routing through a computer changed',
    );
    res.json({ egress: { active: parsed.data.active, at: parsed.data.active ? now : null } });
  }),
);

const sessionSchema = z
  .object({
    /** The conversation the app named before its first message. */
    conversationId: z.string().trim().min(1).max(64),
    /** An absolute path on the agent's computer: `/…`, `~/…`, or a drive (`C:\\…`). */
    cwd: z
      .string()
      .trim()
      .min(1)
      .max(EXTERNAL_SESSION_CWD_MAX)
      .refine((value) => !value.includes('\0') && /^(?:\/|~(?:\/|$)|[A-Za-z]:[\\/])/.test(value)),
    /** A session begun in a terminal this conversation continues (ADR 0043 §4). */
    resumeId: z.string().regex(EXTERNAL_CLI_SESSION_ID).optional(),
  })
  .strict();

/** Opens a session with an external agent: the conversation and the folder it works in (ADR 0043). */
router.post(
  '/external/:agentId/sessions',
  authenticateToken,
  route(async (req, res) => {
    if (!req.user?.id) return res.status(401).json({ error: 'Unauthorized' });
    const parsed = sessionSchema.safeParse(req.body);
    if (!parsed.success) return res.status(400).json({ error: 'invalid_request' });
    const agentId = String(req.params.agentId);
    const link = await findExternalLink(getDb(), agentId);
    if (link === undefined || link.ownerOxyUserId !== req.user.id || !isGemieCli(link.cli)) {
      return res.status(404).json({ error: 'Not found' });
    }
    const session = await openExternalSession(getDb(), {
      conversationId: parsed.data.conversationId,
      agentId,
      ownerOxyUserId: req.user.id,
      cwd: parsed.data.cwd,
      ...(parsed.data.resumeId ? { cliSessionId: parsed.data.resumeId } : {}),
    });
    // A conversation id another agent or person already used is not this caller's to take over.
    if (session.agentId !== agentId || session.ownerOxyUserId !== req.user.id) {
      return res.status(409).json({ error: 'conversation_in_use' });
    }
    res.status(201).json({ conversationId: parsed.data.conversationId, cwd: session.cwd });
  }),
);

/** The folders this agent worked in most recently: what the app offers for a new session. */
router.get(
  '/external/:agentId/folders',
  authenticateToken,
  route(async (req, res) => {
    if (!req.user?.id) return res.status(401).json({ error: 'Unauthorized' });
    const agentId = String(req.params.agentId);
    const link = await findExternalLink(getDb(), agentId);
    if (link === undefined || link.ownerOxyUserId !== req.user.id || !isGemieCli(link.cli)) {
      return res.status(404).json({ error: 'Not found' });
    }
    const folders = await recentExternalFolders(getDb(), {
      agentId,
      ownerOxyUserId: req.user.id,
      limit: 10,
    });
    res.json({ folders });
  }),
);

/**
 * The sessions the agent's CLI already has on its computer, begun in a terminal, in the folders that
 * computer allows: what the app offers to continue (ADR 0043 §4). Asks the daemon live; an offline
 * computer answers 503, not an empty list.
 */
router.get(
  '/external/:agentId/terminal-sessions',
  authenticateToken,
  route(async (req, res) => {
    if (!req.user?.id) return res.status(401).json({ error: 'Unauthorized' });
    const agentId = String(req.params.agentId);
    const link = await findExternalLink(getDb(), agentId);
    if (link === undefined || link.ownerOxyUserId !== req.user.id || !isGemieCli(link.cli)) {
      return res.status(404).json({ error: 'Not found' });
    }
    try {
      res.json(await listExternalAgentSessions(agentId));
    } catch (err: unknown) {
      if (!(err instanceof ExternalAgentOfflineError)) {
        log.general.warn({ err, agentId }, 'Could not list the terminal sessions of an agent');
      }
      res.status(503).json({ error: 'agent_unavailable' });
    }
  }),
);

const approvalSchema = z
  .object({
    decision: z.enum(EXTERNAL_APPROVAL_DECISIONS),
    /** The agent's own option, when the question offered some; passed through as it was given. */
    optionId: z.string().min(1).max(EXTERNAL_APPROVAL_OPTION_ID_MAX).optional(),
    /** Words for the agent, with a denial. */
    feedback: z.string().max(EXTERNAL_APPROVAL_FEEDBACK_MAX).optional(),
  })
  .strict();

/**
 * The person's answer to a permission question the agent's CLI asked in a conversation (ADR 0043
 * §5). Only the question's owner answers, and only with an answer it offered; the same answer sent
 * twice is one answer (204 both times), a different one is refused (409), and a question that is no
 * longer open reads as not found, which the app shows as timed out.
 */
router.post(
  '/external/:agentId/approvals/:requestId',
  authenticateToken,
  route(async (req, res) => {
    if (!req.user?.id) return res.status(401).json({ error: 'Unauthorized' });
    const parsed = approvalSchema.safeParse(req.body);
    const requestId = String(req.params.requestId);
    if (!parsed.success || !EXTERNAL_APPROVAL_REQUEST_ID.test(requestId)) {
      return res.status(400).json({ error: 'invalid_request' });
    }
    const agentId = String(req.params.agentId);
    const link = await findExternalLink(getDb(), agentId);
    if (link === undefined || link.ownerOxyUserId !== req.user.id || !isGemieCli(link.cli)) {
      return res.status(404).json({ error: 'Not found' });
    }
    const outcome = await decideExternalApproval(
      { agentId, requestId, ownerOxyUserId: req.user.id, answer: parsed.data },
      { db: getDb(), reachable: isExternalAgentReachable, answer: answerExternalApproval },
    );
    if (outcome.status === 204) return res.status(204).end();
    if (outcome.status === 404) return res.status(404).json({ error: 'Not found' });
    return res.status(outcome.status).json({ error: outcome.error });
  }),
);

const grantsQuerySchema = z.object({ conversationId: z.string().min(1).max(100) });

/** What the person allowed for the rest of a conversation's session with this agent. */
router.get(
  '/external/:agentId/approval-grants',
  authenticateToken,
  route(async (req, res) => {
    if (!req.user?.id) return res.status(401).json({ error: 'Unauthorized' });
    const query = grantsQuerySchema.safeParse(req.query);
    if (!query.success) return res.status(400).json({ error: 'invalid_request' });
    const agentId = String(req.params.agentId);
    const link = await findExternalLink(getDb(), agentId);
    if (link === undefined || link.ownerOxyUserId !== req.user.id) {
      return res.status(404).json({ error: 'Not found' });
    }
    const grants = await listApprovalGrants(getDb(), {
      agentId,
      ownerOxyUserId: req.user.id,
      conversationId: query.data.conversationId,
      now: new Date(),
    });
    res.json({
      grants: grants.map((g) => ({
        id: g.id,
        tool: g.tool,
        target: g.target,
        createdAt: g.createdAt.toISOString(),
        expiresAt: g.expiresAt.toISOString(),
      })),
    });
  }),
);

/** Takes one session allowance back: the next such question asks again. */
router.delete(
  '/external/:agentId/approval-grants/:grantId',
  authenticateToken,
  route(async (req, res) => {
    if (!req.user?.id) return res.status(401).json({ error: 'Unauthorized' });
    const revoked = await revokeApprovalGrant(getDb(), {
      id: String(req.params.grantId),
      agentId: String(req.params.agentId),
      ownerOxyUserId: req.user.id,
    });
    if (!revoked) return res.status(404).json({ error: 'Not found' });
    res.status(204).end();
  }),
);

const consentSchema = z.object({ active: z.boolean() }).strict();

/**
 * The person turns background use of their ChatGPT on or off (ADR 0047). Off, the daemon is told at
 * once and refuses every ChatGPT turn, and nothing is routed; on, Gemies records the wording they
 * accept now. A person who withdrew consent on their computer re-accepts it there: the daemon
 * keeps refusing until its own consent is active too.
 */
router.put(
  '/external/:agentId/consent',
  authenticateToken,
  route(async (req, res) => {
    if (!req.user?.id) return res.status(401).json({ error: 'Unauthorized' });
    const parsed = consentSchema.safeParse(req.body);
    if (!parsed.success) return res.status(400).json({ error: 'invalid_request' });
    if (!chatgptRelayEnabled()) return res.status(404).json({ error: 'Not found' });
    const agentId = String(req.params.agentId);
    const consent = await setChatgptConsent(getDb(), {
      ownerOxyUserId: req.user.id,
      agentId,
      active: parsed.data.active,
      version: CHATGPT_CONSENT_VERSION,
      now: new Date(),
    });
    if (consent === undefined) return res.status(404).json({ error: 'Not found' });
    pushChatgptConsent(agentId, { active: consent.active, version: consent.version });
    res.json({
      consent: { active: consent.active, version: consent.version, at: consent.at },
    });
  }),
);

router.delete(
  '/external/:agentId',
  authenticateToken,
  route(async (req, res) => {
    if (!req.user?.id) return res.status(401).json({ error: 'Unauthorized' });
    const agentId = String(req.params.agentId);
    const link = await findExternalLink(getDb(), agentId);
    const revoked = await revokeExternalLink(getDb(), req.user.id, agentId);
    if (!revoked) return res.status(404).json({ error: 'Not found' });
    disconnectExternalAgent(agentId, { reason: 'revoked' });
    // A computer with no connection left keeps no routing (ADR 0053).
    if (link && link.cli !== 'chatgpt') {
      const computerId = computerIdOf(link);
      const remaining = await listExternalLinks(getDb(), req.user.id);
      if (
        !remaining.some((other) => other.cli !== 'chatgpt' && computerIdOf(other) === computerId)
      ) {
        await disableComputerEgress(getDb(), {
          ownerOxyUserId: req.user.id,
          computerId,
          reason: 'removed',
          now: new Date(),
        });
      }
    }
    // A ChatGPT or network-only connection has no agent row to delete (ADR 0047, 0053).
    if (link && !isGemieCli(link.cli)) return res.status(204).end();
    // What it was allowed for a session ends with it.
    await revokeAgentApprovalGrants(getDb(), agentId).catch((err: unknown) => {
      log.general.error({ err, agentId }, 'Could not end the session allowances of a revoked link');
    });
    // The agent goes too: without its link it would answer as an ordinary agent, with Alia's model.
    // It has no Oxy account to leave behind (ADR 0036).
    await deleteAgent(getDb(), agentId).catch((err: unknown) => {
      log.general.error({ err, agentId }, 'Could not delete the agent of a revoked external link');
    });
    void publishGemieChanged(req.user.id, agentId, 'deleted');
    res.status(204).end();
  }),
);

export default router;
