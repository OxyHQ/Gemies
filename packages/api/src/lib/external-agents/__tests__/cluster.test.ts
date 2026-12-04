/**
 * Two relays sharing one bus behave like two API instances sharing Redis: the daemon is connected to
 * A, the turn starts on B (ADR 0030).
 */
import http from 'node:http';
import { WebSocket } from 'ws';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const state = vi.hoisted(() => ({
  links: new Map<string, { agentId: string; ownerOxyUserId: string; credentialHash: string }>(),
}));

vi.mock('../../../db/agents/externalEgressRepository.js', async () => ({
  ...(await import('./egress-repository.fake.js')).fakeEgressRepository,
}));
vi.mock('../../../db/index.js', () => ({ getDb: () => ({}) }));
vi.mock('../../../db/agents/externalAgentRepository.js', () => ({
  findExternalLink: async (_db: unknown, agentId: string) => state.links.get(agentId),
  markExternalLinkConnected: async () => undefined,
}));
vi.mock('../../logger.js', () => {
  const child = { info: vi.fn(), warn: vi.fn(), error: vi.fn(), debug: vi.fn() };
  return { log: { general: child } };
});

import { hashExternalAgentCredential } from '../credential.js';
import type { EgressDependencies } from '../egress-carrier.js';
import { createMemoryClusterBus } from './memory-cluster-bus.js';
import { createExternalAgentRelay, type ExternalAgentRelay } from '../relay.js';
import { routeWebSocketUpgrades } from '../../websocket-upgrades.js';

const CREDENTIAL = 'gxa_agent-1-credential';
let a: ExternalAgentRelay;
let b: ExternalAgentRelay;
let server: http.Server;
let port: number;
const sockets: WebSocket[] = [];

beforeEach(async () => {
  state.links.set('agent-1', {
    agentId: 'agent-1',
    ownerOxyUserId: 'user-nate',
    credentialHash: hashExternalAgentCredential(CREDENTIAL),
  });
  const bus = createMemoryClusterBus();
  a = createExternalAgentRelay({ bus, remoteAckTimeoutMs: 150 });
  b = createExternalAgentRelay({ bus, remoteAckTimeoutMs: 150 });
  server = http.createServer();
  routeWebSocketUpgrades(server, { socketIoPath: '/socket.io/', routes: [a.route] });
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  port = (server.address() as { port: number }).port;
  // let both relays finish subscribing
  await new Promise((r) => setTimeout(r, 10));
});

afterEach(async () => {
  for (const socket of sockets.splice(0)) socket.terminate();
  a.shutdown();
  b.shutdown();
  await new Promise<void>((resolve) => server.close(() => resolve()));
});

async function waitFor(check: () => boolean, ms = 2000): Promise<void> {
  const deadline = Date.now() + ms;
  while (!check()) {
    if (Date.now() > deadline) throw new Error('timed out waiting');
    await new Promise((r) => setTimeout(r, 5));
  }
}

async function daemonOnA() {
  const ws = new WebSocket(`ws://127.0.0.1:${port}/ws/external-agent`);
  const frames: Record<string, unknown>[] = [];
  ws.on('message', (d) => frames.push(JSON.parse(d.toString())));
  sockets.push(ws);
  await new Promise<void>((resolve) => ws.on('open', () => resolve()));
  ws.send(JSON.stringify({ type: 'auth', credential: CREDENTIAL, agentId: 'agent-1' }));
  await waitFor(() => frames.some((f) => f.type === 'auth-ok'));
  return { ws, frames };
}

