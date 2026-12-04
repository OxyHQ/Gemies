import { randomUUID } from 'node:crypto';
import { beginTurnCheckpoint, type TurnCheckpoint } from '../checkpoints/capture.js';
import { revertCheckpoints } from '../checkpoints/revert.js';
import {
  startApprovalServer,
  type ApprovalDecision,
  type ApprovalServer,
} from './approval-server.js';
import {
  createChatgptServing,
  type ChatgptDaemonOptions,
  type ChatgptServing,
} from './chatgpt/serving.js';
import { createEgressServing, type EgressDaemonOptions } from './egress/serving.js';
import { framePrompt } from './prompt.js';
import { resolveSessionCwd } from './roots.js';
import { listTerminalSessions, SESSION_ID } from './terminal-sessions.js';
import type { DaemonStateEvent } from './status-file.js';
import type { SessionStore } from './state.js';
import type { DaemonFrame, ExternalCli, ExternalRuntime, ServerFrame } from './types.js';

export interface DaemonOptions {
  readonly wsUrl: string;
  readonly agentId: string;
  readonly agentName: string;
  readonly runtime: ExternalRuntime;
  /** Which CLI this agent serves; lets it list that CLI's sessions begun in a terminal (ADR 0043). */
  readonly cli?: ExternalCli;
  readonly cwd: string;
  readonly write: boolean;
  /**
   * The agent's own credential, which redeeming its pairing code returned. It opens this agent's
   * connection and nothing else, and lasts as long as the agent: no sign-in, no refresh.
   */
  readonly credential: string;
  /** Where Gemies serves this agent's tools (ADR 0039); every run gets them as `gemies`. */
  readonly toolsUrl?: string;
  readonly log?: (message: string) => void;
  /** Reconnect backoff bounds; tests shrink them. */
  readonly minBackoffMs?: number;
  readonly maxBackoffMs?: number;
  /** The CLI's own sessions per conversation. Omitted: every turn starts fresh. */
  readonly sessions?: SessionStore;
  /**
   * The folders sessions opened from Gemies may work in, besides `cwd` (Gemies ADR 0043). Read at
   * each turn, so allowing one needs no restart. Omitted: only `cwd` and what is under it.
   */
  readonly allowedRoots?: () => readonly string[];
  /** How long the person has to answer a permission question; later, it is denied. */
  readonly approvalTimeoutMs?: number;
  /** Consecutive refused handshakes before giving up (a network failure never counts). */
  readonly maxAuthFailures?: number;
  /** Told when the connection comes up or goes down, for the status file `gemies status` reads. */
  readonly onState?: (event: DaemonStateEvent) => void;
  /**
   * Makes this a ChatGPT agent (Gemies ADR 0047): it serves only `chatgpt-turn` frames, through the
   * person's own ChatGPT plan, and refuses a plain `turn`.
   */
  readonly chatgpt?: ChatgptDaemonOptions;
  /**
   * Lets this connection carry its owner's gemies' browser (Gemies ADR 0053), when this computer and
   * Gemies both say yes. Omitted: it never does.
   */
  readonly egress?: EgressDaemonOptions;
  /** A connection that takes no turns at all (`network`). */
  readonly noTurns?: boolean;
}

/** The person has this long to answer the CLI's question before it is denied. */
const APPROVAL_TIMEOUT_MS = 5 * 60 * 1000;

type DaemonExit =
  | { reason: 'stopped' }
  | { reason: 'revoked' }
  | { reason: 'unknown-agent' }
  /** The agent was reconnected with a newer credential (here or on another machine). */
  | { reason: 'credential-rejected' }
  | { reason: 'auth-failed' };

export interface Daemon {
  /** Resolves when the daemon will not reconnect any more. */
  readonly done: Promise<DaemonExit>;
  stop(): void;
}

/**
 * Holds the WebSocket to Gemies open and answers the turns it receives, one at a time, by driving the
 * person's CLI. Outbound only: nothing listens on this machine.
 */
