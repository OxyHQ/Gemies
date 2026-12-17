import http from 'node:http';
import { WebSocket } from 'ws';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const state = vi.hoisted(() => ({
  tokens: new Map<string, string>(),
  links: new Map<
    string,
    { agentId: string; ownerOxyUserId: string; credentialHash: string | null }
  >(),
}));

vi.mock('../../socket-session-auth.js', () => ({
  authenticateSocketToken: async (token: string | undefined) =>
    (token && state.tokens.get(token)) || null,
}));
vi.mock('../../../db/agents/externalEgressRepository.js', async () => ({
  ...(await import('./egress-repository.fake.js')).fakeEgressRepository,
}));
vi.mock('../../../db/index.js', () => ({ getDb: () => ({}) }));
vi.mock('../../../db/agents/externalAgentRepository.js', () => ({
  findExternalLink: async (_db: unknown, agentId: string) => state.links.get(agentId),
  markExternalLinkConnected: async () => undefined,
}));

import {
  EXTERNAL_OUTPUT_FRAME_CHARS,
  type ExternalActivity,
} from '../../../domain/external-agent.js';
import { hashExternalAgentCredential } from '../credential.js';
import {
  disconnectExternalAgent,
  externalAgentRelayRoute,
  answerExternalApproval,
  isExternalAgentReachable,
  listExternalAgentSessions as listSessionsOf,
  runExternalTurn,
  shutdownExternalAgentRelay,
} from '../relay.js';
import { routeWebSocketUpgrades } from '../../websocket-upgrades.js';

const CREDENTIAL = 'gxa_agent-1-credential';
const linkOf = (agentId: string, credential: string | null) => ({
  agentId,
  ownerOxyUserId: 'user-nate',
  credentialHash: credential === null ? null : hashExternalAgentCredential(credential),
});
let server: http.Server;
let port: number;
const sockets: WebSocket[] = [];
const AUTH_TIMEOUT_MS = 300;

/**
 * The relay's timers (the auth deadline, a turn's timeout, the heartbeat) run on vitest's clock and
 * move only when a test advances it. On the real clock the auth deadline raced every test's own
 * auth frame, and on a loaded machine it won: the socket closed before it ever said `auth-ok`.
 * Sockets, and so every wait below, stay real.
 */
const RELAY_TIMERS = ['setTimeout', 'clearTimeout', 'setInterval', 'clearInterval'] as const;

beforeEach(async () => {
  vi.useFakeTimers({ toFake: [...RELAY_TIMERS] });
  state.tokens.clear();
  state.links.clear();
  state.tokens.set('tok-nate', 'user-nate');
  state.tokens.set('tok-eve', 'user-eve');
  state.links.set('agent-1', linkOf('agent-1', CREDENTIAL));
  server = http.createServer();
  routeWebSocketUpgrades(server, {
    socketIoPath: '/socket.io/',
    routes: [externalAgentRelayRoute(undefined, { authTimeoutMs: AUTH_TIMEOUT_MS })],
  });
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  port = (server.address() as { port: number }).port;
});

afterEach(async () => {
  for (const socket of sockets.splice(0)) socket.terminate();
  shutdownExternalAgentRelay();
  await new Promise<void>((resolve) => server.close(() => resolve()));
  vi.useRealTimers();
});

type Frame = Record<string, unknown>;

/** What a test waits for, woken by the event that settles it rather than by polling. */
function waitable<T>() {
  const items: T[] = [];
  const waiting = new Set<() => void>();
  return {
    items,
    push(item: T): void {
      items.push(item);
      for (const wake of [...waiting]) wake();
    },
    /** The first item, among those so far or still to come, that `match` accepts. */
    first(match: (item: T) => boolean = () => true): Promise<T> {
      return new Promise((resolve) => {
        const look = (): void => {
          const found = items.find(match);
          if (found === undefined) return;
          waiting.delete(look);
          resolve(found);
        };
        waiting.add(look);
        look();
      });
    },
    /** Resolves once `count` items have arrived. */
    count(count: number): Promise<void> {
      return new Promise((resolve) => {
        const look = (): void => {
          if (items.length < count) return;
          waiting.delete(look);
          resolve();
        };
        waiting.add(look);
        look();
      });
    },
  };
}

