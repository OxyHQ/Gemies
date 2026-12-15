/**
 * External-agent relay (ADR 0030) — the WebSocket a person's daemon (`gemies connect`) holds open so
 * the agent it serves can be asked to take a turn.
 *
 * A client lends Gemies an AGENT and the server hands it TURNS. A turn is one `turn` frame down
 * and `delta`* + `end` (or `error`) frames back.
 *
 * A routed browser's traffic (ADR 0053) shares this socket as binary frames, one channel per browser
 * session (`egress-carrier.ts`); the instance holding the socket is the one that dials GemiesOS.
 *
 * ## More than one instance
 *
 * The socket lives in the process that accepted it, but a turn can start on any instance. With Redis
 * (`cluster.ts`) the instance holding the socket announces the agent and answers commands published
 * for it; an instance without the socket publishes the turn and relays the events back. Without
 * Redis only the local socket can answer, which is right for one instance.
 */

import { randomUUID } from 'node:crypto';
import type http from 'node:http';
import { isIP } from 'node:net';
import { egressSessionSchema } from '@gemies/os-protocol';
import { WebSocket, WebSocketServer } from 'ws';
import { getDb } from '../../db/index.js';
import {
  chatgptConsentOf,
  findExternalLink,
  markExternalLinkConnected,
  setChatgptConsent,
} from '../../db/agents/externalAgentRepository.js';
import { insertExternalCheckpoint } from '../../db/agents/externalCheckpointRepository.js';
import { computerIdOf } from '../../db/agents/externalEgressRepository.js';
import {
  CHATGPT_CONSENT_VERSION,
  CHATGPT_ERROR_CODES,
  CHATGPT_TURN_ORIGIN,
  CHATGPT_TURN_TIMEOUT_MS,
  type ChatgptConsentState,
  EXTERNAL_APPROVAL_REQUEST_ID,
  EXTERNAL_APPROVAL_SUMMARY_MAX,
  EXTERNAL_CLI_SESSION_ID,
  EXTERNAL_OUTPUT_FRAME_CHARS,
  EXTERNAL_ROOTS_MAX,
  EXTERNAL_SESSION_CWD_MAX,
  EXTERNAL_TERMINAL_SESSIONS_MAX,
  EXTERNAL_TURN_TIMEOUT_MS,
  type ChatTurn,
  type ExternalActivity,
  type ExternalApprovalAnswer,
  type ExternalApprovalEvent,
  type ExternalComputerListing,
  type TerminalSessionInfo,
  type DaemonFrame,
  type ServerFrame,
  EXTERNAL_CHECKPOINT_ID,
  EXTERNAL_REVERT_REFUSALS,
  type ExternalCheckpoint,
  type ExternalRevertRefusal,
  type ExternalRevertRequest,
  type ExternalRevertResult,
} from '../../domain/external-agent.js';
import { log } from '../logger.js';
import { sanitizeAnswer, sanitizeApprovalOptions } from './approvals.js';
import { signalAccount } from '../realtime/publish.js';
import { authenticateSocketToken } from '../socket-session-auth.js';
import { chatgptRelayEnabled } from './chatgpt-config.js';
import {
  EGRESS_UNAVAILABLE_CODES,
  type EgressAttach,
  EgressCarrier,
  type EgressDependencies,
  egressDependencies,
  EgressUnavailableError,
  type EgressUnavailableCode,
} from './egress-carrier.js';
import { EgressBudget } from './egress-tunnel.js';
import { externalAgentCredentialMatches } from './credential.js';
import { sanitizeFileChanges } from './file-changes.js';
import type { WebSocketRoute } from '../websocket-upgrades.js';
import { CMD_PREFIX, EVT_PREFIX, getClusterBus, type ClusterBus } from './cluster.js';

const EXTERNAL_AGENT_RELAY_PATH = '/ws/external-agent';

const AUTH_TIMEOUT_MS = 5_000;
/** The ALB (60 s) and Cloudflare (100 s) cut a silent connection; a ping every 25 s keeps it open. */
const HEARTBEAT_INTERVAL_MS = 25_000;
/** How long an instance waits for the one that holds the socket to take a turn it published. */
const REMOTE_ACK_TIMEOUT_MS = 4_000;
/** What this Gemies tells a daemon it can carry, beyond the first protocol (ADR 0043 §5, 0052). */
const SERVER_FEATURES = ['approvals', 'checkpoints', 'egress'];
/** How long an instance waits for the holder to open a tunnel: the host may have to wake. */
const EGRESS_ATTACH_TIMEOUT_MS = 100_000;
/** How long a daemon has to put a folder back; inside the 60 s a request can wait. */
const REVERT_TIMEOUT_MS = 45_000;
/** The most turns a connection remembers sending, for the checkpoints that name them. */
const SENT_TURNS_MAX = 100;
/** The most paths a daemon's answer to a revert carries. */
const REVERT_PATHS_MAX = 100;
/** How long a daemon has to list the sessions its CLI has on disk. */
const LIST_SESSIONS_TIMEOUT_MS = 10_000;

/** What a ChatGPT turn carries instead of a task (ADR 0047): Gemies' prompt and the conversation. */
export interface ChatgptTurnPayload {
  /** The Oxy account of the link's owner: the daemon refuses a turn that is for anyone else. */
  userId: string;
  instructions?: string;
  input: readonly ChatTurn[];
}

export interface ExternalTurnInput {
  agentId: string;
  task: string;
  history: readonly ChatTurn[];
  /** Set for a `chatgpt` link's turn, and only for it (ADR 0047). */
  chatgpt?: ChatgptTurnPayload;
  /** The conversation this turn continues; lets the daemon resume the CLI's own session. */
  threadKey?: string;
  /** The folder the conversation's session works in (ADR 0043). */
  cwd?: string;
  /** The terminal session this conversation continues (ADR 0043 §4). */
  resumeId?: string;
  onDelta?: (text: string) => void;
  /** Called as the CLI starts and finishes each tool it uses (ADR 0043 §5). */
  onActivity?: (activity: ExternalActivity) => void;
  /** Called when the CLI asks the person for permission, and when that question closes. */
  onApproval?: (event: ExternalApprovalEvent) => void;
  /** Called with what a write turn changed, before it ends (ADR 0052). */
  onCheckpoint?: (checkpoint: ExternalCheckpoint) => void;
  timeoutMs?: number;
  signal?: AbortSignal;
}

/** The agent has no daemon connected, or the daemon went away mid-turn. */
export class ExternalAgentOfflineError extends Error {
  constructor(message = 'The external agent is not connected') {
    super(message);
    this.name = 'ExternalAgentOfflineError';
  }
}

/** A ChatGPT daemon refused or failed a turn (ADR 0047); `code` says why. */
export class ChatgptTurnError extends Error {
  constructor(
    message: string,
    readonly code: string,
  ) {
    super(message);
    this.name = 'ChatgptTurnError';
  }
}

interface Connection {
  readonly ws: WebSocket;
  /** Which kind of connection this socket serves: a `chatgpt` link takes ChatGPT turns and nothing else. */
  readonly cli: string;
  /** The credential this socket was opened with; null on the retired Oxy-session lane. */
  readonly credentialHash: string | null;
  /** The account that owns the link: who hears this agent come online and go offline. */
  readonly ownerOxyUserId: string;
  /**
   * The conversation turns this socket was sent, by turn id. A checkpoint is kept only for one of
   * them, so a daemon says what changed and never which conversation it changed it in. A stopped
   * turn stays: its checkpoint arrives after nothing waits for it.
   */
  readonly sentTurns: Map<string, { conversationId: string; cwd?: string }>;
  /** What this socket carries of its owner's browser (ADR 0053); a `chatgpt` link carries none. */
  readonly egress: EgressCarrier | null;
}

/** Where the presence of "this computer allows routing" is kept, beside the connection's own. */
const egressPresenceKey = (agentId: string) => `egress:${agentId}`;

/** Whether a connected daemon could carry its person's browser right now. */
export interface EgressReadiness {
  online: boolean;
  /** The computer's own consent is on. */
  allowed: boolean;
}

