import { WebSocketServer, type WebSocket as ServerSocket } from 'ws';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { startDaemon, type Daemon } from '../../daemon.js';
import { ChatgptTurnError } from '../errors.js';
import { createChatgptRelay, type ChatgptRelay, type ChatgptTurnInput } from '../relay.js';
import type { ChatgptLocalState, ChatgptStatus } from '../serving.js';
import { fakeFetch, json, tempStore, tokensAt } from './kit.js';

let wss: WebSocketServer;
let url: string;
let peers: ServerSocket[] = [];
let received: Record<string, unknown>[] = [];
let daemon: Daemon | undefined;
let authOk: Record<string, unknown>;

beforeEach(async () => {
  peers = [];
  received = [];
  authOk = {
    type: 'auth-ok',
    agentId: 'agent-1',
    consent: { active: true, version: '2026-12-03.1' },
  };
  wss = new WebSocketServer({ port: 0, host: '127.0.0.1' });
  await new Promise<void>((resolve) => wss.once('listening', resolve));
  url = `ws://127.0.0.1:${(wss.address() as { port: number }).port}`;
  wss.on('connection', (ws) => {
    peers.push(ws);
    ws.on('message', (data) => {
      const frame = JSON.parse(data.toString()) as Record<string, unknown>;
      received.push(frame);
      if (frame.type === 'auth') ws.send(JSON.stringify(authOk));
    });
  });
});

afterEach(async () => {
  daemon?.stop();
  for (const peer of peers) peer.terminate();
  await new Promise<void>((resolve) => wss.close(() => resolve()));
});

async function until(check: () => boolean, ms = 3000): Promise<void> {
  const deadline = Date.now() + ms;
  while (!check()) {
    if (Date.now() > deadline) throw new Error('timed out');
    await new Promise((r) => setTimeout(r, 10));
  }
}

interface Harness {
  local: ChatgptLocalState;
  signedIn: boolean;
  runs: ChatgptTurnInput[];
  /** Resolve a pending run with this text (when `hold` is on). */
  hold: boolean;
  release: (() => void)[];
  failWith?: ChatgptTurnError;
  statuses: ChatgptStatus[];
}

function start(harness: Harness, extra: Partial<Parameters<typeof startDaemon>[0]> = {}) {
  const relay: ChatgptRelay = {
    signedIn: () => harness.signedIn,
    async run(turn) {
      harness.runs.push(turn);
      if (harness.failWith) throw harness.failWith;
      if (harness.hold) {
        await new Promise<void>((resolve, reject) => {
          harness.release.push(resolve);
          turn.signal.addEventListener('abort', () => reject(new Error('aborted')));
        });
      }
      turn.onDelta('hel');
      turn.onDelta('lo');
      return 'hello';
    },
  };
  daemon = startDaemon({
    wsUrl: url,
    agentId: 'agent-1',
    agentName: 'ChatGPT · laptop',
    runtime: { resumes: false, run: () => Promise.reject(new Error('never')) },
    cli: 'chatgpt',
    cwd: '/tmp',
    write: false,
    credential: 'gxa_agent-1',
    minBackoffMs: 20,
    maxBackoffMs: 40,
    chatgpt: {
      relay,
      local: () => harness.local,
      consentPollMs: 20,
      onStatus: (status) => harness.statuses.push(status),
    },
    ...extra,
  });
  return daemon;
}

const harness = (over: Partial<Harness> = {}): Harness => ({
  local: { consentActive: true, ownerUserId: 'user-1' },
  signedIn: true,
  runs: [],
  hold: false,
  release: [],
  statuses: [],
  ...over,
});

const turn = (over: Record<string, unknown> = {}) => ({
  type: 'chatgpt-turn',
  turnId: 't1',
  origin: 'owner-dm',
  userId: 'user-1',
  instructions: 'You are Alia',
  input: [{ role: 'user', content: 'hi' }],
  ...over,
});

const ready = async () => {
  await until(() => peers.length > 0 && received.length > 0);
  // Let the auth-ok land before sending turns.
  await new Promise((r) => setTimeout(r, 40));
};
const send = (frame: Record<string, unknown>) => peers[0]?.send(JSON.stringify(frame));
const frames = (type: string) => received.filter((f) => f.type === type);

