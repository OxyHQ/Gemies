/** Checkpoints and reverts as the daemon carries them (Gemies ADR 0052). */
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { WebSocketServer, type WebSocket as ServerSocket } from 'ws';
import { startDaemon, type Daemon } from '../../external/daemon.js';
import type { SessionStore } from '../../external/state.js';
import type { ExternalRuntime, RuntimeRun } from '../../external/types.js';
import { createRepo, type Repo } from './repo.js';

let repo: Repo;
let wss: WebSocketServer;
let url: string;
let peers: ServerSocket[] = [];
let received: Record<string, unknown>[] = [];
let features: string[] = ['checkpoints'];
let daemon: Daemon | undefined;

beforeEach(async () => {
  repo = createRepo();
  peers = [];
  received = [];
  features = ['checkpoints'];
  wss = new WebSocketServer({ port: 0, host: '127.0.0.1' });
  await new Promise<void>((resolve) => wss.once('listening', resolve));
  url = `ws://127.0.0.1:${(wss.address() as { port: number }).port}`;
  wss.on('connection', (ws) => {
    peers.push(ws);
    ws.on('message', (data) => {
      const frame = JSON.parse(data.toString()) as Record<string, unknown>;
      received.push(frame);
      if (frame.type === 'auth') {
        ws.send(JSON.stringify({ type: 'auth-ok', agentId: frame.agentId, features }));
      }
    });
  });
});

afterEach(async () => {
  daemon?.stop();
  for (const peer of peers) peer.terminate();
  await new Promise<void>((resolve) => wss.close(() => resolve()));
  repo.destroy();
});

async function until(check: () => boolean, ms = 10_000): Promise<void> {
  const deadline = Date.now() + ms;
  while (!check()) {
    if (Date.now() > deadline) throw new Error('timed out');
    await new Promise((r) => setTimeout(r, 10));
  }
}

const frame = (type: string) => received.find((f) => f.type === type);
const types = () => received.map((f) => f.type);

const sessions = new Map<string, string>();
const store: SessionStore = {
  get: (key) => sessions.get(key),
  set: (key, id) => void sessions.set(key, id),
  delete: (key) => void sessions.delete(key),
};

/** A CLI that edits a file, keeps a session, and answers. */
const editing = (fail = false): ExternalRuntime => ({
  resumes: true,
  async run({ onSession }: RuntimeRun) {
    onSession?.('session-1');
    repo.write('a.txt', 'ONE\n');
    if (fail) throw new Error('the CLI broke');
    return 'done';
  },
});

async function turn(runtime: ExternalRuntime, extra: { write?: boolean; resumeId?: string } = {}) {
  sessions.clear();
  daemon = startDaemon({
    wsUrl: url,
    agentId: 'agent-1',
    agentName: 'Codex · laptop',
    runtime,
    cwd: repo.dir,
    write: extra.write ?? true,
    credential: 'gxa_agent-1',
    sessions: store,
  });
  await until(() => peers.length > 0 && frame('auth') !== undefined);
  await new Promise((r) => setTimeout(r, 20));
  peers[0]?.send(
    JSON.stringify({
      type: 'turn',
      turnId: 'turn-1',
      task: 'edit',
      history: [],
      threadKey: 'conversation-1',
      ...(extra.resumeId ? { resumeId: extra.resumeId } : {}),
    }),
  );
  await until(() => frame('end') !== undefined || frame('error') !== undefined);
}

describe('daemon checkpoints', () => {
  it('reports what a write turn changed before it ends, and reverts it on request', async () => {
    await turn(editing());
    expect(types()).toEqual(['auth', 'checkpoint', 'end']);
    const checkpoint = frame('checkpoint')?.checkpoint as { id: string; rewindable: boolean };
    expect(checkpoint).toMatchObject({
      changes: [{ path: 'a.txt', operation: 'update' }],
      shared: false,
      rewindable: true,
    });
    expect(sessions.get('agent-1:conversation-1')).toBe('session-1');

    peers[0]?.send(
      JSON.stringify({
        type: 'revert',
        requestId: 'revert-1',
        conversationId: 'conversation-1',
        checkpointIds: [checkpoint.id],
      }),
    );
    await until(() => frame('reverted') !== undefined);
    expect(frame('reverted')).toEqual({
      type: 'reverted',
      requestId: 'revert-1',
      ok: true,
      paths: ['a.txt'],
    });
    expect(repo.read('a.txt')).toBe('one\n');
    // The CLI starts the conversation again, without the reverted turn.
    expect(sessions.has('agent-1:conversation-1')).toBe(false);
  });

  it('keeps the session, and the files, when a revert is refused', async () => {
    await turn(editing());
    const checkpoint = frame('checkpoint')?.checkpoint as { id: string };
    repo.write('a.txt', 'the person’s edit\n');
    peers[0]?.send(
      JSON.stringify({
        type: 'revert',
        requestId: 'revert-1',
        conversationId: 'conversation-1',
        checkpointIds: [checkpoint.id],
      }),
    );
    await until(() => frame('reverted') !== undefined);
    expect(frame('reverted')).toMatchObject({ ok: false, reason: 'conflict' });
    expect(sessions.has('agent-1:conversation-1')).toBe(true);
    expect(repo.read('a.txt')).toBe('the person’s edit\n');
  });

  it('refuses a folder this computer does not allow', async () => {
    await turn(editing());
    peers[0]?.send(
      JSON.stringify({
        type: 'revert',
        requestId: 'revert-1',
        conversationId: 'conversation-1',
        cwd: '/',
        checkpointIds: ['x'],
      }),
    );
    await until(() => frame('reverted') !== undefined);
    expect(frame('reverted')).toMatchObject({ ok: false, reason: 'folder' });
  });

  it('reports the changes of a turn that failed', async () => {
    await turn(editing(true));
    expect(types()).toEqual(['auth', 'checkpoint', 'error']);
  });

  it('says a terminal session cannot be taken back', async () => {
    await turn(editing(), { resumeId: 'terminal-session-1' });
    expect(frame('checkpoint')?.checkpoint).toMatchObject({ rewindable: false });
  });

  it('takes none for a read-only agent', async () => {
    await turn(editing(), { write: false });
    expect(types()).toEqual(['auth', 'end']);
  });

  it('takes none for a Gemies that keeps none', async () => {
    features = [];
    await turn(editing());
    expect(types()).toEqual(['auth', 'end']);
  });
});