interface Client {
  ws: WebSocket;
  /** Every frame the relay sent, in order. */
  frames: Frame[];
  /** The first frame of `type` (or the first frame at all), once it has arrived. */
  frame(type?: string): Promise<Frame>;
  /** The close code, once the socket is closed. */
  closed: Promise<number>;
  /** A ping answered: the relay has handled everything this client sent before it. */
  roundTrip(): Promise<void>;
}

function open(): Promise<Client> {
  return new Promise((resolve, reject) => {
    const ws = new WebSocket(`ws://127.0.0.1:${port}/ws/external-agent`);
    const received = waitable<Frame>();
    ws.on('message', (data) => received.push(JSON.parse(data.toString())));
    const closed = new Promise<number>((done) => ws.once('close', (code) => done(code)));
    ws.on('open', () =>
      resolve({
        ws,
        frames: received.items,
        frame: (type) => received.first((f) => type === undefined || f.type === type),
        closed,
        roundTrip: () =>
          new Promise<void>((done) => {
            ws.once('pong', () => done());
            ws.ping();
          }),
      }),
    );
    ws.on('error', reject);
    sockets.push(ws);
  });
}

async function authenticate(auth: Record<string, unknown>) {
  const client = await open();
  client.ws.send(JSON.stringify({ type: 'auth', ...auth }));
  return client;
}

const connect = (credential = CREDENTIAL, agentId = 'agent-1') =>
  authenticate({ credential, agentId });

async function firstFrame(auth: Record<string, unknown>) {
  return (await authenticate(auth)).frame();
}