describe('turns across instances', () => {
  it('reports an agent connected to A as reachable from B, and offline when it leaves', async () => {
    expect(await b.isReachable('agent-1')).toBe(false);
    const { ws } = await daemonOnA();
    expect(await b.isReachable('agent-1')).toBe(true);
    ws.close();
    await waitFor(() => ws.readyState === WebSocket.CLOSED);
    for (let i = 0; i < 100 && (await b.isReachable('agent-1')); i++) {
      await new Promise((r) => setTimeout(r, 5));
    }
    expect(await b.isReachable('agent-1')).toBe(false);
  });

  it('runs a turn started on B through the daemon connected to A, streaming back', async () => {
    const { ws, frames } = await daemonOnA();
    const deltas: string[] = [];
    const turn = b.runTurn({
      agentId: 'agent-1',
      task: 'say hi',
      history: [{ role: 'user', content: 'earlier' }],
      onDelta: (t) => deltas.push(t),
    });
    await waitFor(() => frames.some((f) => f.type === 'turn'));
    const frame = frames.find((f) => f.type === 'turn') as {
      turnId: string;
      task: string;
      history: unknown[];
    };
    expect(frame.task).toBe('say hi');
    expect(frame.history).toHaveLength(1);
    ws.send(JSON.stringify({ type: 'delta', turnId: frame.turnId, text: 'Hel' }));
    ws.send(JSON.stringify({ type: 'delta', turnId: frame.turnId, text: 'lo' }));
    ws.send(JSON.stringify({ type: 'end', turnId: frame.turnId, text: 'Hello' }));
    await expect(turn).resolves.toEqual({ response: 'Hello' });
    expect(deltas).toEqual(['Hel', 'lo']);
  });

  it('hands the folder of a session across instances', async () => {
    const { ws, frames } = await daemonOnA();
    const turn = b.runTurn({
      agentId: 'agent-1',
      task: 'a',
      history: [],
      threadKey: 'c-1',
      cwd: '/home/ana/app',
    });
    await waitFor(() => frames.some((f) => f.type === 'turn'));
    const frame = frames.find((f) => f.type === 'turn') as { turnId: string; cwd?: string };
    expect(frame.cwd).toBe('/home/ana/app');
    ws.send(JSON.stringify({ type: 'end', turnId: frame.turnId, text: 'ok' }));
    await turn;
  });

  it('carries the tools of a turn across instances, as they happen', async () => {
    const { ws, frames } = await daemonOnA();
    const seen: unknown[] = [];
    const turn = b.runTurn({
      agentId: 'agent-1',
      task: 'a',
      history: [],
      onActivity: (a) => seen.push(a),
    });
    await waitFor(() => frames.some((f) => f.type === 'turn'));
    const { turnId } = frames.find((f) => f.type === 'turn') as { turnId: string };
    ws.send(
      JSON.stringify({
        type: 'activity',
        turnId,
        activity: { id: 'a', tool: 'Read', summary: '/w/a.txt', status: 'running' },
      }),
    );
    await waitFor(() => seen.length === 1);
    ws.send(JSON.stringify({ type: 'end', turnId, text: 'ok' }));
    await turn;
    expect(seen).toEqual([{ id: 'a', tool: 'Read', summary: '/w/a.txt', status: 'running' }]);
  });

  it('carries a permission question to the instance that asked, and the answer back to the daemon', async () => {
    const { ws, frames } = await daemonOnA();
    const events: unknown[] = [];
    const turn = b.runTurn({
      agentId: 'agent-1',
      task: 'a',
      history: [],
      onApproval: (e) => events.push(e),
    });
    await waitFor(() => frames.some((f) => f.type === 'turn'));
    const { turnId } = frames.find((f) => f.type === 'turn') as { turnId: string };
    const requestId = '11111111-2222-4333-8444-555555555555';
    const expiresAt = new Date(Date.now() + 60_000).toISOString();
    ws.send(
      JSON.stringify({ type: 'approval-request', turnId, requestId, tool: 'Bash', expiresAt }),
    );
    await waitFor(() => events.length === 1);
    expect(events[0]).toEqual({ kind: 'request', requestId, tool: 'Bash', expiresAt });

    // The person answers on B; the daemon is held by A.
    b.answerApproval('agent-1', requestId, { decision: 'deny' });
    await waitFor(() => frames.some((f) => f.type === 'approval'));
    expect(frames.find((f) => f.type === 'approval')).toEqual({
      type: 'approval',
      requestId,
      decision: 'deny',
    });
    ws.send(JSON.stringify({ type: 'end', turnId, text: 'ok' }));
    await turn;
  });

  it('lists a daemon’s sessions from another instance than the one holding it', async () => {
    const { ws, frames } = await daemonOnA();
    const listing = b.listSessions('agent-1');
    await waitFor(() => frames.some((f) => f.type === 'list-sessions'));
    const ask = frames.find((f) => f.type === 'list-sessions') as { requestId: string };
    ws.send(
      JSON.stringify({
        type: 'sessions',
        requestId: ask.requestId,
        sessions: [
          { id: 'good-session-1', cwd: '/w', title: 'fix it', updatedAt: 5 },
          { id: '--bad; id', cwd: '/w', title: 'x', updatedAt: 1 },
        ],
        roots: ['/home/ana/code'],
      }),
    );
    await expect(listing).resolves.toEqual({
      sessions: [{ id: 'good-session-1', cwd: '/w', title: 'fix it', updatedAt: 5 }],
      roots: ['/home/ana/code'],
    });
  });

  it('says offline at once to a listing when no instance holds the agent', async () => {
    await expect(b.listSessions('agent-none')).rejects.toThrow();
  });

  it('carries a daemon error back to the instance that asked', async () => {
    const { ws, frames } = await daemonOnA();
    const turn = b.runTurn({ agentId: 'agent-1', task: 'x', history: [] });
    await waitFor(() => frames.some((f) => f.type === 'turn'));
    const { turnId } = frames.find((f) => f.type === 'turn') as { turnId: string };
    ws.send(JSON.stringify({ type: 'error', turnId, message: 'codex exited 1' }));
    await expect(turn).rejects.toThrow('codex exited 1');
  });

  it('says offline at once when no instance holds the agent', async () => {
    await expect(b.runTurn({ agentId: 'agent-1', task: 'x', history: [] })).rejects.toThrow(
      /not connected/,
    );
  });

  it('says offline when the presence outlived its holder and nobody takes the turn', async () => {
    const bus = createMemoryClusterBus();
    const lonely = createExternalAgentRelay({ bus, remoteAckTimeoutMs: 80 });
    await bus.setPresence('agent-1'); // a crashed instance left its claim behind
    await expect(lonely.runTurn({ agentId: 'agent-1', task: 'x', history: [] })).rejects.toThrow(
      /not connected/,
    );
    lonely.shutdown();
  });

  it('cancels the daemon turn when the asking instance aborts', async () => {
    const { frames } = await daemonOnA();
    const controller = new AbortController();
    const turn = b.runTurn({
      agentId: 'agent-1',
      task: 'x',
      history: [],
      signal: controller.signal,
    });
    await waitFor(() => frames.some((f) => f.type === 'turn'));
    controller.abort();
    await expect(turn).rejects.toThrow('Aborted');
    await waitFor(() => frames.some((f) => f.type === 'cancel'));
  });

  it('revoking from B drops the daemon held by A', async () => {
    const { ws, frames } = await daemonOnA();
    b.disconnect('agent-1', { reason: 'revoked' });
    await waitFor(() => frames.some((f) => f.type === 'revoked'));
    await waitFor(() => ws.readyState === WebSocket.CLOSED);
    expect(await a.isReachable('agent-1')).toBe(false);
  });

  it('reconnecting from B drops a daemon on A holding another credential, and keeps the new one', async () => {
    const { ws, frames } = await daemonOnA();
    b.disconnect('agent-1', {
      reason: 'credential-replaced',
      credentialHash: hashExternalAgentCredential(CREDENTIAL),
    });
    await new Promise((r) => setTimeout(r, 30));
    expect(ws.readyState).toBe(WebSocket.OPEN);

    b.disconnect('agent-1', { reason: 'credential-replaced', credentialHash: 'another' });
    await waitFor(() => ws.readyState === WebSocket.CLOSED);
    // Not told it was revoked: the agent still exists, served from elsewhere.
    expect(frames.some((f) => f.type === 'revoked')).toBe(false);
  });

  it('serves a local turn without the bus', async () => {
    const { ws, frames } = await daemonOnA();
    const turn = a.runTurn({ agentId: 'agent-1', task: 'x', history: [] });
    await waitFor(() => frames.some((f) => f.type === 'turn'));
    const { turnId } = frames.find((f) => f.type === 'turn') as { turnId: string };
    ws.send(JSON.stringify({ type: 'end', turnId, text: 'ok' }));
    await expect(turn).resolves.toEqual({ response: 'ok' });
  });
});

