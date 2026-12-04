/**
 * The relay's ChatGPT lane (ADR 0047): a `chatgpt` link connects only with the switch on, learns its
 * consent on `auth-ok`, takes ChatGPT turns and nothing else, and can only WITHDRAW consent.
 */
import http from 'node:http';
import { WebSocket } from 'ws';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const state = vi.hoisted(() => ({
  links: new Map<string, Record<string, unknown>>(),
  setConsent: vi.fn(async () => ({ active: false, version: 'v', at: new Date() })),
}));

vi.mock('../../socket-session-auth.js', () => ({ authenticateSocketToken: async () => null }));
vi.mock('../../../db/agents/externalEgressRepository.js', async () => ({
  ...(await import('./egress-repository.fake.js')).fakeEgressRepository,
}));
vi.mock('../../../db/index.js', () => ({ getDb: () => ({}) }));
vi.mock('../../../db/agents/externalAgentRepository.js', () => ({
  findExternalLink: async (_db: unknown, agentId: string) => state.links.get(agentId),
  markExternalLinkConnected: async () => undefined,
  chatgptConsentOf: (link: {
    consentVersion: string | null;
    consentAt: Date | null;
    consentRevokedAt: Date | null;
  }) =>
    link.consentVersion === null || link.consentAt === null
      ? null
      : {
          active: link.consentRevokedAt === null,
          version: link.consentVersion,
          at: link.consentAt,
        },
  setChatgptConsent: state.setConsent,
}));

import { CHATGPT_CONSENT_VERSION } from '../../../domain/external-agent.js';
import { hashExternalAgentCredential } from '../credential.js';
import {
  ChatgptTurnError,
  externalAgentRelayRoute,
  isExternalAgentReachable,
  pushChatgptConsent,
  runExternalTurn,
  shutdownExternalAgentRelay,
} from '../relay.js';
import { routeWebSocketUpgrades } from '../../websocket-upgrades.js';

const CREDENTIAL = 'gxa_chatgpt-credential';
const chatgptLink = (over: Record<string, unknown> = {}) => ({
  agentId: 'gpt-1',
  ownerOxyUserId: 'user-nate',
  cli: 'chatgpt',
  credentialHash: hashExternalAgentCredential(CREDENTIAL),
  consentVersion: CHATGPT_CONSENT_VERSION,
  consentAt: new Date('2026-12-03T10:00:00Z'),
  consentRevokedAt: null,
  ...over,
});

let server: http.Server;
let port: number;
const sockets: WebSocket[] = [];

beforeEach(async () => {
  vi.stubEnv('GEMIES_CHATGPT_RELAY_ENABLED', 'true');
  state.links.clear();
  state.setConsent.mockClear();
  state.links.set('gpt-1', chatgptLink());
  state.links.set('agent-1', {
    agentId: 'agent-1',
    ownerOxyUserId: 'user-nate',
    cli: 'codex',
    credentialHash: hashExternalAgentCredential('gxa_codex'),
    consentVersion: null,
    consentAt: null,
    consentRevokedAt: null,
  });
  server = http.createServer();
  routeWebSocketUpgrades(server, {
    socketIoPath: '/socket.io/',
    routes: [externalAgentRelayRoute(undefined, { authTimeoutMs: 300 })],
  });
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  port = (server.address() as { port: number }).port;
});

afterEach(async () => {
  vi.unstubAllEnvs();
  for (const socket of sockets.splice(0)) socket.terminate();
  shutdownExternalAgentRelay();
  await new Promise<void>((resolve) => server.close(() => resolve()));
});

function connect(agentId: string, credential: string) {
  return new Promise<{ ws: WebSocket; frames: Record<string, unknown>[] }>((resolve, reject) => {
    const ws = new WebSocket(`ws://127.0.0.1:${port}/ws/external-agent`);
    const frames: Record<string, unknown>[] = [];
    ws.on('message', (data) => frames.push(JSON.parse(data.toString())));
    ws.on('open', () => {
      ws.send(JSON.stringify({ type: 'auth', agentId, credential }));
      resolve({ ws, frames });
    });
    ws.on('error', reject);
    sockets.push(ws);
  });
}

async function waitFor(check: () => boolean, ms = 2000): Promise<void> {
  const deadline = Date.now() + ms;
  while (!check()) {
    if (Date.now() > deadline) throw new Error('timed out waiting');
    await new Promise((r) => setTimeout(r, 10));
  }
}

const payload = {
  userId: 'user-nate',
  instructions: 'Be brief',
  input: [{ role: 'user' as const, content: 'hi' }],
};