describe('external agent relay', () => {
  it('opens a live link with its own credential and reports presence', async () => {
    const { frame } = await connect();
    expect(await frame()).toEqual({
      type: 'auth-ok',
      agentId: 'agent-1',
      features: ['approvals', 'checkpoints', 'egress'],
    });
    expect(await isExternalAgentReachable('agent-1')).toBe(true);
  });

  it('refuses another credential, and closes the socket', async () => {
    const { frame, closed } = await connect('gxa_someone-else');
    expect(await frame()).toEqual({ type: 'auth-error', reason: 'invalid_credential' });
    await closed;
    expect(await isExternalAgentReachable('agent-1')).toBe(false);
  });

  it('never opens a link that has a credential with the owner’s Oxy session', async () => {
    expect(await firstFrame({ token: 'tok-nate', agentId: 'agent-1' })).toEqual({
      type: 'auth-error',
      reason: 'invalid_credential',
    });
  });

  it('refuses an agent with no live link', async () => {
    expect(await firstFrame({ credential: CREDENTIAL, agentId: 'agent-404' })).toEqual({
      type: 'auth-error',
      reason: 'unknown_agent',
    });
  });

  it('opens a link paired before credentials with its owner’s session, and nobody else’s', async () => {
    state.links.set('legacy', linkOf('legacy', null));
    expect(await firstFrame({ token: 'tok-eve', agentId: 'legacy' })).toEqual({
      type: 'auth-error',
      reason: 'invalid_credential',
    });
    expect(await firstFrame({ token: 'nope', agentId: 'legacy' })).toEqual({
      type: 'auth-error',
      reason: 'invalid_credential',
    });
    expect(await firstFrame({ credential: CREDENTIAL, agentId: 'legacy' })).toEqual({
      type: 'auth-error',
      reason: 'invalid_credential',
    });
    expect(await firstFrame({ token: 'tok-nate', agentId: 'legacy' })).toEqual({
      type: 'auth-ok',
      agentId: 'legacy',
      features: ['approvals', 'checkpoints', 'egress'],
    });
  });

  it('closes a socket that never authenticates, once its time is up', async () => {
    const { ws, closed, roundTrip } = await open();
    vi.advanceTimersByTime(AUTH_TIMEOUT_MS - 1);
    await roundTrip();
    expect(ws.readyState).toBe(WebSocket.OPEN);
    vi.advanceTimersByTime(1);
    expect(await closed).toBe(4001);
  });

  it('streams a turn: deltas are surfaced and end resolves with the full text', async () => {
    const { ws, frame } = await connect();
    await frame();
    const deltas: string[] = [];
    const turn = runExternalTurn({
      agentId: 'agent-1',
      task: 'say hi',
      history: [{ role: 'user', content: 'earlier' }],
      onDelta: (t) => deltas.push(t),
    });
    const asked = (await frame('turn')) as { turnId: string; task: string };
    expect(asked.task).toBe('say hi');
    ws.send(JSON.stringify({ type: 'delta', turnId: asked.turnId, text: 'Hel' }));
    ws.send(JSON.stringify({ type: 'delta', turnId: asked.turnId, text: 'lo' }));
    ws.send(JSON.stringify({ type: 'end', turnId: asked.turnId }));
    await expect(turn).resolves.toEqual({ response: 'Hello' });
    expect(deltas).toEqual(['Hel', 'lo']);
  });

  it('carries the folder of a session in the turn frame, and none for a turn without one', async () => {
    const { ws, frames, frame } = await connect();
    await frame();
    const withFolder = runExternalTurn({
      agentId: 'agent-1',
      task: 'a',
      history: [],
      threadKey: 'c-1',
      cwd: '/home/ana/app',
    });
    const first = (await frame('turn')) as { turnId: string; cwd?: string };
    expect(first.cwd).toBe('/home/ana/app');
    ws.send(JSON.stringify({ type: 'end', turnId: first.turnId, text: 'ok' }));
    await withFolder;

    frames.length = 0;
    const plain = runExternalTurn({ agentId: 'agent-1', task: 'b', history: [] });
    const second = (await frame('turn')) as { turnId: string };
    expect(second).not.toHaveProperty('cwd');
    ws.send(JSON.stringify({ type: 'end', turnId: second.turnId, text: 'ok' }));
    await plain;
  });

  it('asks the daemon for its CLI’s sessions and keeps only well-formed entries', async () => {
    const { ws, frame } = await connect();
    await frame();
    const listing = listSessionsOf('agent-1');
    const ask = (await frame('list-sessions')) as { requestId: string };
    ws.send(
      JSON.stringify({
        type: 'sessions',
        requestId: ask.requestId,
        sessions: [
          { id: 'good-session-1', cwd: '/w', title: 'fix it', updatedAt: 5 },
          { id: '--bad; id', cwd: '/w', title: 'x', updatedAt: 1 },
          { id: 'no-folder-0001', cwd: '', title: 'x', updatedAt: 1 },
          { id: 'nul-folder-001', cwd: '/a\0b', title: 'x', updatedAt: 1 },
          'junk',
          { id: 'no-title-00001', cwd: '/w', updatedAt: 'soon' },
        ],
        roots: ['/home/ana/code', 'relative/path', '', 7, '/a\0b', '~/work', '/home/ana/code'],
      }),
    );
    await expect(listing).resolves.toEqual({
      sessions: [
        { id: 'good-session-1', cwd: '/w', title: 'fix it', updatedAt: 5 },
        { id: 'no-title-00001', cwd: '/w', title: 'no-title', updatedAt: 0 },
      ],
      roots: ['/home/ana/code', '~/work'],
    });
  });

  it('ignores a listing for a request that is not its own, and fails when nobody is connected', async () => {
    const { ws, frame } = await connect();
    await frame();
    ws.send(JSON.stringify({ type: 'sessions', requestId: 'never-asked', sessions: [] }));
    await expect(listSessionsOf('agent-9')).rejects.toThrow(/not connected/);
  });

  it('fails a pending listing when the daemon drops', async () => {
    const { ws, frame } = await connect();
    await frame();
    const listing = listSessionsOf('agent-1');
    await frame('list-sessions');
    ws.close();
    await expect(listing).rejects.toThrow(/disconnected/);
  });

  it('surfaces the tools the daemon reports, validated, tagged with their own turn only', async () => {
    const { ws, frame } = await connect();
    await frame();
    const seen: unknown[] = [];
    const turn = runExternalTurn({
      agentId: 'agent-1',
      task: 'a',
      history: [],
      onActivity: (a) => seen.push(a),
    });
    const { turnId } = (await frame('turn')) as { turnId: string };
    const send = (activity: unknown, id = turnId) =>
      ws.send(JSON.stringify({ type: 'activity', turnId: id, activity }));
    send({ id: 'a', tool: 'Read', summary: '/w/a.txt', status: 'running' });
    send({ id: 'a', tool: 'Read', summary: 'x'.repeat(500), status: 'done' });
    send({ id: 'b', tool: 'Bash', status: 'exploded' });
    send({ id: '', tool: 'Bash', status: 'running' });
    send({ tool: 'Bash', status: 'running' });
    send('junk');
    send({ id: 'c', tool: 'Bash', status: 'running' }, 'another-turn');
    ws.send(JSON.stringify({ type: 'end', turnId, text: 'ok' }));
    await turn;
    expect(seen).toEqual([
      { id: 'a', tool: 'Read', summary: '/w/a.txt', status: 'running' },
      { id: 'a', tool: 'Read', summary: 'x'.repeat(200), status: 'done' },
    ]);
  });

  it('carries the patch of the files an edit changed, normalised, on the call that finishes', async () => {
    const { ws, frame } = await connect();
    await frame();
    const seen: ExternalActivity[] = [];
    const turn = runExternalTurn({
      agentId: 'agent-1',
      task: 'a',
      history: [],
      cwd: '/work/app',
      onActivity: (a) => seen.push(a),
    });
    const { turnId } = (await frame('turn')) as { turnId: string };
    const send = (activity: unknown) =>
      ws.send(JSON.stringify({ type: 'activity', turnId, activity }));
    const edit = {
      id: 'e',
      tool: 'Edit',
      summary: 'a.ts',
      diff: '@@ -1,2 +1,2 @@\n a\n-b\n+c\n',
      changes: [{ path: '/work/app/src/a.ts', operation: 'update' }],
    };
    // A call still running has no final patch; the one that finishes does.
    send({ ...edit, status: 'running' });
    send({ ...edit, status: 'done' });
    send({ id: 'f', tool: 'Edit', status: 'done', changes: 'not a list' });
    ws.send(JSON.stringify({ type: 'end', turnId, text: 'ok' }));
    await turn;
    expect(seen).toEqual([
      { id: 'e', tool: 'Edit', summary: 'a.ts', status: 'running' },
      {
        id: 'e',
        tool: 'Edit',
        summary: 'a.ts',
        status: 'done',
        changes: [
          {
            path: 'src/a.ts',
            operation: 'update',
            binary: false,
            additions: 1,
            deletions: 1,
            patch:
              'diff --git a/src/a.ts b/src/a.ts\n--- a/src/a.ts\n+++ b/src/a.ts\n@@ -1,2 +1,2 @@\n a\n-b\n+c\n',
          },
        ],
      },
      { id: 'f', tool: 'Edit', status: 'done' },
    ]);
  });

  it('carries a command’s output and exit code, bounded, and drops what is not text or a number', async () => {
    const { ws, frame } = await connect();
    await frame();
    const seen: unknown[] = [];
    const turn = runExternalTurn({
      agentId: 'agent-1',
      task: 'a',
      history: [],
      onActivity: (a) => seen.push(a),
    });
    const { turnId } = (await frame('turn')) as { turnId: string };
    const send = (activity: unknown) =>
      ws.send(JSON.stringify({ type: 'activity', turnId, activity }));
    send({ id: 'a', tool: 'Bash', status: 'running', outputDelta: 'PASS\n' });
    send({
      id: 'a',
      tool: 'Bash',
      status: 'error',
      output: `${'x'.repeat(EXTERNAL_OUTPUT_FRAME_CHARS)}END`,
      exitCode: 1,
    });
    send({ id: 'b', tool: 'Bash', status: 'done', outputDelta: 42, output: '', exitCode: 1.5 });
    ws.send(JSON.stringify({ type: 'end', turnId, text: 'ok' }));
    await turn;
    expect(seen[0]).toEqual({ id: 'a', tool: 'Bash', status: 'running', outputDelta: 'PASS\n' });
    const last = seen[1] as { output: string; exitCode: number };
    expect(last.output).toHaveLength(EXTERNAL_OUTPUT_FRAME_CHARS);
    expect(last.output.endsWith('END')).toBe(true);
    expect(last.exitCode).toBe(1);
    expect(seen[2]).toEqual({ id: 'b', tool: 'Bash', status: 'done' });
  });

  it('surfaces a permission question and its closing, validated, and carries the answer to the daemon', async () => {
    const { ws, frame } = await connect();
    await frame();
    const events = waitable<unknown>();
    const turn = runExternalTurn({
      agentId: 'agent-1',
      task: 'a',
      history: [],
      onApproval: (e) => events.push(e),
    });
    const { turnId } = (await frame('turn')) as { turnId: string };
    const requestId = '11111111-2222-4333-8444-555555555555';
    const expiresAt = new Date(Date.now() + 60_000).toISOString();
    const send = (frame: object) => ws.send(JSON.stringify(frame));
    send({
      type: 'approval-request',
      turnId,
      requestId,
      tool: 'Bash',
      summary: 'x'.repeat(500),
      expiresAt,
    });
    send({ type: 'approval-request', turnId, requestId: 'not-a-uuid', tool: 'Bash', expiresAt });
    send({ type: 'approval-request', turnId, requestId, tool: '', expiresAt });
    send({ type: 'approval-request', turnId, requestId, tool: 'Bash', expiresAt: 'tomorrow-ish' });
    send({ type: 'approval-request', turnId: 'another-turn', requestId, tool: 'Bash', expiresAt });
    send({ type: 'approval-resolved', turnId, requestId, decision: 'allow' });
    send({ type: 'approval-resolved', turnId, requestId, decision: 'whatever' });
    await events.count(2);

    answerExternalApproval('agent-1', requestId, { decision: 'allow' });
    expect(await frame('approval')).toEqual({
      type: 'approval',
      requestId,
      decision: 'allow',
    });

    send({ type: 'end', turnId, text: 'ok' });
    await turn;
    expect(events.items).toEqual([
      { kind: 'request', requestId, tool: 'Bash', summary: 'x'.repeat(200), expiresAt },
      { kind: 'resolved', requestId, decision: 'allow' },
    ]);
  });

  it("passes the agent's own options through and tells the daemon what the person chose", async () => {
    const { ws, frame } = await connect();
    await frame();
    const events = waitable<unknown>();
    const turn = runExternalTurn({
      agentId: 'agent-1',
      task: 'a',
      history: [],
      onApproval: (e) => events.push(e),
    });
    const { turnId } = (await frame('turn')) as { turnId: string };
    const requestId = '11111111-2222-4333-8444-555555555555';
    ws.send(
      JSON.stringify({
        type: 'approval-request',
        turnId,
        requestId,
        tool: 'Bash',
        expiresAt: new Date(Date.now() + 60_000).toISOString(),
        options: [
          { id: 'opt-1', kind: 'allow', label: 'Run it' },
          { id: 'opt-2', kind: 'nonsense', label: 'Dropped' },
          { id: 'opt-3', kind: 'deny' },
        ],
      }),
    );
    expect(await events.first()).toMatchObject({
      options: [
        { id: 'opt-1', kind: 'allow', label: 'Run it' },
        { id: 'opt-3', kind: 'deny' },
      ],
    });

    answerExternalApproval('agent-1', requestId, {
      decision: 'deny',
      outcome: 'cancel',
      optionId: 'opt-3',
      feedback: 'Not in this repo',
    });
    expect(await frame('approval')).toEqual({
      type: 'approval',
      requestId,
      decision: 'deny',
      outcome: 'cancel',
      optionId: 'opt-3',
      feedback: 'Not in this repo',
    });
    ws.send(JSON.stringify({ type: 'end', turnId, text: 'ok' }));
    await turn;
  });
  it('fails a turn when the daemon reports an error', async () => {
    const { ws, frame } = await connect();
    await frame();
    const turn = runExternalTurn({ agentId: 'agent-1', task: 'x', history: [] });
    const { turnId } = (await frame('turn')) as { turnId: string };
    ws.send(JSON.stringify({ type: 'error', turnId, message: 'codex exited 1' }));
    await expect(turn).rejects.toThrow('codex exited 1');
  });

  it('answers offline without hanging when nobody is connected', async () => {
    await expect(runExternalTurn({ agentId: 'agent-1', task: 'x', history: [] })).rejects.toThrow(
      /not connected/,
    );
  });

  it('fails an in-flight turn when the daemon drops', async () => {
    const { ws, frame } = await connect();
    await frame();
    const turn = runExternalTurn({ agentId: 'agent-1', task: 'x', history: [] });
    await frame('turn');
    ws.terminate();
    await expect(turn).rejects.toThrow(/disconnected/);
    expect(await isExternalAgentReachable('agent-1')).toBe(false);
  });

  it('times a turn out and tells the daemon to cancel', async () => {
    const { frame } = await connect();
    await frame();
    const turn = runExternalTurn({ agentId: 'agent-1', task: 'x', history: [], timeoutMs: 50 });
    await frame('turn');
    vi.advanceTimersByTime(50);
    await expect(turn).rejects.toThrow(/did not answer/);
    await frame('cancel');
  });

  it('cuts the daemon off on revocation', async () => {
    const { frame, closed } = await connect();
    await frame();
    disconnectExternalAgent('agent-1', { reason: 'revoked' });
    await frame('revoked');
    expect(await closed).toBe(4004);
    expect(await isExternalAgentReachable('agent-1')).toBe(false);
  });

  it('cuts off the daemon of a replaced credential, untold, and keeps one holding the new credential', async () => {
    const old = await connect();
    await old.frame();
    disconnectExternalAgent('agent-1', { reason: 'credential-replaced', credentialHash: 'new' });
    expect(await old.closed).toBe(4003);
    expect(old.frames.some((f) => f.type === 'revoked')).toBe(false);

    state.links.set('agent-1', linkOf('agent-1', 'gxa_new'));
    const fresh = await connect('gxa_new');
    await fresh.frame();
    disconnectExternalAgent('agent-1', {
      reason: 'credential-replaced',
      credentialHash: hashExternalAgentCredential('gxa_new'),
    });
    // Its pong comes back after the relay handled the cut-off: it stayed connected.
    await fresh.roundTrip();
    expect(fresh.ws.readyState).toBe(WebSocket.OPEN);
    expect(await isExternalAgentReachable('agent-1')).toBe(true);
  });

  it('ignores answers for a turn that belongs to another agent', async () => {
    state.links.set('agent-2', linkOf('agent-2', 'gxa_two'));
    const one = await connect(CREDENTIAL, 'agent-1');
    const two = await connect('gxa_two', 'agent-2');
    await Promise.all([one.frame(), two.frame()]);
    const turn = runExternalTurn({ agentId: 'agent-1', task: 'x', history: [] });
    const { turnId } = (await one.frame('turn')) as { turnId: string };
    two.ws.send(JSON.stringify({ type: 'end', turnId, text: 'forged' }));
    // The relay has handled the forged answer before the turn's own agent gives the real one.
    await two.roundTrip();
    one.ws.send(JSON.stringify({ type: 'end', turnId, text: 'real' }));
    await expect(turn).resolves.toEqual({ response: 'real' });
  });
});