interface PendingTurn {
  readonly agentId: string;
  readonly onDelta?: (text: string) => void;
  readonly onActivity?: (activity: ExternalActivity) => void;
  readonly onApproval?: (event: ExternalApprovalEvent) => void;
  readonly onCheckpoint?: (checkpoint: ExternalCheckpoint) => void;
  /** The folder the turn works in, when the app named one: paths in its edits are shown relative to it. */
  readonly cwd?: string;
  readonly resolve: (result: { response: string }) => void;
  readonly reject: (error: Error) => void;
  readonly timer: NodeJS.Timeout;
  /** Detaches the turn's abort listener, so a long-lived signal does not collect one per turn. */
  stopWatching: () => void;
  text: string;
}

/** The part of a final answer the deltas did not already carry (they are a prefix of it). */
function unstreamedTail(streamed: string, final: string): string {
  return final.length > streamed.length && final.startsWith(streamed)
    ? final.slice(streamed.length)
    : '';
}

/** What the instance holding the socket tells the one that asked. */
type TurnEvent =
  | { type: 'ack' }
  | { type: 'delta'; text: string }
  | { type: 'activity'; activity: ExternalActivity }
  | { type: 'approval'; event: ExternalApprovalEvent }
  | { type: 'checkpoint'; checkpoint: ExternalCheckpoint }
  | { type: 'reverted'; result: ExternalRevertResult }
  | { type: 'end'; text: string }
  | { type: 'error'; message: string; offline?: boolean; code?: string }
  | { type: 'egress-attached' }
  | { type: 'sessions'; sessions: TerminalSessionInfo[]; roots: string[] };

type Command =
  | {
      kind: 'turn';
      turnId: string;
      task: string;
      history: readonly ChatTurn[];
      threadKey?: string;
      cwd?: string;
      resumeId?: string;
      chatgpt?: ChatgptTurnPayload;
      timeoutMs?: number;
    }
  | { kind: 'list-sessions'; requestId: string }
  | { kind: 'revert'; requestId: string; request: ExternalRevertRequest }
  | ({ kind: 'consent' } & ChatgptConsentState)
  | ({ kind: 'egress-attach'; requestId: string } & EgressAttach)
  /** The person's switch changed in Settings: read it again. */
  | { kind: 'egress-refresh' }
  | { kind: 'approval'; requestId: string; answer: ExternalApprovalAnswer }
  | { kind: 'cancel'; turnId: string }
  /** The link was revoked, or its credential replaced, on another instance: drop the socket held here. */
  | { kind: 'revoke' }
  | { kind: 'credential-replaced'; credentialHash: string };

/**
 * Why a daemon is cut off. `revoked`: the agent is gone, and the daemon is told so it forgets it.
 * `credential-replaced`: the agent was reconnected, so a socket opened with any other credential than
 * `credentialHash` is closed; its daemon learns why when it reconnects (`invalid_credential`). The
 * hash names the survivor, so the new daemon is never the one dropped, whichever arrives first.
 */
export type Disconnect =
  { reason: 'revoked' } | { reason: 'credential-replaced'; credentialHash: string };

export interface ExternalAgentRelay {
  readonly route: WebSocketRoute;
  /** Runs one turn on whichever instance holds the agent's socket. */
  runTurn(input: ExternalTurnInput): Promise<{ response: string }>;
  /** The person's answer to a permission question, to the daemon that asked, wherever it is connected. */
  answerApproval(agentId: string, requestId: string, answer: ExternalApprovalAnswer): void;
  /** The sessions the agent's CLI has on its computer, wherever the daemon is connected. */
  listSessions(agentId: string): Promise<ExternalComputerListing>;
  /** Asks the agent's computer to put a folder back, wherever the daemon is connected (ADR 0052). */
  revert(agentId: string, request: ExternalRevertRequest): Promise<ExternalRevertResult>;
  /** True when it is connected to any instance. */
  isReachable(agentId: string): Promise<boolean>;
  /** Tells a `chatgpt` daemon its consent changed in Settings, wherever it is connected. */
  pushConsent(agentId: string, consent: ChatgptConsentState): void;
  /** Whether the daemon is connected anywhere, and allows routing on its computer (ADR 0053). */
  egressReadiness(agentId: string): Promise<EgressReadiness>;
  /** Opens a tunnel for one browser session over the daemon's socket, wherever it is connected. */
  attachEgress(agentId: string, input: EgressAttach): Promise<void>;
  /** The person's switch changed: tells the daemon, and ends tunnels that may no longer run. */
  refreshEgress(agentId: string): void;
  disconnect(agentId: string, why: Disconnect): void;
  shutdown(): void;
}

/**
 * What a daemon says its CLI has. It is the person's own computer, but the answer is data from the
 * wire: every entry is checked, the rest dropped, and the list capped, before anything reads it.
 */
/** A permission question or its closing, from the wire: checked and shortened before anyone reads it. */
export function sanitizeApproval(frame: {
  type: 'approval-request' | 'approval-resolved';
  [key: string]: unknown;
}): ExternalApprovalEvent | null {
  const { requestId } = frame;
  if (typeof requestId !== 'string' || !EXTERNAL_APPROVAL_REQUEST_ID.test(requestId)) return null;
  if (frame.type === 'approval-resolved') {
    const { decision } = frame;
    return decision === 'allow' || decision === 'deny' || decision === 'expired'
      ? { kind: 'resolved', requestId, decision }
      : null;
  }
  const { tool, summary, expiresAt } = frame;
  if (typeof tool !== 'string' || tool === '') return null;
  if (typeof expiresAt !== 'string' || Number.isNaN(Date.parse(expiresAt))) return null;
  const options = sanitizeApprovalOptions(frame.options);
  return {
    kind: 'request',
    requestId,
    tool: tool.slice(0, 120),
    ...(typeof summary === 'string' && summary !== ''
      ? { summary: summary.slice(0, EXTERNAL_APPROVAL_SUMMARY_MAX) }
      : {}),
    expiresAt: new Date(expiresAt).toISOString(),
    ...(options ? { options } : {}),
  };
}

/**
 * A write turn's checkpoint as a daemon reported it, read defensively. A claim that is missing
 * counts against reverting: shared unless it says not, rewindable only when it says so.
 */
export function sanitizeCheckpoint(
  raw: unknown,
  options: { cwd?: string } = {},
): ExternalCheckpoint | null {
  if (raw === null || typeof raw !== 'object') return null;
  const { id, files, shared, rewindable } = raw as Record<string, unknown>;
  if (typeof id !== 'string' || !EXTERNAL_CHECKPOINT_ID.test(id)) return null;
  const changes = sanitizeFileChanges(raw, options);
  if (!changes) return null;
  return {
    id,
    changes,
    files:
      typeof files === 'number' && Number.isInteger(files) && files > changes.length
        ? Math.min(files, 1_000_000)
        : changes.length,
    shared: shared !== false,
    rewindable: rewindable === true,
  };
}

/** A daemon's answer to a revert, read defensively. */
export function sanitizeRevertResult(raw: unknown): ExternalRevertResult {
  const { ok, reason, paths } = (raw ?? {}) as Record<string, unknown>;
  const named = Array.isArray(paths)
    ? paths
        .filter((p): p is string => typeof p === 'string' && p !== '' && p.length <= 1024)
        .slice(0, REVERT_PATHS_MAX)
    : [];
  if (ok === true) return { ok: true, paths: named };
  const known = (EXTERNAL_REVERT_REFUSALS as readonly unknown[]).includes(reason);
  return {
    ok: false,
    reason: known ? (reason as ExternalRevertRefusal) : 'failed',
    ...(named.length > 0 ? { paths: named } : {}),
  };
}

/**
 * One activity as a daemon reported it, read defensively. The files an edit changed
 * (`file-changes.ts`) ride on the call that finishes: a call still running has no final patch.
 */
