/**
 * A turn's checkpoint and a revert over the daemon's socket (ADR 0052). The rules under test: a
 * checkpoint is kept for the conversation of a turn this socket was sent and no other, even after
 * the turn was stopped; what the daemon claims is read defensively; a revert reaches the daemon and
 * its answer comes back.
 */
import http from 'node:http';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { WebSocket } from 'ws';

const state = vi.hoisted(() => ({
  link: { agentId: 'agent-1', ownerOxyUserId: 'user-nate', credentialHash: '' },
  record: vi.fn(async (_db: unknown, _input: unknown) => {}),
}));

vi.mock('../../socket-session-auth.js', () => ({ authenticateSocketToken: async () => null }));
vi.mock('../../../db/agents/externalEgressRepository.js', async () => ({
  ...(await import('./egress-repository.fake.js')).fakeEgressRepository,
}));
vi.mock('../../../db/index.js', () => ({ getDb: () => ({}) }));
vi.mock('../../../db/agents/externalAgentRepository.js', () => ({
  findExternalLink: async () => state.link,
  markExternalLinkConnected: async () => undefined,
}));

import { routeWebSocketUpgrades } from '../../websocket-upgrades.js';
import { hashExternalAgentCredential } from '../credential.js';
import {
  externalAgentRelayRoute,
  revertExternalCheckpoints,
  runExternalTurn,
  sanitizeCheckpoint,
  sanitizeRevertResult,
  shutdownExternalAgentRelay,
} from '../relay.js';

const CREDENTIAL = 'gxa_agent-1-credential';
const ID = '11111111-2222-3333-4444-555555555555';
const report = {
  id: ID,
  files: 1,
  shared: false,
  rewindable: true,
  changes: [{ path: 'a.txt', operation: 'update' }],
  diff: 'diff --git a/a.txt b/a.txt\n--- a/a.txt\n+++ b/a.txt\n@@ -1 +1 @@\n-one\n+ONE\n',
};

let server: http.Server;
let ws: WebSocket;
let frames: Record<string, unknown>[];

async function waitFor(check: () => boolean, ms = 2000): Promise<void> {
  const deadline = Date.now() + ms;
  while (!check()) {
    if (Date.now() > deadline) throw new Error('timed out waiting');
    await new Promise((r) => setTimeout(r, 10));
  }
}
const frame = (type: string) => frames.find((f) => f.type === type);
const send = (value: unknown) => ws.send(JSON.stringify(value));
const settled = () => new Promise((r) => setTimeout(r, 50));

beforeEach(async () => {
  state.record.mockClear();
  state.link.credentialHash = hashExternalAgentCredential(CREDENTIAL);
  server = http.createServer();
  routeWebSocketUpgrades(server, {
    socketIoPath: '/socket.io/',
    routes: [externalAgentRelayRoute(undefined, { bus: null, recordCheckpoint: state.record })],
  });
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  const { port } = server.address() as { port: number };
  frames = [];
  ws = new WebSocket(`ws://127.0.0.1:${port}/ws/external-agent`);
  ws.on('message', (data) => frames.push(JSON.parse(data.toString())));
  await new Promise<void>((resolve) => ws.on('open', () => resolve()));
  send({ type: 'auth', agentId: 'agent-1', credential: CREDENTIAL });
  await waitFor(() => frame('auth-ok') !== undefined);
});

afterEach(async () => {
  ws.terminate();
  shutdownExternalAgentRelay();
  await new Promise<void>((resolve) => server.close(() => resolve()));
});