describe('ChatGPT link on the relay', () => {
  it('tells the daemon its consent on auth-ok', async () => {
    const { frames } = await connect('gpt-1', CREDENTIAL);
    await waitFor(() => frames.length > 0);
    expect(frames[0]).toEqual({
      type: 'auth-ok',
      agentId: 'gpt-1',
      features: ['approvals', 'checkpoints', 'egress'],
      consent: { active: true, version: CHATGPT_CONSENT_VERSION },
    });
  });

  it('reports consent withdrawn in Settings as inactive on auth-ok', async () => {
    state.links.set('gpt-1', chatgptLink({ consentRevokedAt: new Date() }));
    const { frames } = await connect('gpt-1', CREDENTIAL);
    await waitFor(() => frames.length > 0);
    expect(frames[0]).toMatchObject({ consent: { active: false } });
  });

  it('refuses the connection while the switch is off, and the daemon is never reachable', async () => {
    vi.stubEnv('GEMIES_CHATGPT_RELAY_ENABLED', 'false');
    const { frames } = await connect('gpt-1', CREDENTIAL);
    await waitFor(() => frames.length > 0);
    expect(frames[0]).toEqual({ type: 'auth-error', reason: 'feature_disabled' });
    expect(await isExternalAgentReachable('gpt-1')).toBe(false);
  });

  it('sends a ChatGPT turn as its own frame, with its origin and the owner it is for', async () => {
    const { ws, frames } = await connect('gpt-1', CREDENTIAL);
    await waitFor(() => frames.length > 0);
    const deltas: string[] = [];
    const turn = runExternalTurn({
      agentId: 'gpt-1',
      task: '',
      history: [],
      chatgpt: payload,
      onDelta: (t) => deltas.push(t),
    });
    await waitFor(() => frames.some((f) => f.type === 'chatgpt-turn'));
    const frame = frames.find((f) => f.type === 'chatgpt-turn') as Record<string, unknown>;
    expect(frame).toMatchObject({
      origin: 'owner-dm',
      userId: 'user-nate',
      instructions: 'Be brief',
      input: [{ role: 'user', content: 'hi' }],
    });
    expect(frames.some((f) => f.type === 'turn')).toBe(false);
    ws.send(JSON.stringify({ type: 'delta', turnId: frame.turnId, text: 'Hel' }));
    ws.send(JSON.stringify({ type: 'delta', turnId: frame.turnId, text: 'lo' }));
    ws.send(JSON.stringify({ type: 'end', turnId: frame.turnId }));
    await expect(turn).resolves.toEqual({ response: 'Hello' });
    expect(deltas).toEqual(['Hel', 'lo']);
  });

  it('never gives a ChatGPT connection a coding turn, nor a coding agent a ChatGPT turn', async () => {
    const gpt = await connect('gpt-1', CREDENTIAL);
    const codex = await connect('agent-1', 'gxa_codex');
    await waitFor(() => gpt.frames.length > 0 && codex.frames.length > 0);
    await expect(runExternalTurn({ agentId: 'gpt-1', task: 'do it', history: [] })).rejects.toThrow(
      'does not take this kind of turn',
    );
    await expect(
      runExternalTurn({ agentId: 'agent-1', task: '', history: [], chatgpt: payload }),
    ).rejects.toThrow('does not take this kind of turn');
    expect(gpt.frames.some((f) => f.type === 'turn')).toBe(false);
    expect(codex.frames.some((f) => f.type === 'chatgpt-turn')).toBe(false);
  });

  it('fails a turn with the daemon’s typed refusal, and ignores a code it does not know', async () => {
    const { ws, frames } = await connect('gpt-1', CREDENTIAL);
    await waitFor(() => frames.length > 0);
    const first = runExternalTurn({ agentId: 'gpt-1', task: '', history: [], chatgpt: payload });
    await waitFor(() => frames.some((f) => f.type === 'chatgpt-turn'));
    const { turnId } = frames.find((f) => f.type === 'chatgpt-turn') as { turnId: string };
    ws.send(
      JSON.stringify({ type: 'error', turnId, message: 'No consent', code: 'consent_inactive' }),
    );
    const failure = await first.catch((err: unknown) => err);
    expect(failure).toBeInstanceOf(ChatgptTurnError);
    expect((failure as ChatgptTurnError).code).toBe('consent_inactive');

    const second = runExternalTurn({ agentId: 'gpt-1', task: '', history: [], chatgpt: payload });
    await waitFor(() => frames.filter((f) => f.type === 'chatgpt-turn').length === 2);
    const turn2 = frames.filter((f) => f.type === 'chatgpt-turn')[1] as { turnId: string };
    ws.send(JSON.stringify({ type: 'error', turnId: turn2.turnId, message: 'x', code: 'made_up' }));
    const plain = await second.catch((err: unknown) => err);
    expect(plain).not.toBeInstanceOf(ChatgptTurnError);
  });

  it('records a consent the daemon withdraws, and never one it grants', async () => {
    const { ws, frames } = await connect('gpt-1', CREDENTIAL);
    await waitFor(() => frames.length > 0);
    ws.send(JSON.stringify({ type: 'consent', active: true }));
    await new Promise((r) => setTimeout(r, 50));
    expect(state.setConsent).not.toHaveBeenCalled();
    ws.send(JSON.stringify({ type: 'consent', active: false }));
    await waitFor(() => state.setConsent.mock.calls.length === 1);
    expect(state.setConsent.mock.calls[0]).toEqual([
      {},
      expect.objectContaining({ ownerOxyUserId: 'user-nate', agentId: 'gpt-1', active: false }),
    ]);
  });

  it('does not take a consent frame from a coding agent', async () => {
    const { ws, frames } = await connect('agent-1', 'gxa_codex');
    await waitFor(() => frames.length > 0);
    ws.send(JSON.stringify({ type: 'consent', active: false }));
    await new Promise((r) => setTimeout(r, 50));
    expect(state.setConsent).not.toHaveBeenCalled();
  });

  it('pushes a consent change from Settings to the connected daemon', async () => {
    const { frames } = await connect('gpt-1', CREDENTIAL);
    await waitFor(() => frames.length > 0);
    pushChatgptConsent('gpt-1', { active: false, version: CHATGPT_CONSENT_VERSION });
    await waitFor(() => frames.some((f) => f.type === 'consent'));
    expect(frames.find((f) => f.type === 'consent')).toEqual({
      type: 'consent',
      active: false,
      version: CHATGPT_CONSENT_VERSION,
    });
  });
});
