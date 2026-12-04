/**
 * What the running service says about itself: one small JSON file next to its log, rewritten on every
 * change and every heartbeat. `gemies connect` waits on it and `gemies status` reads it, so neither
 * has to grep a log for a line.
 *
 * A file can outlive the process that wrote it, so a reader never trusts it blindly: a pid that is
 * gone, or an `updatedAt` older than `STALE_AFTER_MS`, counts as offline (`liveStatus`).
 */
import type { ChatgptStatus } from './chatgpt/serving.js';
import type { EgressStatus } from './egress/serving.js';
import { chmodSync, mkdirSync, readFileSync, renameSync, rmSync, writeFileSync } from 'node:fs';
import { dirname } from 'node:path';

/** How often the running service rewrites the file. */
export const HEARTBEAT_MS = 30_000;
/** A file not rewritten for this long belongs to a service that is hung or gone. */
export const STALE_AFTER_MS = 90_000;

export interface StatusError {
  readonly message: string;
  /** ISO time. */
  readonly at: string;
}

export interface AgentStatus {
  readonly name: string;
  readonly cli: string;
  readonly online: boolean;
  /** ISO time its current state began. */
  readonly since: string;
  readonly lastError?: StatusError;
  /** Set when this machine will not serve the agent again: removed in Gemies, or replaced. */
  readonly gone?: 'revoked' | 'replaced';
  /** What only a ChatGPT agent has: signed in, consent on both sides, the last failed turn. */
  readonly chatgpt?: ChatgptStatus;
  /** Browser routing over this connection (Gemies ADR 0053). */
  readonly egress?: EgressStatus;
}

export interface ServiceStatus {
  /** The daemon's own version (`@gemies/cli`). */
  readonly version: string;
  readonly pid: number;
  /** ISO time the daemon started. */
  readonly startedAt: string;
  /** ISO time of the last write, heartbeats included. */
  readonly updatedAt: string;
  readonly agents: Readonly<Record<string, AgentStatus>>;
  /** Set when the daemon found lingering off or unknowable at start (Linux): it will not survive a reboot. */
  readonly lingerProblem?: 'linger-disabled' | 'linger-unavailable';
}

/** What a daemon reports about its connection; the same shapes `startDaemon` emits. */
export type DaemonStateEvent =
  | { readonly type: 'connected' }
  | { readonly type: 'disconnected' }
  | { readonly type: 'error'; readonly message: string }
  | { readonly type: 'revoked' }
  | { readonly type: 'replaced' };

/** Atomic (temp + rename) and readable by its owner only. Never throws: a status must not stop a daemon. */
export function writeStatusFile(path: string, status: ServiceStatus): void {
  const temp = `${path}.${process.pid}.tmp`;
  try {
    mkdirSync(dirname(path), { recursive: true });
    writeFileSync(temp, `${JSON.stringify(status)}\n`, { mode: 0o600 });
    chmodSync(temp, 0o600);
    renameSync(temp, path);
  } catch {
    rmSync(temp, { force: true });
  }
}

/** The file as written, or null when it is missing or not a status. */
export function readStatusFile(path: string): ServiceStatus | null {
  try {
    const value = JSON.parse(readFileSync(path, 'utf8')) as Partial<ServiceStatus> | null;
    if (
      !value ||
      typeof value.pid !== 'number' ||
      typeof value.startedAt !== 'string' ||
      typeof value.updatedAt !== 'string' ||
      typeof value.version !== 'string' ||
      typeof value.agents !== 'object' ||
      value.agents === null
    ) {
      return null;
    }
    return value as ServiceStatus;
  } catch {
    return null;
  }
}

/** Whether a process with this pid exists (a process we may not signal still exists). */
export function pidAlive(pid: number): boolean {
  try {
    process.kill(pid, 0);
    return true;
  } catch (err: unknown) {
    return (err as NodeJS.ErrnoException).code === 'EPERM';
  }
}