describe('browser routing across instances (ADR 0053)', () => {
  const session = { sessionId: 'a'.repeat(32), secret: 'b'.repeat(64) };
  const input = { userId: 'user-nate', actorId: 'agent:g:user:user-nate', session };

  it('reads from B whether the computer on A allows it, and attaches there', async () => {
    const dialled: string[] = [];
    const closed = vi.fn();
    const dependencies: EgressDependencies = {
      dial: async (actorId) => {
        dialled.push(actorId);
        return {
          send: () => undefined,
          close: closed,
          onFrame: () => undefined,
          onClose: () => undefined,
        };
      },
      activeFor: async () =>
        on ? { computerId: 'agent-1', consentAt: new Date('2026-12-04T09:00:00Z') } : undefined,
      switchOff: async () => true,
      record: async () => undefined,
      bytesSince: async () => 0,
    };
    let on = true;
    const bus = createMemoryClusterBus();
    const holder = createExternalAgentRelay({ bus, egress: dependencies, remoteAckTimeoutMs: 150 });
    const other = createExternalAgentRelay({ bus, egress: dependencies, remoteAckTimeoutMs: 150 });
    const second = http.createServer();
    routeWebSocketUpgrades(second, { socketIoPath: '/socket.io/', routes: [holder.route] });
    await new Promise<void>((resolve) => second.listen(0, '127.0.0.1', resolve));
    await new Promise((r) => setTimeout(r, 10));
    const ws = new WebSocket(
      `ws://127.0.0.1:${(second.address() as { port: number }).port}/ws/external-agent`,
    );
    sockets.push(ws);
    const frames: Record<string, unknown>[] = [];
    ws.on('message', (d, binary) => {
      if (!binary) frames.push(JSON.parse(d.toString()));
    });
    await new Promise<void>((resolve) => ws.on('open', () => resolve()));
    ws.send(JSON.stringify({ type: 'auth', credential: CREDENTIAL, agentId: 'agent-1' }));
    await waitFor(() => frames.some((f) => f.type === 'egress'));

    expect(await other.egressReadiness('agent-1')).toEqual({ online: true, allowed: false });
    await expect(other.attachEgress('agent-1', input)).rejects.toMatchObject({
      code: 'not_allowed_on_computer',
    });
    ws.send(JSON.stringify({ type: 'egress-state', allowed: true }));
    for (let i = 0; i < 200 && !(await other.egressReadiness('agent-1')).allowed; i++) {
      await new Promise((r) => setTimeout(r, 5));
    }
    await other.attachEgress('agent-1', input);
    expect(dialled).toEqual([input.actorId]);

    // The switch changes on B: the tunnel on A ends and the daemon hears it.
    on = false;
    other.refreshEgress('agent-1');
    await waitFor(() => closed.mock.calls.length === 1);
    await waitFor(() => frames.some((f) => f.type === 'egress' && f.active === false));
    await expect(other.attachEgress('agent-1', input)).rejects.toMatchObject({
      code: 'switched_off',
    });

    ws.terminate();
    holder.shutdown();
    other.shutdown();
    await new Promise<void>((resolve) => second.close(() => resolve()));
  });
});
