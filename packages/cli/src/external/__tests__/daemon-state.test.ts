import { WebSocketServer, type WebSocket as ServerSocket } from 'ws';
import { afterEach, describe, expect, it } from 'vitest';
import { startDaemon, type Daemon } from '../daemon.js';
import type { DaemonStateEvent } from '../status-file.js';
import type { ExternalRuntime } from '../types.js';

/** What the daemon reports for the status file: its connection coming up, going down, being refused. */
let wss: WebSocketServer | undefined;
let daemon: Daemon | undefined;
const peers: ServerSocket[] = [];

afterEach(async () => {
  daemon?.stop();
  for (const peer of peers.splice(0)) peer.terminate();
  await new Promise<void>((resolve) => (wss ? wss.close(() => resolve()) : resolve()));
  wss = undefined;
});

const runtime: ExternalRuntime = {
  run: async () => '',
} as unknown as ExternalRuntime;

async function serverReplying(reply: (frame: Record<string, unknown>) => Record<string, unknown>) {
  wss = new WebSocketServer({ port: 0, host: '127.0.0.1' });
  await new Promise<void>((resolve) => wss?.once('listening', resolve));
  wss.on('connection', (ws) => {
    peers.push(ws);
    ws.on('message', (data) => {
      const frame = JSON.parse(data.toString()) as Record<string, unknown>;
      if (frame.type === 'auth') ws.send(JSON.stringify(reply(frame)));
    });
  });
  return `ws://127.0.0.1:${(wss.address() as { port: number }).port}`;
}

const until = async (check: () => boolean) => {
  const deadline = Date.now() + 3000;
  while (!check()) {
    if (Date.now() > deadline) throw new Error('timed out');
    await new Promise((r) => setTimeout(r, 10));
  }
};

const start = (wsUrl: string, events: DaemonStateEvent[]) => {
  daemon = startDaemon({
    wsUrl,
    agentId: 'a1',
    agentName: 'Codex · desk',
    runtime,
    cwd: '/tmp',
    write: false,
    credential: 'gxa_a1',
    minBackoffMs: 20,
    maxBackoffMs: 40,
    onState: (event) => events.push(event),
  });
};

describe('daemon state events', () => {
  it('reports connected, then disconnected when the socket drops', async () => {
    const url = await serverReplying((frame) => ({ type: 'auth-ok', agentId: frame.agentId }));
    const events: DaemonStateEvent[] = [];
    start(url, events);
    await until(() => events.some((e) => e.type === 'connected'));
    peers[0]?.terminate();
    await until(() => events.some((e) => e.type === 'disconnected'));
  });

  it('reports a refusal as an error, and a replaced credential as replaced', async () => {
    const url = await serverReplying(() => ({ type: 'auth-error', reason: 'invalid_credential' }));
    const events: DaemonStateEvent[] = [];
    start(url, events);
    await until(() => events.some((e) => e.type === 'replaced'));
    expect(events[0]).toEqual({
      type: 'error',
      message: 'Gemies refused the connection: invalid_credential',
    });
  });

  it('reports an unreachable Gemies as an error', async () => {
    const events: DaemonStateEvent[] = [];
    start('ws://127.0.0.1:1', events);
    await until(() => events.some((e) => e.type === 'error'));
    expect(events.find((e) => e.type === 'error')).toMatchObject({
      message: expect.stringContaining('Could not reach Gemies'),
    });
  });
});