export interface LiveStatus {
  /** The file with every agent offline when it cannot be believed. Null when there is no file. */
  readonly status: ServiceStatus | null;
  /** Why the file cannot be believed; null when it can. */
  readonly stale: 'process-gone' | 'no-heartbeat' | null;
}

export interface LiveOptions {
  readonly now?: number;
  readonly isAlive?: (pid: number) => boolean;
  readonly maxAgeMs?: number;
}

/** The file read back, with a crashed or hung service never reported as connected. */
export function liveStatus(path: string, options: LiveOptions = {}): LiveStatus {
  const status = readStatusFile(path);
  if (status === null) return { status: null, stale: null };
  const now = options.now ?? Date.now();
  const alive = (options.isAlive ?? pidAlive)(status.pid);
  const age = now - Date.parse(status.updatedAt);
  const stale = !alive
    ? 'process-gone'
    : !(age <= (options.maxAgeMs ?? STALE_AFTER_MS))
      ? 'no-heartbeat'
      : null;
  if (stale === null) return { status, stale };
  const agents = Object.fromEntries(
    Object.entries(status.agents).map(([id, agent]) => [id, { ...agent, online: false }]),
  );
  return { status: { ...status, agents }, stale };
}

export interface StatusReporter {
  /** Registers an agent this daemon serves; offline until it reports connected. */
  track(agent: { agentId: string; name: string; cli: string }): void;
  event(agentId: string, event: DaemonStateEvent): void;
  /** A ChatGPT agent's own state: signed in, consent, last error (Gemies ADR 0047). */
  chatgpt(agentId: string, status: ChatgptStatus): void;
  /** Whether this computer allows routing, and whether Gemies has it on (Gemies ADR 0053). */
  egress(agentId: string, status: EgressStatus): void;
  /** Records (or clears, with undefined) that the service will not outlive the login session. */
  setLingerProblem(problem: ServiceStatus['lingerProblem']): void;
  /** Starts the heartbeat. */
  start(): void;
  /** Marks every agent offline, writes once more and stops the heartbeat. */
  stop(): void;
}

export interface ReporterOptions {
  readonly path: string;
  readonly version: string;
  readonly pid?: number;
  readonly now?: () => number;
  readonly heartbeatMs?: number;
  /** Tests record instead of writing. */
  readonly write?: (path: string, status: ServiceStatus) => void;
}

/** The daemon's side: keeps the file true to what its connections are doing. */
export function createStatusReporter(options: ReporterOptions): StatusReporter {
  const now = options.now ?? Date.now;
  const write = options.write ?? writeStatusFile;
  const iso = () => new Date(now()).toISOString();
  const startedAt = iso();
  const agents = new Map<string, AgentStatus>();
  let timer: NodeJS.Timeout | undefined;
  let lingerProblem: ServiceStatus['lingerProblem'];

  const flush = () =>
    write(options.path, {
      version: options.version,
      pid: options.pid ?? process.pid,
      startedAt,
      updatedAt: iso(),
      agents: Object.fromEntries(agents),
      ...(lingerProblem ? { lingerProblem } : {}),
    });

  const set = (agentId: string, change: Partial<AgentStatus>) => {
    const current = agents.get(agentId);
    if (!current) return;
    agents.set(agentId, { ...current, ...change });
    flush();
  };

  return {
    track(agent) {
      agents.set(agent.agentId, {
        name: agent.name,
        cli: agent.cli,
        online: false,
        since: iso(),
      });
      flush();
    },
    event(agentId, event) {
      const at = iso();
      switch (event.type) {
        case 'connected':
          set(agentId, { online: true, since: at });
          break;
        case 'disconnected':
          if (agents.get(agentId)?.online) set(agentId, { online: false, since: at });
          break;
        case 'error':
          set(agentId, { lastError: { message: event.message.slice(0, 300), at } });
          break;
        case 'revoked':
        case 'replaced':
          set(agentId, { online: false, since: at, gone: event.type });
          break;
      }
    },
    chatgpt(agentId, status) {
      set(agentId, { chatgpt: status });
    },
    egress(agentId, status) {
      set(agentId, { egress: status });
    },
    setLingerProblem(problem) {
      lingerProblem = problem;
      flush();
    },
    start() {
      flush();
      timer = setInterval(flush, options.heartbeatMs ?? HEARTBEAT_MS);
      timer.unref();
    },
    stop() {
      clearInterval(timer);
      for (const [id, agent] of agents) agents.set(id, { ...agent, online: false });
      flush();
    },
  };
}