export function sanitizeActivity(
  raw: unknown,
  options: { cwd?: string } = {},
): ExternalActivity | null {
  if (raw === null || typeof raw !== 'object') return null;
  const { id, tool, summary, status } = raw as Record<string, unknown>;
  if (typeof id !== 'string' || id === '' || id.length > 100) return null;
  if (typeof tool !== 'string' || tool === '') return null;
  if (status !== 'running' && status !== 'done' && status !== 'error') return null;
  const changes = status === 'running' ? undefined : sanitizeFileChanges(raw, options);
  const { outputDelta, output, exitCode } = raw as Record<string, unknown>;
  return {
    id,
    tool: tool.slice(0, 80),
    ...(typeof summary === 'string' && summary !== '' ? { summary: summary.slice(0, 200) } : {}),
    status,
    ...(changes ? { changes } : {}),
    ...(typeof outputDelta === 'string' && outputDelta !== ''
      ? { outputDelta: outputDelta.slice(-EXTERNAL_OUTPUT_FRAME_CHARS) }
      : {}),
    ...(typeof output === 'string' && output !== ''
      ? { output: output.slice(-EXTERNAL_OUTPUT_FRAME_CHARS) }
      : {}),
    ...(typeof exitCode === 'number' && Number.isInteger(exitCode) ? { exitCode } : {}),
  };
}

/** The folders a daemon says it allows: absolute-looking, bounded, once each. */
export function sanitizeRoots(raw: unknown): string[] {
  if (!Array.isArray(raw)) return [];
  const out = new Set<string>();
  for (const entry of raw) {
    if (out.size >= EXTERNAL_ROOTS_MAX) break;
    if (typeof entry !== 'string' || entry === '' || entry.length > EXTERNAL_SESSION_CWD_MAX)
      continue;
    if (entry.includes('\0') || !/^(?:\/|~(?:\/|$)|[A-Za-z]:[\\/])/.test(entry)) continue;
    out.add(entry);
  }
  return [...out];
}

export function sanitizeTerminalSessions(raw: unknown): TerminalSessionInfo[] {
  if (!Array.isArray(raw)) return [];
  const out: TerminalSessionInfo[] = [];
  for (const entry of raw) {
    if (out.length >= EXTERNAL_TERMINAL_SESSIONS_MAX) break;
    if (entry === null || typeof entry !== 'object') continue;
    const { id, cwd, title, updatedAt } = entry as Record<string, unknown>;
    if (typeof id !== 'string' || !EXTERNAL_CLI_SESSION_ID.test(id)) continue;
    if (typeof cwd !== 'string' || cwd === '' || cwd.length > EXTERNAL_SESSION_CWD_MAX) continue;
    if (cwd.includes('\0')) continue;
    out.push({
      id,
      cwd,
      title: typeof title === 'string' ? title.slice(0, 200) : id.slice(0, 8),
      updatedAt: typeof updatedAt === 'number' && Number.isFinite(updatedAt) ? updatedAt : 0,
    });
  }
  return out;
}

function parseFrame(data: WebSocket.RawData): DaemonFrame | null {
  try {
    const parsed: unknown = JSON.parse(data.toString());
    if (parsed === null || typeof parsed !== 'object') return null;
    const type = (parsed as { type?: unknown }).type;
    return typeof type === 'string' ? (parsed as DaemonFrame) : null;
  } catch {
    return null;
  }
}

function send(ws: WebSocket, frame: ServerFrame): void {
  if (ws.readyState === WebSocket.OPEN) ws.send(JSON.stringify(frame));
}