export function startDaemon(options: DaemonOptions): Daemon {
  const log = options.log ?? (() => undefined);
  const minBackoff = options.minBackoffMs ?? 1000;
  const maxBackoff = options.maxBackoffMs ?? 30_000;
  const maxAuthFailures = options.maxAuthFailures ?? 5;

  let stopped = false;
  let socket: WebSocket | null = null;
  let backoff = minBackoff;
  let authFailures = 0;
  let reconnectTimer: NodeJS.Timeout | undefined;
  const turns = new Map<string, AbortController>();
  /** What this Gemies supports, from its `auth-ok` (an older one says nothing). */
  let serverFeatures = new Set<string>();
  /** Questions the CLI asked that the person has not answered yet. */
  const pendingApprovals = new Map<
    string,
    { turnId: string; resolve: (decision: ApprovalDecision) => void }
  >();
  let approvalServer: Promise<ApprovalServer> | undefined;
  const approvalTimeoutMs = options.approvalTimeoutMs ?? APPROVAL_TIMEOUT_MS;
  /** One turn at a time per folder: two CLI runs in one directory would trample each other. */
  const queues = new Map<string, Promise<void>>();

  /** The ChatGPT side, for an agent of that kind; sends on whichever socket is current. */
  const chatgpt: ChatgptServing | undefined = options.chatgpt
    ? createChatgptServing({
        ...options.chatgpt,
        log,
        send: (frame) => {
          if (socket) send(socket, frame);
        },
      })
    : undefined;

  const egress = options.egress
    ? createEgressServing({
        ...options.egress,
        log,
        send: (frame) => {
          if (socket) send(socket, frame);
        },
        sendBinary: (data) => {
          if (socket?.readyState === WebSocket.OPEN) socket.send(data);
        },
      })
    : undefined;

  let finish!: (exit: DaemonExit) => void;
  const done = new Promise<DaemonExit>((resolve) => {
    finish = resolve;
  });

  const exit = (reason: DaemonExit) => {
    if (stopped) return;
    stopped = true;
    clearTimeout(reconnectTimer);
    for (const controller of turns.values()) controller.abort();
    chatgpt?.stop();
    egress?.stop();
    denyApprovals();
    void approvalServer?.then((server) => server.close()).catch(() => undefined);
    socket?.close();
    finish(reason);
  };

  /** Denies every question still waiting (the connection dropped, the turn ended, we are stopping). */
  const denyApprovals = (turnId?: string): void => {
    for (const [requestId, pending] of pendingApprovals) {
      if (turnId !== undefined && pending.turnId !== turnId) continue;
      pendingApprovals.delete(requestId);
      pending.resolve('deny');
    }
  };

  const send = (ws: WebSocket, frame: DaemonFrame) => {
    if (ws.readyState === WebSocket.OPEN) ws.send(JSON.stringify(frame));
  };

  /** Where a turn runs: the folder its session names if this computer allows it, else the paired one. */
  const turnCwd = (frame: { cwd?: string }): string | { message: string } => {
    if (!frame.cwd) return options.cwd;
    const resolved = resolveSessionCwd(frame.cwd, [
      options.cwd,
      ...(options.allowedRoots?.() ?? []),
    ]);
    return resolved.ok ? resolved.cwd : { message: resolved.message };
  };

  const sessionKeyOf = (conversationId: string) => `${options.agentId}:${conversationId}`;

  /** A revert from Gemies: the files go back, then the CLI session that knows them is dropped. */
  const runRevert = async (
    ws: WebSocket,
    frame: Extract<ServerFrame, { type: 'revert' }>,
  ): Promise<void> => {
    const cwd = turnCwd(frame);
    const result =
      typeof cwd !== 'string'
        ? ({ ok: false, reason: 'folder' } as const)
        : await revertCheckpoints({
            agentId: options.agentId,
            requestId: frame.requestId,
            cwd,
            conversationId: frame.conversationId,
            checkpointIds: frame.checkpointIds,
            log,
          });
    // The next turn starts the CLI afresh, with the conversation as Gemies now tells it.
    if (result.ok) options.sessions?.delete(sessionKeyOf(frame.conversationId));
    log(`revert: ${result.ok ? `${result.paths.length} file(s) restored` : result.reason}`);
    send(ws, { type: 'reverted', requestId: frame.requestId, ...result });
  };

  const runTurn = async (
    ws: WebSocket,
    frame: Extract<ServerFrame, { type: 'turn' }>,
  ): Promise<void> => {
    const controller = new AbortController();
    turns.set(frame.turnId, controller);
    let approvalRun: ReturnType<ApprovalServer['register']> | undefined;
    let checkpoint: TurnCheckpoint | undefined;
    // Before the turn's last frame, so Gemies stores it with the answer.
    const reportCheckpoint = async () => {
      const report = await checkpoint?.finish();
      checkpoint = undefined;
      if (report) send(ws, { type: 'checkpoint', turnId: frame.turnId, checkpoint: report });
    };
    try {
      const cwd = turnCwd(frame);
      if (typeof cwd !== 'string') {
        log(`turn ${frame.turnId.slice(0, 8)}: refused — ${cwd.message}`);
        send(ws, { type: 'error', turnId: frame.turnId, message: cwd.message });
        return;
      }
      // The person answers the CLI's permission questions in Gemies when both ends can carry them.
      // A read-only agent never asks: it was told it cannot change anything.
      approvalRun =
        options.write && options.runtime.approvals && serverFeatures.has('approvals')
          ? await (approvalServer ??= startApprovalServer()).then((server) =>
              server.register(
                (question) =>
                  new Promise<ApprovalDecision>((resolve) => {
                    const requestId = randomUUID();
                    const resolved = (decision: 'allow' | 'deny' | 'expired') =>
                      send(ws, {
                        type: 'approval-resolved',
                        turnId: frame.turnId,
                        requestId,
                        decision,
                      });
                    const timer = setTimeout(() => {
                      pendingApprovals.delete(requestId);
                      resolved('expired');
                      resolve('deny');
                    }, approvalTimeoutMs);
                    pendingApprovals.set(requestId, {
                      turnId: frame.turnId,
                      resolve: (decision) => {
                        clearTimeout(timer);
                        resolved(decision);
                        resolve(decision);
                      },
                    });
                    send(ws, {
                      type: 'approval-request',
                      turnId: frame.turnId,
                      requestId,
                      tool: question.tool.slice(0, 120),
                      ...(question.summary ? { summary: question.summary } : {}),
                      expiresAt: new Date(Date.now() + approvalTimeoutMs).toISOString(),
                    });
                  }),
              ),
            )
          : undefined;
      log(`turn ${frame.turnId.slice(0, 8)}: started`);
      const sessionKey =
        options.sessions && options.runtime.resumes && frame.threadKey
          ? sessionKeyOf(frame.threadKey)
          : undefined;
      // A read-only turn changes nothing, so it neither keeps a checkpoint nor holds the folder.
      if (options.write) {
        checkpoint = await beginTurnCheckpoint({
          agentId: options.agentId,
          cwd,
          conversationId: frame.threadKey,
          record: serverFeatures.has('checkpoints'),
          // A session begun in a terminal cannot be started again without its latest turns.
          rewindable: !frame.resumeId,
          log,
        });
      }
      let emitted = false;
      const attempt = (resumeId: string | undefined) =>
        options.runtime.run({
          prompt: framePrompt({
            agentName: options.agentName,
            task: frame.task,
            // A resumed session already holds the conversation; a fresh one needs it spelled out.
            history: resumeId ? [] : frame.history,
            write: options.write,
            resumed: resumeId !== undefined,
          }),
          cwd,
          write: options.write,
          signal: controller.signal,
          ...(approvalRun ? { approvals: { url: approvalRun.url, token: approvalRun.token } } : {}),
          ...(resumeId ? { resumeId } : {}),
          ...(options.toolsUrl
            ? {
                tools: {
                  url: options.toolsUrl,
                  credential: options.credential,
                  // A turn of the person's chat names it, so the agent can write to their gemies
                  // from there (Gemies ADR 0042); a room or gemie-to-gemie turn names none.
                  ...(frame.threadKey ? { conversationId: frame.threadKey } : {}),
                },
              }
            : {}),
          onSession: (id) => {
            if (sessionKey) options.sessions?.set(sessionKey, id);
          },
          onActivity: (activity) => send(ws, { type: 'activity', turnId: frame.turnId, activity }),
          onDelta: (delta) => {
            emitted = true;
            send(ws, { type: 'delta', turnId: frame.turnId, text: delta });
          },
        });
      // The session this conversation kept here; else, once, the terminal session it was opened on.
      const adopted =
        frame.resumeId && SESSION_ID.test(frame.resumeId) ? frame.resumeId : undefined;
      const resumeId = sessionKey ? (options.sessions?.get(sessionKey) ?? adopted) : undefined;
      let text: string;
      try {
        text = await attempt(resumeId);
        if (resumeId && text.trim() === '' && !emitted) throw new Error('empty resumed answer');
      } catch (err: unknown) {
        // The CLI lost that session (cleared, expired): start over with the conversation spelled out.
        if (!resumeId || emitted || controller.signal.aborted) throw err;
        log('could not resume the CLI session; starting a new one');
        if (sessionKey) options.sessions?.delete(sessionKey);
        text = await attempt(undefined);
      }
      await reportCheckpoint();
      if (controller.signal.aborted) return;
      if (text.trim() === '') {
        send(ws, { type: 'error', turnId: frame.turnId, message: 'The agent returned no answer' });
      } else {
        send(ws, { type: 'end', turnId: frame.turnId, text });
      }
      log(`turn ${frame.turnId.slice(0, 8)}: done`);
    } catch (err: unknown) {
      // A failed or stopped turn may have changed files too.
      await reportCheckpoint();
      if (controller.signal.aborted) return;
      const message = err instanceof Error ? err.message : String(err);
      log(`turn ${frame.turnId.slice(0, 8)}: failed — ${message}`);
      send(ws, { type: 'error', turnId: frame.turnId, message });
    } finally {
      await reportCheckpoint();
      denyApprovals(frame.turnId);
      approvalRun?.dispose();
      turns.delete(frame.turnId);
    }
  };

  const connect = (): void => {
    if (stopped) return;
    const ws = new WebSocket(options.wsUrl);
    // Routed browser traffic arrives as binary frames.
    ws.binaryType = 'arraybuffer';
    socket = ws;
    let authenticated = false;
    /** Gemies answered and said no; a socket that never opened (no network yet) is not that. */
    let refused = false;

    ws.onopen = () => {
      send(ws, { type: 'auth', agentId: options.agentId, credential: options.credential });
    };
    ws.onmessage = (event) => {
      if (typeof event.data !== 'string') {
        if (authenticated) egress?.binary(Buffer.from(event.data as ArrayBuffer));
        return;
      }
      let frame: ServerFrame;
      try {
        frame = JSON.parse(String(event.data)) as ServerFrame;
      } catch {
        return;
      }
      switch (frame.type) {
        case 'auth-ok':
          serverFeatures = new Set(Array.isArray(frame.features) ? frame.features : []);
          authenticated = true;
          chatgpt?.authenticated(frame.consent);
          egress?.authenticated(serverFeatures.has('egress'));
          authFailures = 0;
          backoff = minBackoff;
          log('connected');
          options.onState?.({ type: 'connected' });
          break;
        case 'auth-error':
          refused = true;
          log(`Gemies refused the connection: ${frame.reason}`);
          options.onState?.({
            type: 'error',
            message: `Gemies refused the connection: ${frame.reason}`,
          });
          // Neither heals by retrying: the agent is gone, or another credential replaced this one.
          if (frame.reason === 'unknown_agent') {
            options.onState?.({ type: 'revoked' });
            exit({ reason: 'unknown-agent' });
          }
          if (frame.reason === 'invalid_credential') {
            options.onState?.({ type: 'replaced' });
            exit({ reason: 'credential-rejected' });
          }
          break;
        case 'consent':
          chatgpt?.serverConsent(frame.active === true);
          break;
        case 'egress':
          if (!authenticated) return;
          egress?.serverState({
            active: frame.active === true,
            ...(typeof frame.consentAt === 'string' ? { consentAt: frame.consentAt } : {}),
            ...(typeof frame.publicAddress === 'string'
              ? { publicAddress: frame.publicAddress }
              : {}),
          });
          break;
        case 'chatgpt-turn':
          if (!authenticated) return;
          if (!chatgpt) {
            send(ws, {
              type: 'error',
              turnId: frame.turnId,
              message: 'This agent does not answer ChatGPT turns.',
              code: 'origin_refused',
            });
            return;
          }
          chatgpt.turn(frame);
          break;
        case 'turn':
          if (!authenticated) return;
          if (options.noTurns) {
            send(ws, { type: 'error', turnId: frame.turnId, message: 'This takes no turns.' });
            return;
          }
          if (chatgpt) {
            // A ChatGPT agent is not a coding agent: it has no folder and runs nothing for a `turn`.
            send(ws, {
              type: 'error',
              turnId: frame.turnId,
              message: 'This agent answers ChatGPT turns only.',
              code: 'origin_refused',
            });
            return;
          }
          {
            const key = frame.cwd ?? options.cwd;
            const next = (queues.get(key) ?? Promise.resolve()).then(() => runTurn(ws, frame));
            queues.set(key, next);
            void next.then(() => {
              if (queues.get(key) === next) queues.delete(key);
            });
          }
          break;
        case 'list-sessions': {
          if (!authenticated) return;
          if (chatgpt || options.noTurns) {
            send(ws, { type: 'sessions', requestId: frame.requestId, sessions: [], roots: [] });
            break;
          }
          const roots = [options.cwd, ...(options.allowedRoots?.() ?? [])];
          send(ws, {
            type: 'sessions',
            requestId: frame.requestId,
            sessions: options.cli ? listTerminalSessions({ cli: options.cli, roots }) : [],
            roots: [...new Set(roots)],
          });
          break;
        }
        case 'revert':
          if (!authenticated || chatgpt || options.noTurns) return;
          void runRevert(ws, frame);
          break;
        case 'approval': {
          const pending = pendingApprovals.get(frame.requestId);
          if (pending) {
            pendingApprovals.delete(frame.requestId);
            pending.resolve(frame.decision === 'allow' ? 'allow' : 'deny');
          }
          break;
        }
        case 'cancel':
          turns.get(frame.turnId)?.abort();
          chatgpt?.cancel(frame.turnId);
          break;
        case 'revoked':
          log('this agent was removed in Gemies');
          options.onState?.({ type: 'revoked' });
          exit({ reason: 'revoked' });
          break;
      }
    };
    let opened = false;
    let gone = false;
    const onGone = () => {
      if (gone) return;
      gone = true;
      if (socket === ws) socket = null;
      for (const controller of turns.values()) controller.abort();
      chatgpt?.connectionLost();
      egress?.connectionLost();
      denyApprovals();
      if (stopped) return;
      log('disconnected');
      options.onState?.({ type: 'disconnected' });
      // Only a refusal counts toward giving up. An unreachable Gemies (a machine just booted, a
      // network down) is retried for as long as it takes: the daemon is meant to run unattended.
      scheduleReconnect(refused && !authenticated);
    };
    ws.addEventListener('open', () => {
      opened = true;
    });
    ws.onclose = onGone;
    // Node 22 reports a connection that never opened with `error` alone, no `close`; without this
    // the daemon would wait for an event that never comes and never retry.
    ws.onerror = () => {
      if (!opened) {
        options.onState?.({ type: 'error', message: `Could not reach Gemies at ${options.wsUrl}` });
        onGone();
      }
    };
  };

  function scheduleReconnect(refusedHandshake: boolean): void {
    if (stopped) return;
    if (refusedHandshake) {
      authFailures += 1;
      if (authFailures >= maxAuthFailures) {
        log('giving up: Gemies keeps refusing this connection');
        options.onState?.({ type: 'error', message: 'Gemies keeps refusing this connection' });
        exit({ reason: 'auth-failed' });
        return;
      }
    }
    const delay = Math.round(backoff * (0.75 + Math.random() * 0.5));
    backoff = Math.min(backoff * 2, maxBackoff);
    log(`reconnecting in ${Math.round(delay / 1000)}s`);
    reconnectTimer = setTimeout(connect, delay);
  }

  connect();

  return { done, stop: () => exit({ reason: 'stopped' }) };
}