describe('checkpoints over the relay', () => {
  it('tells the daemon it keeps them', () => {
    expect(frame('auth-ok')?.features).toContain('checkpoints');
  });

  it('keeps one for the conversation of the turn it was sent, and tells that turn', async () => {
    const seen = vi.fn();
    const turn = runExternalTurn({
      agentId: 'agent-1',
      task: 'edit',
      history: [],
      threadKey: 'conv-1',
      onCheckpoint: seen,
    });
    await waitFor(() => frame('turn') !== undefined);
    const turnId = frame('turn')?.turnId;
    send({ type: 'checkpoint', turnId, checkpoint: report });
    // A second claim for the same turn is not kept.
    send({ type: 'checkpoint', turnId, checkpoint: report });
    send({ type: 'end', turnId, text: 'done' });
    await turn;

    expect(seen).toHaveBeenCalledTimes(1);
    expect(state.record).toHaveBeenCalledTimes(1);
    expect(state.record.mock.calls[0]?.[1]).toMatchObject({
      agentId: 'agent-1',
      ownerOxyUserId: 'user-nate',
      conversationId: 'conv-1',
      id: ID,
      shared: false,
      rewindable: true,
      changes: [{ path: 'a.txt', operation: 'update', additions: 1, deletions: 1 }],
    });
  });

  it('keeps the checkpoint of a stopped turn', async () => {
    const stop = new AbortController();
    const turn = runExternalTurn({
      agentId: 'agent-1',
      task: 'edit',
      history: [],
      threadKey: 'conv-1',
      signal: stop.signal,
    });
    await waitFor(() => frame('turn') !== undefined);
    stop.abort();
    await expect(turn).rejects.toThrow('Aborted');
    send({ type: 'checkpoint', turnId: frame('turn')?.turnId, checkpoint: report });
    await waitFor(() => state.record.mock.calls.length > 0);
    expect(state.record.mock.calls[0]?.[1]).toMatchObject({ conversationId: 'conv-1' });
  });

  it('keeps none for a turn it never sent, or one of no conversation', async () => {
    send({ type: 'checkpoint', turnId: 'invented', checkpoint: report });
    const turn = runExternalTurn({ agentId: 'agent-1', task: 'room', history: [] });
    await waitFor(() => frame('turn') !== undefined);
    const turnId = frame('turn')?.turnId;
    send({ type: 'checkpoint', turnId, checkpoint: report });
    send({ type: 'end', turnId, text: 'done' });
    await turn;
    await settled();
    expect(state.record).not.toHaveBeenCalled();
  });

  it('carries a revert to the daemon and its answer back', async () => {
    const answer = revertExternalCheckpoints('agent-1', {
      conversationId: 'conv-1',
      cwd: '/home/nate/project',
      checkpointIds: [ID],
    });
    await waitFor(() => frame('revert') !== undefined);
    expect(frame('revert')).toMatchObject({
      conversationId: 'conv-1',
      cwd: '/home/nate/project',
      checkpointIds: [ID],
    });
    send({ type: 'reverted', requestId: frame('revert')?.requestId, ok: true, paths: ['a.txt'] });
    await expect(answer).resolves.toEqual({ ok: true, paths: ['a.txt'] });
  });

  it('fails a revert whose daemon goes away', async () => {
    const answer = revertExternalCheckpoints('agent-1', {
      conversationId: 'conv-1',
      checkpointIds: [ID],
    });
    const failed = expect(answer).rejects.toThrow('disconnected');
    await waitFor(() => frame('revert') !== undefined);
    ws.close();
    await failed;
  });
});

describe('what a daemon claims', () => {
  it('counts a missing claim against reverting', () => {
    const { shared, rewindable, ...bare } = report;
    expect(sanitizeCheckpoint(bare)).toMatchObject({ shared: true, rewindable: false });
  });

  it('reads no checkpoint without a well formed id and files', () => {
    expect(sanitizeCheckpoint({ ...report, id: '../x' })).toBeNull();
    expect(sanitizeCheckpoint({ ...report, changes: [], diff: '' })).toBeNull();
    expect(sanitizeCheckpoint(null)).toBeNull();
  });

  it('keeps the lines of a file sent without its patch', () => {
    const checkpoint = sanitizeCheckpoint({
      ...report,
      files: 400,
      diff: '',
      changes: [
        { path: 'big.txt', operation: 'add', truncated: true, additions: 9000, deletions: 0 },
      ],
    });
    expect(checkpoint?.files).toBe(400);
    expect(checkpoint?.changes).toEqual([
      {
        path: 'big.txt',
        operation: 'add',
        binary: false,
        additions: 9000,
        deletions: 0,
        truncated: true,
      },
    ]);
  });

  it('reads an unknown refusal as a failure', () => {
    expect(sanitizeRevertResult({ ok: false, reason: 'because' })).toEqual({
      ok: false,
      reason: 'failed',
    });
    expect(sanitizeRevertResult({ ok: 'yes' })).toEqual({ ok: false, reason: 'failed' });
  });
});