export function createExternalAgentRelay(
  options: {
    observe?: (socket: WebSocket, headers: http.IncomingHttpHeaders) => void;
    heartbeatIntervalMs?: number;
    authTimeoutMs?: number;
    remoteAckTimeoutMs?: number;
    /** `null` for one instance; defaults to the process's Redis bus. */
    bus?: ClusterBus | null;
    /** Where a turn's checkpoint is kept; defaults to the database. */
    recordCheckpoint?: typeof insertExternalCheckpoint;
    /** What routing reads, records and dials; defaults to the database and GemiesOS. */
    egress?: EgressDependencies;
  } = {},
): ExternalAgentRelay {
  const heartbeatIntervalMs = options.heartbeatIntervalMs ?? HEARTBEAT_INTERVAL_MS;
  const authTimeoutMs = options.authTimeoutMs ?? AUTH_TIMEOUT_MS;
  const remoteAckTimeoutMs = options.remoteAckTimeoutMs ?? REMOTE_ACK_TIMEOUT_MS;
  const bus = options.bus === undefined ? getClusterBus() : options.bus;
  const recordCheckpoint = options.recordCheckpoint ?? insertExternalCheckpoint;

  const egressDeps = options.egress ?? egressDependencies;
  /** One allowance per computer, however often its daemon reconnects. */
  const egressBudgets = new Map<string, EgressBudget>();

  const server = new WebSocketServer({ noServer: true });
  /** Where each socket's upgrade came from, for the address its daemon must never dial. */
  const peerAddresses = new WeakMap<WebSocket, string>();
  const connections = new Map<string, Connection>();
  const pendingTurns = new Map<string, PendingTurn>();
  const pendingLists = new Map<
    string,
    {
      agentId: string;
      resolve: (listing: ExternalComputerListing) => void;
      reject: (error: Error) => void;
      timer: NodeJS.Timeout;
    }
  >();
  const pendingReverts = new Map<
    string,
    {
      agentId: string;
      resolve: (result: ExternalRevertResult) => void;
      reject: (error: Error) => void;
      timer: NodeJS.Timeout;
    }
  >();
  /** Turns a REMOTE instance asked this one to run, so a `cancel` can reach them. */
  const remoteTurns = new Map<string, AbortController>();
  let stopCommands: (() => void) | null = null;
  let stopped = false;

  const publishEvent = (turnId: string, event: TurnEvent): void => {
    if (!bus) return;
    bus.publish(`${EVT_PREFIX}${turnId}`, JSON.stringify(event)).catch((err: unknown) => {
      log.general.warn({ err, turnId }, 'Could not publish an external agent event');
    });
  };

  const publishCommand = (agentId: string, command: Command): void => {
    bus?.publish(`${CMD_PREFIX}${agentId}`, JSON.stringify(command)).catch((err: unknown) => {
      log.general.warn(
        { err, agentId, command: command.kind },
        'Could not publish an external agent command',
      );
    });
  };

  /** Presence is a TTL'd hint, so a failed write is not retried, but it is never silent. */
  const presenceFailed =
    (presenceKey: string, action: 'set' | 'clear') =>
    (err: unknown): void => {
      log.general.warn({ err, presenceKey, action }, 'Could not update external agent presence');
    };

  const announce = (agentId: string): void => {
    bus?.setPresence(agentId).catch((err: unknown) => {
      log.general.warn({ err, agentId }, 'Could not announce an external agent');
    });
  };

  // ---- local turns -------------------------------------------------------------------------

  const settle = (turnId: string, pending: PendingTurn): void => {
    clearTimeout(pending.timer);
    pending.stopWatching();
    pendingTurns.delete(turnId);
  };

  const failListsOf = (agentId: string, error: Error): void => {
    for (const [requestId, pending] of pendingLists) {
      if (pending.agentId !== agentId) continue;
      clearTimeout(pending.timer);
      pendingLists.delete(requestId);
      pending.reject(error);
    }
  };

  const failRevertsOf = (agentId: string, error: Error): void => {
    for (const [requestId, pending] of pendingReverts) {
      if (pending.agentId !== agentId) continue;
      clearTimeout(pending.timer);
      pendingReverts.delete(requestId);
      pending.reject(error);
    }
  };

  const revertLocal = (
    agentId: string,
    request: ExternalRevertRequest,
  ): Promise<ExternalRevertResult> =>
    new Promise((resolve, reject) => {
      const connection = connections.get(agentId);
      if (!connection || connection.ws.readyState !== WebSocket.OPEN) {
        reject(new ExternalAgentOfflineError());
        return;
      }
      const requestId = randomUUID();
      const timer = setTimeout(() => {
        pendingReverts.delete(requestId);
        reject(new Error('The external agent did not answer the revert in time'));
      }, REVERT_TIMEOUT_MS);
      pendingReverts.set(requestId, { agentId, resolve, reject, timer });
      send(connection.ws, { type: 'revert', requestId, ...request });
    });

  const listLocalSessions = (agentId: string): Promise<ExternalComputerListing> =>
    new Promise((resolve, reject) => {
      const connection = connections.get(agentId);
      if (!connection || connection.ws.readyState !== WebSocket.OPEN) {
        reject(new ExternalAgentOfflineError());
        return;
      }
      const requestId = randomUUID();
      const timer = setTimeout(() => {
        pendingLists.delete(requestId);
        reject(new Error('The external agent did not list its sessions in time'));
      }, LIST_SESSIONS_TIMEOUT_MS);
      pendingLists.set(requestId, { agentId, resolve, reject, timer });
      send(connection.ws, { type: 'list-sessions', requestId });
    });

  const failTurnsOf = (agentId: string, error: Error): void => {
    failListsOf(agentId, error);
    failRevertsOf(agentId, error);
    for (const [turnId, pending] of pendingTurns) {
      if (pending.agentId !== agentId) continue;
      settle(turnId, pending);
      pending.reject(error);
    }
  };

  const ownedPending = (agentId: string, turnId: unknown): PendingTurn | undefined => {
    if (typeof turnId !== 'string') return undefined;
    const pending = pendingTurns.get(turnId);
    return pending?.agentId === agentId ? pending : undefined;
  };

  const runLocalTurn = (input: ExternalTurnInput): Promise<{ response: string }> =>
    new Promise((resolve, reject) => {
      const connection = connections.get(input.agentId);
      if (!connection || connection.ws.readyState !== WebSocket.OPEN) {
        reject(new ExternalAgentOfflineError());
        return;
      }
      if (input.signal?.aborted) {
        reject(new Error('Aborted'));
        return;
      }
      // A `chatgpt` link takes ChatGPT turns and no other; a coding agent never takes one (ADR 0047).
      if (
        connection.cli === 'network' ||
        (connection.cli === 'chatgpt') !== (input.chatgpt !== undefined)
      ) {
        reject(new Error('That connection does not take this kind of turn'));
        return;
      }

      const turnId = randomUUID();
      const timeoutMs =
        input.timeoutMs ??
        (input.chatgpt === undefined ? EXTERNAL_TURN_TIMEOUT_MS : CHATGPT_TURN_TIMEOUT_MS);
      const timer = setTimeout(() => {
        const pending = pendingTurns.get(turnId);
        if (!pending) return;
        settle(turnId, pending);
        send(connection.ws, { type: 'cancel', turnId });
        pending.reject(new Error(`The external agent did not answer within ${timeoutMs / 1000}s`));
      }, timeoutMs);

      const onAbort = (): void => {
        const live = pendingTurns.get(turnId);
        if (!live) return;
        settle(turnId, live);
        send(connection.ws, { type: 'cancel', turnId });
        live.reject(new Error('Aborted'));
      };
      input.signal?.addEventListener('abort', onAbort, { once: true });

      pendingTurns.set(turnId, {
        agentId: input.agentId,
        ...(input.onDelta ? { onDelta: input.onDelta } : {}),
        ...(input.onActivity ? { onActivity: input.onActivity } : {}),
        ...(input.onApproval ? { onApproval: input.onApproval } : {}),
        ...(input.onCheckpoint ? { onCheckpoint: input.onCheckpoint } : {}),
        ...(input.cwd ? { cwd: input.cwd } : {}),
        resolve,
        reject,
        timer,
        stopWatching: () => input.signal?.removeEventListener('abort', onAbort),
        text: '',
      });

      if (input.chatgpt) {
        send(connection.ws, {
          type: 'chatgpt-turn',
          turnId,
          origin: CHATGPT_TURN_ORIGIN,
          userId: input.chatgpt.userId,
          ...(input.chatgpt.instructions ? { instructions: input.chatgpt.instructions } : {}),
          input: input.chatgpt.input,
        });
        return;
      }
      if (input.threadKey) {
        connection.sentTurns.set(turnId, {
          conversationId: input.threadKey,
          ...(input.cwd ? { cwd: input.cwd } : {}),
        });
        const oldest = connection.sentTurns.keys().next().value;
        if (connection.sentTurns.size > SENT_TURNS_MAX && oldest !== undefined) {
          connection.sentTurns.delete(oldest);
        }
      }
      send(connection.ws, {
        type: 'turn',
        turnId,
        task: input.task,
        history: input.history,
        ...(input.threadKey ? { threadKey: input.threadKey } : {}),
        ...(input.cwd ? { cwd: input.cwd } : {}),
        ...(input.resumeId ? { resumeId: input.resumeId } : {}),
      });
    });

  const disconnectLocal = (agentId: string, why: Disconnect): void => {
    const connection = connections.get(agentId);
    if (!connection) return;
    if (why.reason === 'revoked') {
      send(connection.ws, { type: 'revoked' });
      connection.ws.close(4004, 'Revoked');
    } else {
      if (connection.credentialHash === why.credentialHash) return;
      connection.ws.close(4003, 'Credential replaced');
    }
    connections.delete(agentId);
    connection.egress?.close();
    bus?.clearPresence(agentId).catch(presenceFailed(agentId, 'clear'));
    bus
      ?.clearPresence(egressPresenceKey(agentId))
      .catch(presenceFailed(egressPresenceKey(agentId), 'clear'));
    failTurnsOf(agentId, new ExternalAgentOfflineError('The external agent was disconnected'));
  };

  const refreshCarrier = (agentId: string, carrier: EgressCarrier): void => {
    carrier.refresh().catch((err: unknown) => {
      log.general.warn({ err, agentId }, 'Could not read whether a computer carries a browser');
    });
  };

  // ---- turns another instance asked for ---------------------------------------------------------

  const onCommand = (channel: string, payload: string): void => {
    const agentId = channel.slice(CMD_PREFIX.length);
    const connection = connections.get(agentId);
    // Not ours: the instance that holds the socket answers.
    if (!connection || connection.ws.readyState !== WebSocket.OPEN) return;
    let command: Command;
    try {
      command = JSON.parse(payload) as Command;
    } catch {
      return;
    }
    if (command.kind === 'revoke') {
      disconnectLocal(agentId, { reason: 'revoked' });
      return;
    }
    if (command.kind === 'credential-replaced') {
      disconnectLocal(agentId, {
        reason: 'credential-replaced',
        credentialHash: command.credentialHash,
      });
      return;
    }
    if (command.kind === 'consent') {
      if (typeof command.active === 'boolean' && typeof command.version === 'string') {
        send(connection.ws, { type: 'consent', active: command.active, version: command.version });
      }
      return;
    }
    if (command.kind === 'egress-refresh') {
      if (connection.egress) refreshCarrier(agentId, connection.egress);
      return;
    }
    if (command.kind === 'egress-attach' && typeof command.requestId === 'string') {
      const { requestId, userId, actorId } = command;
      const session = egressSessionSchema.safeParse(command.session);
      const carrier = connection.egress;
      if (!carrier || !session.success) {
        publishEvent(requestId, { type: 'error', message: 'Not routable', code: 'failed' });
        return;
      }
      carrier
        .attach({ userId, actorId, session: session.data })
        .then(() => publishEvent(requestId, { type: 'egress-attached' }))
        .catch((err: unknown) =>
          publishEvent(requestId, {
            type: 'error',
            message: err instanceof Error ? err.message : 'The route failed',
            code: err instanceof EgressUnavailableError ? err.code : 'failed',
          }),
        );
      return;
    }
    if (command.kind === 'list-sessions' && typeof command.requestId === 'string') {
      const { requestId } = command;
      listLocalSessions(agentId)
        .then(({ sessions, roots }) =>
          publishEvent(requestId, { type: 'sessions', sessions, roots }),
        )
        .catch((err: unknown) =>
          publishEvent(requestId, {
            type: 'error',
            message: err instanceof Error ? err.message : 'The external agent failed',
            ...(err instanceof ExternalAgentOfflineError ? { offline: true } : {}),
          }),
        );
      return;
    }
    if (command.kind === 'revert' && typeof command.requestId === 'string') {
      const { requestId } = command;
      revertLocal(agentId, command.request)
        .then((result) => publishEvent(requestId, { type: 'reverted', result }))
        .catch((err: unknown) =>
          publishEvent(requestId, {
            type: 'error',
            message: err instanceof Error ? err.message : 'The external agent failed',
            ...(err instanceof ExternalAgentOfflineError ? { offline: true } : {}),
          }),
        );
      return;
    }
    if (command.kind === 'approval') {
      // Another instance published it: checked again here, as anything off the bus is.
      const answer = sanitizeAnswer(command.answer);
      if (typeof command.requestId === 'string' && answer) {
        send(connection.ws, { type: 'approval', requestId: command.requestId, ...answer });
      }
      return;
    }
    if (command.kind === 'cancel') {
      remoteTurns.get(command.turnId)?.abort();
      return;
    }
    if (command.kind !== 'turn' || typeof command.turnId !== 'string') return;

    const controller = new AbortController();
    remoteTurns.set(command.turnId, controller);
    publishEvent(command.turnId, { type: 'ack' });
    runLocalTurn({
      agentId,
      task: command.task,
      history: command.history,
      ...(command.threadKey ? { threadKey: command.threadKey } : {}),
      ...(command.cwd ? { cwd: command.cwd } : {}),
      ...(command.resumeId ? { resumeId: command.resumeId } : {}),
      ...(command.chatgpt ? { chatgpt: command.chatgpt } : {}),
      signal: controller.signal,
      ...(command.timeoutMs === undefined ? {} : { timeoutMs: command.timeoutMs }),
      onDelta: (text) => publishEvent(command.turnId, { type: 'delta', text }),
      onActivity: (activity) => publishEvent(command.turnId, { type: 'activity', activity }),
      onApproval: (event) => publishEvent(command.turnId, { type: 'approval', event }),
      onCheckpoint: (checkpoint) =>
        publishEvent(command.turnId, { type: 'checkpoint', checkpoint }),
    })
      .then(({ response }) => publishEvent(command.turnId, { type: 'end', text: response }))
      .catch((err: unknown) =>
        publishEvent(command.turnId, {
          type: 'error',
          message: err instanceof Error ? err.message : 'The external agent failed',
          ...(err instanceof ExternalAgentOfflineError ? { offline: true } : {}),
          ...(err instanceof ChatgptTurnError ? { code: err.code } : {}),
        }),
      )
      .finally(() => remoteTurns.delete(command.turnId));
  };

  if (bus) {
    bus
      .subscribePrefix(CMD_PREFIX, onCommand)
      .then((stop) => {
        if (stopped) stop();
        else stopCommands = stop;
      })
      .catch((err: unknown) => {
        log.general.error(
          { err },
          'External agents could not listen for turns from other instances',
        );
      });
  }

  const runRemoteTurn = async (
    cluster: ClusterBus,
    input: ExternalTurnInput,
  ): Promise<{ response: string }> => {
    if (!(await cluster.hasPresence(input.agentId))) throw new ExternalAgentOfflineError();
    if (input.signal?.aborted) throw new Error('Aborted');

    const turnId = randomUUID();
    const timeoutMs =
      input.timeoutMs ??
      (input.chatgpt === undefined ? EXTERNAL_TURN_TIMEOUT_MS : CHATGPT_TURN_TIMEOUT_MS);

    return new Promise<{ response: string }>((resolve, reject) => {
      let text = '';
      let done = false;
      let unsubscribe: (() => void) | undefined;

      const finish = (fn: () => void): void => {
        if (done) return;
        done = true;
        clearTimeout(ackTimer);
        clearTimeout(turnTimer);
        input.signal?.removeEventListener('abort', onAbort);
        unsubscribe?.();
        fn();
      };
      const onAbort = (): void => {
        cancel();
        finish(() => reject(new Error('Aborted')));
      };
      const cancel = (): void => publishCommand(input.agentId, { kind: 'cancel', turnId });

      // Nobody took the turn: the presence key outlived its holder.
      const ackTimer = setTimeout(
        () => finish(() => reject(new ExternalAgentOfflineError())),
        remoteAckTimeoutMs,
      );
      // The holder enforces `timeoutMs` itself; this only guards against a holder that vanished.
      const turnTimer = setTimeout(() => {
        cancel();
        finish(() =>
          reject(new Error(`The external agent did not answer within ${timeoutMs / 1000}s`)),
        );
      }, timeoutMs + remoteAckTimeoutMs);

      input.signal?.addEventListener('abort', onAbort, { once: true });

      cluster
        .subscribe(`${EVT_PREFIX}${turnId}`, (payload) => {
          let event: TurnEvent;
          try {
            event = JSON.parse(payload) as TurnEvent;
          } catch {
            return;
          }
          if (event.type === 'ack') {
            clearTimeout(ackTimer);
          } else if (event.type === 'activity') {
            input.onActivity?.(event.activity);
          } else if (event.type === 'approval') {
            input.onApproval?.(event.event);
          } else if (event.type === 'checkpoint') {
            input.onCheckpoint?.(event.checkpoint);
          } else if (event.type === 'delta') {
            text += event.text;
            input.onDelta?.(event.text);
          } else if (event.type === 'end') {
            const tail = unstreamedTail(text, event.text);
            if (tail) input.onDelta?.(tail);
            finish(() => resolve({ response: event.text }));
          } else if (event.type === 'error') {
            finish(() =>
              reject(
                event.offline
                  ? new ExternalAgentOfflineError(event.message)
                  : event.code
                    ? new ChatgptTurnError(event.message, event.code)
                    : new Error(event.message),
              ),
            );
          }
        })
        .then((stop) => {
          if (done) {
            stop();
            return;
          }
          unsubscribe = stop;
          const command: Command = {
            kind: 'turn',
            turnId,
            task: input.task,
            history: input.history,
            ...(input.threadKey ? { threadKey: input.threadKey } : {}),
            ...(input.cwd ? { cwd: input.cwd } : {}),
            ...(input.resumeId ? { resumeId: input.resumeId } : {}),
            ...(input.chatgpt ? { chatgpt: input.chatgpt } : {}),
            timeoutMs,
          };
          return cluster.publish(`${CMD_PREFIX}${input.agentId}`, JSON.stringify(command));
        })
        .catch((err: unknown) => {
          log.general.warn(
            { err, agentId: input.agentId },
            'Could not hand a turn to another instance',
          );
          finish(() => reject(new ExternalAgentOfflineError()));
        });
    });
  };

  const attachRemote = async (
    cluster: ClusterBus,
    agentId: string,
    input: EgressAttach,
  ): Promise<void> => {
    if (!(await cluster.hasPresence(agentId))) throw new EgressUnavailableError('computer_offline');
    const requestId = randomUUID();
    return new Promise<void>((resolve, reject) => {
      let done = false;
      let unsubscribe: (() => void) | undefined;
      const finish = (fn: () => void): void => {
        if (done) return;
        done = true;
        clearTimeout(timer);
        unsubscribe?.();
        fn();
      };
      const timer = setTimeout(
        () => finish(() => reject(new EgressUnavailableError('computer_offline'))),
        EGRESS_ATTACH_TIMEOUT_MS,
      );
      cluster
        .subscribe(`${EVT_PREFIX}${requestId}`, (payload) => {
          let event: TurnEvent;
          try {
            event = JSON.parse(payload) as TurnEvent;
          } catch {
            return;
          }
          if (event.type === 'egress-attached') {
            finish(() => resolve());
          } else if (event.type === 'error') {
            const { code } = event;
            finish(() =>
              reject(
                new EgressUnavailableError(
                  (EGRESS_UNAVAILABLE_CODES as readonly string[]).includes(code ?? '')
                    ? (code as EgressUnavailableCode)
                    : 'failed',
                ),
              ),
            );
          }
        })
        .then((stop) => {
          if (done) {
            stop();
            return;
          }
          unsubscribe = stop;
          const command: Command = { kind: 'egress-attach', requestId, ...input };
          return cluster.publish(`${CMD_PREFIX}${agentId}`, JSON.stringify(command));
        })
        .catch(() => finish(() => reject(new EgressUnavailableError('computer_offline'))));
    });
  };

  const listRemoteSessions = async (
    cluster: ClusterBus,
    agentId: string,
  ): Promise<ExternalComputerListing> => {
    if (!(await cluster.hasPresence(agentId))) throw new ExternalAgentOfflineError();
    const requestId = randomUUID();
    return new Promise<ExternalComputerListing>((resolve, reject) => {
      let done = false;
      let unsubscribe: (() => void) | undefined;
      const finish = (fn: () => void): void => {
        if (done) return;
        done = true;
        clearTimeout(timer);
        unsubscribe?.();
        fn();
      };
      // The holder answers within LIST_SESSIONS_TIMEOUT_MS or reports why; this guards a vanished one.
      const timer = setTimeout(
        () => finish(() => reject(new ExternalAgentOfflineError())),
        LIST_SESSIONS_TIMEOUT_MS + remoteAckTimeoutMs,
      );
      cluster
        .subscribe(`${EVT_PREFIX}${requestId}`, (payload) => {
          let event: TurnEvent;
          try {
            event = JSON.parse(payload) as TurnEvent;
          } catch {
            return;
          }
          if (event.type === 'sessions') {
            finish(() =>
              resolve({
                sessions: sanitizeTerminalSessions(event.sessions),
                roots: sanitizeRoots(event.roots),
              }),
            );
          } else if (event.type === 'error') {
            finish(() =>
              reject(
                event.offline
                  ? new ExternalAgentOfflineError(event.message)
                  : new Error(event.message),
              ),
            );
          }
        })
        .then((stop) => {
          if (done) {
            stop();
            return;
          }
          unsubscribe = stop;
          return cluster.publish(
            `${CMD_PREFIX}${agentId}`,
            JSON.stringify({ kind: 'list-sessions', requestId } satisfies Command),
          );
        })
        .catch(() => finish(() => reject(new ExternalAgentOfflineError())));
    });
  };

  const revertRemote = async (
    cluster: ClusterBus,
    agentId: string,
    request: ExternalRevertRequest,
  ): Promise<ExternalRevertResult> => {
    if (!(await cluster.hasPresence(agentId))) throw new ExternalAgentOfflineError();
    const requestId = randomUUID();
    return new Promise<ExternalRevertResult>((resolve, reject) => {
      let done = false;
      let unsubscribe: (() => void) | undefined;
      const finish = (fn: () => void): void => {
        if (done) return;
        done = true;
        clearTimeout(timer);
        unsubscribe?.();
        fn();
      };
      // The holder enforces the daemon's deadline; this guards against a holder that vanished.
      const timer = setTimeout(
        () => finish(() => reject(new ExternalAgentOfflineError())),
        REVERT_TIMEOUT_MS + remoteAckTimeoutMs,
      );
      cluster
        .subscribe(`${EVT_PREFIX}${requestId}`, (payload) => {
          let event: TurnEvent;
          try {
            event = JSON.parse(payload) as TurnEvent;
          } catch {
            return;
          }
          if (event.type === 'reverted') {
            finish(() => resolve(sanitizeRevertResult(event.result)));
          } else if (event.type === 'error') {
            finish(() =>
              reject(
                event.offline
                  ? new ExternalAgentOfflineError(event.message)
                  : new Error(event.message),
              ),
            );
          }
        })
        .then((stop) => {
          if (done) {
            stop();
            return;
          }
          unsubscribe = stop;
          return cluster.publish(
            `${CMD_PREFIX}${agentId}`,
            JSON.stringify({ kind: 'revert', requestId, request } satisfies Command),
          );
        })
        .catch(() => finish(() => reject(new ExternalAgentOfflineError())));
    });
  };

  // ---- the WebSocket --------------------------------------------------------------------------

  const authenticate = async (
    ws: WebSocket,
    frame: Extract<DaemonFrame, { type: 'auth' }>,
  ): Promise<string | null> => {
    const refuse = (reason: string): null => {
      send(ws, { type: 'auth-error', reason });
      ws.close(4003, 'Forbidden');
      return null;
    };
    try {
      if (typeof frame.agentId !== 'string' || frame.agentId === '')
        return refuse('agent_required');
      // A revoked or deleted agent: the daemon forgets it.
      const link = await findExternalLink(getDb(), frame.agentId);
      if (link === undefined) return refuse('unknown_agent');
      if (!(await opensLink(link, frame))) return refuse('invalid_credential');
      // ChatGPT on the person's computer is off unless the operator turned it on (ADR 0047).
      if (link.cli === 'chatgpt' && !chatgptRelayEnabled()) return refuse('feature_disabled');

      const existing = connections.get(frame.agentId);
      if (existing && existing.ws.readyState === WebSocket.OPEN) {
        existing.ws.close(4000, 'Replaced by new connection');
      }
      existing?.egress?.close();
      bus
        ?.clearPresence(egressPresenceKey(frame.agentId))
        .catch(presenceFailed(egressPresenceKey(frame.agentId), 'clear'));
      // A link with no credential of its own (the retired session lane) never routes anything.
      const carrier =
        link.cli === 'chatgpt' || link.credentialHash === null ? null : createCarrier(ws, link);
      connections.set(frame.agentId, {
        ws,
        cli: link.cli,
        credentialHash: link.credentialHash,
        ownerOxyUserId: link.ownerOxyUserId,
        sentTurns: new Map(),
        egress: carrier,
      });
      announce(frame.agentId);
      // Its owner's surfaces show it online now (`presence`, `docs/realtime.mdx`).
      signalAccount(link.ownerOxyUserId, 'presence', { agentId: frame.agentId, online: true });
      const consent = link.cli === 'chatgpt' ? chatgptConsentOf(link) : null;
      send(ws, {
        type: 'auth-ok',
        agentId: frame.agentId,
        features: SERVER_FEATURES,
        ...(link.cli === 'chatgpt'
          ? {
              consent: {
                active: consent?.active === true,
                version: consent?.version ?? CHATGPT_CONSENT_VERSION,
              },
            }
          : {}),
      });
      if (carrier) refreshCarrier(frame.agentId, carrier);
      void markExternalLinkConnected(getDb(), frame.agentId).catch((err: unknown) =>
        log.general.warn({ err }, 'Could not stamp external agent connection'),
      );
      log.general.info({ agentId: frame.agentId }, 'External agent connected');
      return frame.agentId;
    } catch (err: unknown) {
      log.general.error({ err }, 'External agent authentication failed');
      return refuse('server_error');
    }
  };

  /**
   * The agent's own credential opens its link (ADR 0038). A link paired before credentials existed
   * has none, and its owner's Oxy session opens it instead — the retired lane of Codea 3.x, kept only
   * so the daemons already running keep working until their agent is reconnected. It opens nothing
   * else: a link that has a credential never takes a session.
   */
  const opensLink = async (
    link: { ownerOxyUserId: string; credentialHash: string | null },
    frame: Extract<DaemonFrame, { type: 'auth' }>,
  ): Promise<boolean> => {
    if (link.credentialHash !== null) {
      return externalAgentCredentialMatches(frame.credential, link.credentialHash);
    }
    return (await authenticateSocketToken(frame.token)) === link.ownerOxyUserId;
  };

  const createCarrier = (
    ws: WebSocket,
    link: { agentId: string; machineId: string | null; ownerOxyUserId: string },
  ): EgressCarrier => {
    const computerId = computerIdOf(link);
    let budget = egressBudgets.get(computerId);
    if (!budget) {
      budget = new EgressBudget();
      egressBudgets.set(computerId, budget);
    }
    const publicAddress = peerAddresses.get(ws);
    return new EgressCarrier({
      computerId,
      ownerOxyUserId: link.ownerOxyUserId,
      ...(publicAddress ? { publicAddress } : {}),
      sendFrame: (frame) => send(ws, frame),
      sendBinary: (data) => {
        if (ws.readyState === WebSocket.OPEN) ws.send(data);
      },
      budget,
      dependencies: egressDeps,
    });
  };

  const handleDaemonFrame = (agentId: string, ws: WebSocket, frame: DaemonFrame): void => {
    if (connections.get(agentId)?.ws !== ws) return;
    switch (frame.type) {
      case 'delta': {
        const pending = ownedPending(agentId, frame.turnId);
        if (!pending || typeof frame.text !== 'string' || frame.text === '') return;
        pending.text += frame.text;
        pending.onDelta?.(frame.text);
        break;
      }
      case 'activity': {
        const pending = ownedPending(agentId, frame.turnId);
        const activity = pending?.onActivity
          ? sanitizeActivity(frame.activity, pending.cwd === undefined ? {} : { cwd: pending.cwd })
          : null;
        if (activity) pending?.onActivity?.(activity);
        break;
      }
      case 'approval-request':
      case 'approval-resolved': {
        const pending = ownedPending(agentId, frame.turnId);
        const event = pending?.onApproval
          ? sanitizeApproval(frame as unknown as Parameters<typeof sanitizeApproval>[0])
          : null;
        if (event) pending?.onApproval?.(event);
        break;
      }
      case 'checkpoint': {
        const connection = connections.get(agentId);
        const sent = connection?.sentTurns.get(frame.turnId);
        if (!connection || !sent) return;
        connection.sentTurns.delete(frame.turnId);
        const checkpoint = sanitizeCheckpoint(
          frame.checkpoint,
          sent.cwd === undefined ? {} : { cwd: sent.cwd },
        );
        if (!checkpoint) return;
        // Kept whether or not anything still waits for the turn: a stopped one changed files too.
        void recordCheckpoint(getDb(), {
          agentId,
          ownerOxyUserId: connection.ownerOxyUserId,
          conversationId: sent.conversationId,
          ...checkpoint,
        }).catch((err: unknown) =>
          log.general.error({ err, agentId }, 'Could not keep an external agent checkpoint'),
        );
        ownedPending(agentId, frame.turnId)?.onCheckpoint?.(checkpoint);
        break;
      }
      case 'reverted': {
        const pending =
          typeof frame.requestId === 'string' ? pendingReverts.get(frame.requestId) : undefined;
        if (!pending || pending.agentId !== agentId) return;
        clearTimeout(pending.timer);
        pendingReverts.delete(frame.requestId);
        pending.resolve(sanitizeRevertResult(frame));
        break;
      }
      case 'end': {
        connections.get(agentId)?.sentTurns.delete(frame.turnId);
        const pending = ownedPending(agentId, frame.turnId);
        if (!pending) return;
        settle(frame.turnId, pending);
        const response = typeof frame.text === 'string' ? frame.text : pending.text;
        // The daemon may send the final text without having streamed its tail.
        const tail = unstreamedTail(pending.text, response);
        if (tail) pending.onDelta?.(tail);
        pending.resolve({ response });
        break;
      }
      case 'sessions': {
        const pending =
          typeof frame.requestId === 'string' ? pendingLists.get(frame.requestId) : undefined;
        if (!pending || pending.agentId !== agentId) return;
        clearTimeout(pending.timer);
        pendingLists.delete(frame.requestId);
        pending.resolve({
          sessions: sanitizeTerminalSessions(frame.sessions),
          roots: sanitizeRoots(frame.roots),
        });
        break;
      }
      case 'error': {
        connections.get(agentId)?.sentTurns.delete(frame.turnId);
        const pending = ownedPending(agentId, frame.turnId);
        if (!pending) return;
        settle(frame.turnId, pending);
        const message = typeof frame.message === 'string' ? frame.message : 'Agent failed';
        const code = (CHATGPT_ERROR_CODES as readonly unknown[]).includes(frame.code)
          ? (frame.code as string)
          : undefined;
        pending.reject(
          code === undefined ? new Error(message) : new ChatgptTurnError(message, code),
        );
        break;
      }
      case 'egress-state': {
        const connection = connections.get(agentId);
        if (!connection?.egress || typeof frame.allowed !== 'boolean') return;
        if (frame.allowed) {
          bus
            ?.setPresence(egressPresenceKey(agentId))
            .catch(presenceFailed(egressPresenceKey(agentId), 'set'));
        } else {
          bus
            ?.clearPresence(egressPresenceKey(agentId))
            .catch(presenceFailed(egressPresenceKey(agentId), 'clear'));
        }
        const revoke = !frame.allowed && frame.revoke === true;
        const { ownerOxyUserId } = connection;
        void connection.egress
          .computerSays(frame.allowed, revoke)
          // The owner's surfaces read the computer's state again (`presence`).
          .then(() => signalAccount(ownerOxyUserId, 'presence', { agentId, online: true }))
          .catch((err: unknown) =>
            log.general.warn({ err, agentId }, 'Could not record what a computer allows'),
          );
        break;
      }
      case 'consent': {
        // The person withdrew consent on their computer (`gemies consent --revoke`): Gemies stops
        // routing at once. A daemon can only withdraw consent, never grant it.
        const connection = connections.get(agentId);
        if (connection?.cli !== 'chatgpt' || frame.active !== false) return;
        void setChatgptConsent(getDb(), {
          ownerOxyUserId: connection.ownerOxyUserId,
          agentId,
          active: false,
          version: CHATGPT_CONSENT_VERSION,
          now: new Date(),
        })
          .then(() =>
            signalAccount(connection.ownerOxyUserId, 'presence', { agentId, online: true }),
          )
          .catch((err: unknown) =>
            log.general.warn({ err, agentId }, 'Could not record a ChatGPT consent withdrawal'),
          );
        break;
      }
    }
  };

  server.on('connection', (ws, request) => {
    options.observe?.(ws, request.headers);
    // Cloudflare's word for the caller; only ever used to REFUSE one more address.
    const peer = request.headers['cf-connecting-ip'];
    if (typeof peer === 'string' && isIP(peer) !== 0) peerAddresses.set(ws, peer);
    let agentId: string | null = null;
    let authenticating = false;

    const authTimer = setTimeout(() => {
      if (!agentId) ws.close(4001, 'Auth timeout');
    }, authTimeoutMs);

    let answeredPing = true;
    ws.on('pong', () => {
      answeredPing = true;
    });
    const heartbeat = setInterval(() => {
      if (ws.readyState !== WebSocket.OPEN) return;
      if (!answeredPing) {
        ws.terminate();
        return;
      }
      answeredPing = false;
      ws.ping();
      // The presence key outlives a few missed beats, so a crashed instance stops claiming the agent.
      const own = agentId === null ? undefined : connections.get(agentId);
      if (agentId === null || own?.ws !== ws) return;
      announce(agentId);
      if (own.egress?.allowed) {
        bus
          ?.setPresence(egressPresenceKey(agentId))
          .catch(presenceFailed(egressPresenceKey(agentId), 'set'));
      }
      // A switch turned off elsewhere whose news was lost still ends the tunnels.
      if (own.egress?.busy) refreshCarrier(agentId, own.egress);
    }, heartbeatIntervalMs);
    heartbeat.unref?.();

    ws.on('message', (data, isBinary) => {
      if (isBinary) {
        const own = agentId === null ? undefined : connections.get(agentId);
        if (own?.ws === ws) own.egress?.fromDaemon(data as Buffer);
        return;
      }
      const frame = parseFrame(data);
      if (frame === null) return;

      if (agentId === null) {
        if (frame.type !== 'auth' || authenticating) return;
        authenticating = true;
        clearTimeout(authTimer);
        void authenticate(ws, frame).then((authenticated) => {
          authenticating = false;
          if (authenticated !== null) agentId = authenticated;
        });
        return;
      }

      handleDaemonFrame(agentId, ws, frame);
    });

    ws.on('close', () => {
      clearTimeout(authTimer);
      clearInterval(heartbeat);
      if (agentId === null) return;
      // A reconnect replaces this socket's entry; only drop (and fail turns of) our own.
      const own = connections.get(agentId);
      if (own?.ws === ws) {
        connections.delete(agentId);
        own.egress?.close();
        signalAccount(own.ownerOxyUserId, 'presence', { agentId, online: false });
        bus?.clearPresence(agentId).catch(presenceFailed(agentId, 'clear'));
        bus
          ?.clearPresence(egressPresenceKey(agentId))
          .catch(presenceFailed(egressPresenceKey(agentId), 'clear'));
        failTurnsOf(agentId, new ExternalAgentOfflineError('The external agent disconnected'));
        log.general.info({ agentId }, 'External agent disconnected');
      }
    });

    ws.on('error', (err) => {
      log.general.warn({ err }, 'External agent WebSocket error');
    });
  });

  log.general.info(`External agent relay initialized at ${EXTERNAL_AGENT_RELAY_PATH}`);

  return {
    route: {
      path: EXTERNAL_AGENT_RELAY_PATH,
      handleUpgrade: (request, socket, head) => {
        server.handleUpgrade(request, socket, head, (ws) => {
          server.emit('connection', ws, request);
        });
      },
    },

    runTurn(input) {
      const local = connections.get(input.agentId);
      if (local && local.ws.readyState === WebSocket.OPEN) return runLocalTurn(input);
      if (bus) return runRemoteTurn(bus, input);
      return Promise.reject(new ExternalAgentOfflineError());
    },

    listSessions(agentId) {
      const local = connections.get(agentId);
      if (local && local.ws.readyState === WebSocket.OPEN) return listLocalSessions(agentId);
      if (bus) return listRemoteSessions(bus, agentId);
      return Promise.reject(new ExternalAgentOfflineError());
    },

    revert(agentId, request) {
      const local = connections.get(agentId);
      if (local && local.ws.readyState === WebSocket.OPEN) return revertLocal(agentId, request);
      if (bus) return revertRemote(bus, agentId, request);
      return Promise.reject(new ExternalAgentOfflineError());
    },

    answerApproval(agentId, requestId, answer) {
      const local = connections.get(agentId);
      if (local && local.ws.readyState === WebSocket.OPEN) {
        send(local.ws, { type: 'approval', requestId, ...answer });
        return;
      }
      // The socket may be held by another instance: it sends the answer on.
      publishCommand(agentId, { kind: 'approval', requestId, answer });
    },

    async egressReadiness(agentId) {
      const local = connections.get(agentId);
      if (local && local.ws.readyState === WebSocket.OPEN) {
        return { online: true, allowed: local.egress?.allowed === true };
      }
      if (!bus) return { online: false, allowed: false };
      const [online, allowed] = await Promise.all([
        bus.hasPresence(agentId),
        bus.hasPresence(egressPresenceKey(agentId)),
      ]).catch(() => [false, false]);
      return { online: online === true, allowed: online === true && allowed === true };
    },

    attachEgress(agentId, input) {
      const local = connections.get(agentId);
      if (local && local.ws.readyState === WebSocket.OPEN) {
        return local.egress
          ? local.egress.attach(input)
          : Promise.reject(new EgressUnavailableError('failed'));
      }
      if (bus) return attachRemote(bus, agentId, input);
      return Promise.reject(new EgressUnavailableError('computer_offline'));
    },

    refreshEgress(agentId) {
      const local = connections.get(agentId);
      if (local && local.ws.readyState === WebSocket.OPEN) {
        if (local.egress) refreshCarrier(agentId, local.egress);
        return;
      }
      publishCommand(agentId, { kind: 'egress-refresh' });
    },

    pushConsent(agentId, consent) {
      const local = connections.get(agentId);
      if (local && local.ws.readyState === WebSocket.OPEN) {
        send(local.ws, { type: 'consent', active: consent.active, version: consent.version });
        return;
      }
      // The socket may be held by another instance: it sends the news on.
      publishCommand(agentId, { kind: 'consent', ...consent });
    },

    async isReachable(agentId) {
      if (connections.get(agentId)?.ws.readyState === WebSocket.OPEN) return true;
      if (!bus) return false;
      return bus.hasPresence(agentId).catch(() => false);
    },

    disconnect(agentId, why) {
      if (connections.has(agentId)) {
        disconnectLocal(agentId, why);
        return;
      }
      // The socket may be held by another instance: ask it to drop it.
      publishCommand(
        agentId,
        why.reason === 'revoked'
          ? { kind: 'revoke' }
          : { kind: 'credential-replaced', credentialHash: why.credentialHash },
      );
    },

    shutdown() {
      stopped = true;
      stopCommands?.();
      for (const [agentId, connection] of connections) {
        connection.egress?.close();
        connection.ws.close(1001, 'Server shutting down');
        bus?.clearPresence(agentId).catch(presenceFailed(agentId, 'clear'));
        bus
          ?.clearPresence(egressPresenceKey(agentId))
          .catch(presenceFailed(egressPresenceKey(agentId), 'clear'));
      }
      connections.clear();
      for (const controller of remoteTurns.values()) controller.abort();
      for (const [turnId, pending] of pendingTurns) {
        settle(turnId, pending);
        pending.reject(new Error('Server shutting down'));
      }
      for (const agentId of new Set([...pendingLists.values()].map((p) => p.agentId))) {
        failListsOf(agentId, new Error('Server shutting down'));
      }
      for (const agentId of new Set([...pendingReverts.values()].map((p) => p.agentId))) {
        failRevertsOf(agentId, new Error('Server shutting down'));
      }
      server.close();
    },
  };
}