describe('chatgpt daemon', () => {
  it('answers an owner turn: deltas, then end with the text; the relay got instructions and input', async () => {
    const h = harness();
    start(h);
    await ready();
    send(turn());
    await until(() => frames('end').length === 1);
    expect(frames('delta').map((f) => f.text)).toEqual(['hel', 'lo']);
    expect(frames('end')[0]).toEqual({ type: 'end', turnId: 't1', text: 'hello' });
    expect(h.runs[0]).toMatchObject({
      instructions: 'You are Alia',
      input: [{ role: 'user', content: 'hi' }],
    });
  });

  const refusals: [string, (h: Harness) => void, Record<string, unknown>, string][] = [
    [
      'local consent is off',
      (h) => (h.local = { ...h.local, consentActive: false }),
      {},
      'consent_inactive',
    ],
    [
      'the origin is not the owner’s chat',
      () => undefined,
      { origin: 'channel' },
      'origin_refused',
    ],
    ['the turn is for another user', () => undefined, { userId: 'user-2' }, 'user_mismatch'],
    ['no owner is stored', (h) => (h.local = { consentActive: true }), {}, 'user_mismatch'],
    ['this computer is signed out', (h) => (h.signedIn = false), {}, 'signin_required'],
  ];
  for (const [name, arrange, frame, code] of refusals) {
    it(`refuses with ${code} and never calls the relay when ${name}`, async () => {
      const h = harness();
      arrange(h);
      start(h);
      await ready();
      send(turn(frame));
      await until(() => frames('error').length === 1);
      expect(frames('error')[0]).toMatchObject({ turnId: 't1', code });
      expect(typeof frames('error')[0]?.message).toBe('string');
      expect(h.runs).toHaveLength(0);
      expect(frames('delta')).toHaveLength(0);
    });
  }

  it('refuses when Gemies says consent is off, or says nothing about it', async () => {
    authOk = {
      type: 'auth-ok',
      agentId: 'agent-1',
      consent: { active: false, version: '2026-12-03.1' },
    };
    const h = harness();
    start(h);
    await ready();
    send(turn());
    await until(() => frames('error').length === 1);
    expect(frames('error')[0]).toMatchObject({ code: 'consent_inactive' });
    daemon?.stop();
    for (const peer of peers) peer.terminate();
    received = [];
    peers = [];
    authOk = { type: 'auth-ok', agentId: 'agent-1' };
    const silent = harness();
    start(silent);
    await ready();
    send(turn());
    await until(() => frames('error').length === 1);
    expect(frames('error')[0]).toMatchObject({ code: 'consent_inactive' });
    expect(silent.runs).toHaveLength(0);
  });

  it('follows consent frames from Gemies, both ways', async () => {
    const h = harness();
    start(h);
    await ready();
    send({ type: 'consent', active: false, version: '2026-12-03.1' });
    await new Promise((r) => setTimeout(r, 30));
    send(turn({ turnId: 'a' }));
    await until(() => frames('error').length === 1);
    expect(frames('error')[0]).toMatchObject({ turnId: 'a', code: 'consent_inactive' });
    send({ type: 'consent', active: true, version: '2026-12-03.1' });
    await new Promise((r) => setTimeout(r, 30));
    send(turn({ turnId: 'b' }));
    await until(() => frames('end').length === 1);
    expect(frames('end')[0]).toMatchObject({ turnId: 'b' });
  });

  it('refuses a plain coding turn: this agent answers chatgpt turns only', async () => {
    const h = harness();
    start(h);
    await ready();
    send({ type: 'turn', turnId: 'p', task: 'x', history: [] });
    await until(() => frames('error').length === 1);
    expect(frames('error')[0]).toMatchObject({ turnId: 'p', code: 'origin_refused' });
    expect(h.runs).toHaveLength(0);
  });

  it('runs two turns at a time and tells a third it is busy', async () => {
    const h = harness({ hold: true });
    start(h);
    await ready();
    for (const id of ['a', 'b', 'c']) send(turn({ turnId: id }));
    await until(() => frames('error').length === 1);
    expect(frames('error')[0]).toMatchObject({ turnId: 'c', code: 'busy' });
    expect(h.runs).toHaveLength(2);
    h.hold = false;
    for (const release of h.release) release();
    await until(() => frames('end').length === 2);
    // A slot is free again.
    send(turn({ turnId: 'd' }));
    await until(() => frames('end').length === 3);
  });

  it('reports a typed relay failure as an error frame with its code', async () => {
    const h = harness({ failWith: new ChatgptTurnError('usage_limit', 'limit reached') });
    start(h);
    await ready();
    send(turn());
    await until(() => frames('error').length === 1);
    expect(frames('error')[0]).toEqual({
      type: 'error',
      turnId: 't1',
      message: 'limit reached',
      code: 'usage_limit',
    });
    expect(h.statuses.at(-1)?.lastError).toMatchObject({ code: 'usage_limit' });
  });

  it('cancel aborts the request in flight and sends nothing more', async () => {
    const h = harness({ hold: true });
    start(h);
    await ready();
    send(turn());
    await until(() => h.runs.length === 1);
    send({ type: 'cancel', turnId: 't1' });
    await until(() => h.runs[0]?.signal.aborted === true);
    await new Promise((r) => setTimeout(r, 40));
    expect(frames('end')).toHaveLength(0);
    expect(frames('error')).toHaveLength(0);
  });

  it('tells Gemies at connect when consent is off here, and again when it is revoked while running', async () => {
    const h = harness({ local: { consentActive: false, ownerUserId: 'user-1' } });
    start(h);
    await ready();
    await until(() => frames('consent').length === 1);
    expect(frames('consent')[0]).toEqual({ type: 'consent', active: false });

    const h2 = harness({ hold: true });
    daemon?.stop();
    for (const peer of peers) peer.terminate();
    received = [];
    peers = [];
    start(h2);
    await ready();
    send(turn());
    await until(() => h2.runs.length === 1);
    h2.local = { ...h2.local, consentActive: false };
    await until(() => frames('consent').length === 1);
    await until(() => frames('error').length === 1);
    expect(frames('error')[0]).toMatchObject({ turnId: 't1', code: 'consent_inactive' });
    expect(frames('end')).toHaveLength(0);
    // And nothing new is served afterwards.
    send(turn({ turnId: 'next' }));
    await until(() => frames('error').length === 2);
    expect(frames('error')[1]).toMatchObject({ turnId: 'next', code: 'consent_inactive' });
    expect(h2.runs).toHaveLength(1);
  });

  it('a revoked frame ends the daemon as revoked', async () => {
    const h = harness();
    const d = start(h);
    await ready();
    send({ type: 'revoked' });
    expect(await d.done).toEqual({ reason: 'revoked' });
  });

  it('reports signed-in, consent and the last error through onStatus', async () => {
    const h = harness();
    start(h);
    await ready();
    await until(() => h.statuses.length > 0);
    expect(h.statuses.at(-1)).toMatchObject({
      signedIn: true,
      localConsent: true,
      serverConsent: true,
    });
  });

  it('with the real relay, a refused turn makes no request to OpenAI at all', async () => {
    const made = tempStore();
    made.store.saveTokens(tokensAt());
    const net = fakeFetch(() => json({}));
    const relay = createChatgptRelay({ store: made.store, fetch: net.fetch });
    const h = harness({ local: { consentActive: true, ownerUserId: 'user-1' } });
    daemon = startDaemon({
      wsUrl: url,
      agentId: 'agent-1',
      agentName: 'ChatGPT',
      runtime: { resumes: false, run: () => Promise.reject(new Error('never')) },
      cli: 'chatgpt',
      cwd: '/tmp',
      write: false,
      credential: 'gxa_agent-1',
      chatgpt: { relay, local: () => h.local, consentPollMs: 20 },
    });
    await ready();
    for (const frame of [turn({ origin: 'inbox' }), turn({ turnId: 'u', userId: 'x' })])
      send(frame);
    h.local = { consentActive: false, ownerUserId: 'user-1' };
    await new Promise((r) => setTimeout(r, 60));
    send(turn({ turnId: 'late' }));
    await until(() => frames('error').length === 3);
    expect(net.calls).toHaveLength(0);
    made.cleanup();
  });
});