export interface WaitInput {
  readonly path: string;
  readonly agentIds: readonly string[];
  /** Only a daemon started at or after this time (epoch ms) counts: an older file is the previous run's. */
  readonly since: number;
  readonly timeoutMs: number;
  readonly pollMs?: number;
  readonly now?: () => number;
  readonly sleep?: (ms: number) => Promise<void>;
  readonly isAlive?: (pid: number) => boolean;
}

export interface WaitResult {
  readonly online: readonly string[];
  /** Agents that did not come online, with what the service last said about each. */
  readonly missing: readonly { agentId: string; status: AgentStatus | null }[];
}

/**
 * Waits until the service started after `since` reports every agent online, or one of them cannot
 * come online any more (removed, replaced), or the deadline passes.
 */
export async function waitForOnline(input: WaitInput): Promise<WaitResult> {
  const now = input.now ?? Date.now;
  const sleep = input.sleep ?? ((ms: number) => new Promise<void>((r) => setTimeout(r, ms)));
  const deadline = now() + input.timeoutMs;
  for (;;) {
    const { status } = liveStatus(input.path, { now: now(), isAlive: input.isAlive });
    const fresh = status !== null && Date.parse(status.startedAt) >= input.since ? status : null;
    const states = input.agentIds.map((agentId) => ({
      agentId,
      status: fresh?.agents[agentId] ?? null,
    }));
    const missing = states.filter(({ status: s }) => !s?.online);
    const hopeless = missing.length > 0 && missing.every(({ status: s }) => s?.gone !== undefined);
    if (missing.length === 0 || hopeless || now() > deadline) {
      return {
        online: states.filter(({ status: s }) => s?.online).map(({ agentId }) => agentId),
        missing,
      };
    }
    await sleep(input.pollMs ?? 500);
  }
}

const ago = (iso: string, now: number): string => {
  const seconds = Math.max(0, Math.round((now - Date.parse(iso)) / 1000));
  if (seconds < 90) return `${seconds}s ago`;
  if (seconds < 5400) return `${Math.round(seconds / 60)}m ago`;
  if (seconds < 129_600) return `${Math.round(seconds / 3600)}h ago`;
  return `${Math.round(seconds / 86_400)}d ago`;
};

/** "<message> (<time ago>)" for the person. */
export function describeError(error: StatusError, now = Date.now()): string {
  return `${error.message} (${ago(error.at, now)})`;
}

/** The service's own line in `gemies status`: connected or offline, and why. */
export function serviceLine(live: LiveStatus, now = Date.now()): string {
  const { status, stale } = live;
  if (status === null) return 'Service status: no report yet (the service has not started here).';
  const online = Object.values(status.agents).filter((agent) => agent.online).length;
  const total = Object.keys(status.agents).length;
  if (stale === 'process-gone') {
    return `Service status: offline — the daemon (pid ${status.pid}) is not running; it last reported ${ago(status.updatedAt, now)}.`;
  }
  if (stale === 'no-heartbeat') {
    return `Service status: offline — no heartbeat from the daemon (pid ${status.pid}) since ${ago(status.updatedAt, now)}.`;
  }
  return `Service status: ${online > 0 ? 'connected' : 'offline'} — ${online} of ${total} agent(s) online (daemon ${status.version}, pid ${status.pid}, started ${ago(status.startedAt, now)}).`;
}