// ---- the process's relay ---------------------------------------------------------------------------

let current: ExternalAgentRelay | null = null;

export function externalAgentRelayRoute(
  observe?: (socket: WebSocket, headers: http.IncomingHttpHeaders) => void,
  options: Parameters<typeof createExternalAgentRelay>[0] = {},
): WebSocketRoute {
  current?.shutdown();
  current = createExternalAgentRelay({ ...options, ...(observe ? { observe } : {}) });
  return current.route;
}

/** Connected to any instance (this one, or another through Redis). */
export async function isExternalAgentReachable(agentId: string): Promise<boolean> {
  return (await current?.isReachable(agentId)) ?? false;
}

/** Whether the daemon is connected anywhere and allows routing on its computer (ADR 0053). */
export async function externalEgressReadiness(agentId: string): Promise<EgressReadiness> {
  return (await current?.egressReadiness(agentId)) ?? { online: false, allowed: false };
}

/** Opens one browser session's tunnel over the daemon's socket, wherever it is connected. */
export function attachExternalEgress(agentId: string, input: EgressAttach): Promise<void> {
  return current
    ? current.attachEgress(agentId, input)
    : Promise.reject(new EgressUnavailableError('computer_offline'));
}

/** The person's switch changed for the computer this daemon runs on. */
export function refreshExternalEgress(agentId: string): void {
  current?.refreshEgress(agentId);
}

/** Tells a `chatgpt` daemon its consent changed in Settings (ADR 0047). */
export function pushChatgptConsent(agentId: string, consent: ChatgptConsentState): void {
  current?.pushConsent(agentId, consent);
}

/** Hands one turn to the agent's daemon, wherever it is connected, and resolves with the full answer. */
export function runExternalTurn(input: ExternalTurnInput): Promise<{ response: string }> {
  return current ? current.runTurn(input) : Promise.reject(new ExternalAgentOfflineError());
}

/** The person's answer to a permission question, to the daemon that asked (ADR 0043 §5). */
export function answerExternalApproval(
  agentId: string,
  requestId: string,
  answer: ExternalApprovalAnswer,
): void {
  current?.answerApproval(agentId, requestId, answer);
}

/**
 * What the agent's computer says about itself: the CLI's sessions begun in a terminal (ADR 0043 §4)
 * and the folders it allows sessions in (§3).
 */
export function listExternalAgentSessions(agentId: string): Promise<ExternalComputerListing> {
  return current ? current.listSessions(agentId) : Promise.reject(new ExternalAgentOfflineError());
}

/** Puts an agent's folder back to before a turn (ADR 0052). */
export function revertExternalCheckpoints(
  agentId: string,
  request: ExternalRevertRequest,
): Promise<ExternalRevertResult> {
  return current
    ? current.revert(agentId, request)
    : Promise.reject(new ExternalAgentOfflineError());
}

/** Cuts the agent's daemon off: it was revoked, or reconnected with a new credential. */
export function disconnectExternalAgent(agentId: string, why: Disconnect): void {
  current?.disconnect(agentId, why);
}

export function shutdownExternalAgentRelay(): void {
  current?.shutdown();
  current = null;
}
