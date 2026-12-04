/**
 * Routing through a person's computer, end to end (ADR 0053), with every real piece between the
 * browser and the site:
 *
 *   proxy client (Chromium's part) → GemiesOS routed proxy → GemiesOS control API bridge
 *     → this API's relay → the `@gemies/cli` daemon → an IP-echo site
 *
 * The echo answers with the address it was reached from. The daemon dials from 127.0.0.2, so an
 * answer of 127.0.0.2 can only have left through it; the tests' own requests come from 127.0.0.1.
 * Only the database, the daemon's DNS answer (a public address, which the filter requires) and the
 * last socket (that public address stands for the echo on loopback) are doubles.
 *
 * The other two packages are imported by a path the type checker does not follow: they are not part
 * of this package's program, and what is used of them is declared below.
 */
import http from 'node:http';
import net from 'node:net';
import { fileURLToPath } from 'node:url';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { egressStore, fakeEgressRepository } from './egress-repository.fake.js';

const state = vi.hoisted(() => ({ links: new Map<string, Record<string, unknown>>() }));

vi.mock('../../socket-session-auth.js', () => ({ authenticateSocketToken: async () => null }));
vi.mock('../../../db/index.js', () => ({ getDb: () => ({}) }));
vi.mock('../../../db/agents/externalAgentRepository.js', () => ({
  findExternalLink: async (_db: unknown, agentId: string) => state.links.get(agentId),
  markExternalLinkConnected: async () => undefined,
}));
vi.mock('../../../db/agents/externalEgressRepository.js', async () => ({
  ...(await import('./egress-repository.fake.js')).fakeEgressRepository,
}));

import { HttpComputerClient } from '../../computer/computer-client.js';
import { routeWebSocketUpgrades } from '../../websocket-upgrades.js';
import { hashExternalAgentCredential } from '../credential.js';
import { type EgressDependencies, EgressUnavailableError } from '../egress-carrier.js';
import {
  attachExternalEgress,
  disconnectExternalAgent,
  externalAgentRelayRoute,
  externalEgressReadiness,
  refreshExternalEgress,
  shutdownExternalAgentRelay,
} from '../relay.js';

// ── the other packages ──

interface Closable {
  close(): Promise<void>;
}
interface EgressTunnelModule {
  startEgressTunnel(options: {
    token: string;
  }): Promise<Closable & { proxyPort: number; hubPort: number }>;
}
interface BridgeModule {
  attachEgressBridge(server: http.Server, options: unknown): () => void;
}
interface BrowserServiceModule {
  BrowserService: new (options: unknown) => unknown;
}
interface DaemonModule {
  startDaemon(options: unknown): { stop(): void; done: Promise<unknown> };
}
interface LimitsModule {
  createEgressLimits(options?: unknown): unknown;
}

const other = <T>(path: string): Promise<T> =>
  import(
    /* @vite-ignore */ fileURLToPath(new URL(`../../../../../${path}`, import.meta.url))
  ) as Promise<T>;

const OWNER = 'user-a';
const AGENT = 'network-1';
const CREDENTIAL = 'gxa_e2e-credential';
const ACTOR = `agent:g1:user:${OWNER}`;
const HUB_TOKEN = 'h'.repeat(64);
const PUBLIC_ADDRESS = '93.184.216.34';

const listen = async (server: net.Server): Promise<number> => {
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  return (server.address() as net.AddressInfo).port;
};

async function waitFor(check: () => boolean | Promise<boolean>, ms = 5000): Promise<void> {
  const deadline = Date.now() + ms;
  while (!(await check())) {
    if (Date.now() > deadline) throw new Error('timed out waiting');
    await new Promise((resolve) => setTimeout(resolve, 20));
  }
}

let tunnelModule: EgressTunnelModule;
let bridgeModule: BridgeModule;
let serviceModule: BrowserServiceModule;
let daemonModule: DaemonModule;
let limitsModule: LimitsModule;

beforeAll(async () => {
  tunnelModule = await other('gemies-os/src/browser/egress-tunnel.ts');
  bridgeModule = await other('gemies-os/src/egress-bridge.ts');
  serviceModule = await other('gemies-os/src/browser-service.ts');
  daemonModule = await other('cli/src/external/daemon.ts');
  limitsModule = await other('cli/src/external/egress/limits.ts');
});

// The site: says which address it was reached from, and holds a `/hold` request open.
let echo: http.Server;
let echoPort = 0;
const reached: string[] = [];
beforeAll(async () => {
  echo = http.createServer((request, response) => {
    reached.push(request.url ?? '');
    if (request.url === '/hold') {
      response.writeHead(200);
      response.write('holding');
      return;
    }
    response.end(request.socket.remoteAddress);
  });
  echoPort = await listen(echo);
});
afterAll(async () => {
  echo.closeAllConnections();
  await new Promise<void>((resolve) => echo.close(() => resolve()));
});

let routed: Closable & { proxyPort: number; hubPort: number };
let host: http.Server;
let closeBridge: () => void;
let api: http.Server;
let daemon: { stop(): void };
const local = { allowed: true, revokedAt: undefined as string | undefined };
const dialled: { host: string; port: number }[] = [];
const switchedOffByComputer = vi.fn();

beforeEach(async () => {
  egressStore.reset();
  reached.length = 0;
  dialled.length = 0;
  switchedOffByComputer.mockClear();
  local.allowed = true;
  local.revokedAt = undefined;
  state.links.set(AGENT, {
    agentId: AGENT,
    machineId: null,
    ownerOxyUserId: OWNER,
    cli: 'network',
    credentialHash: hashExternalAgentCredential(CREDENTIAL),
  });

  // GemiesOS: the egress container's routed proxy and hub, and the control API's bridge to it.
  routed = await tunnelModule.startEgressTunnel({ token: HUB_TOKEN });
  const target = {
    url: 'http://worker.invalid',
    token: 'w',
    egress: { url: `ws://127.0.0.1:${routed.hubPort}/`, token: HUB_TOKEN },
  };
  const browser = new serviceModule.BrowserService({
    deploymentId: 'test',
    maxRunning: 6,
    store: {},
    computers: { track: <T>(work: () => Promise<T>) => work(), runningCount: async () => 0 },
    stack: { isRunning: async () => true, ensure: async () => target },
    log: { info: () => undefined, warn: () => undefined, error: () => undefined },
  });
  host = http.createServer();
  closeBridge = bridgeModule.attachEgressBridge(host, {
    authority: { verifyToken: (token: string | undefined) => token === 'host-token' },
    browser,
    log: { warn: () => undefined },
  });
  const hostPort = await listen(host);

  // This API: the relay, dialling GemiesOS with the real client.
  const client = new HttpComputerClient({
    baseUrl: `http://127.0.0.1:${hostPort}`,
    mintToken: async () => ({ token: 'host-token', expiresIn: 900 }),
  });
  const dependencies: EgressDependencies = {
    dial: (actorId, session) => client.openEgress(actorId, session),
    activeFor: async (owner) => fakeEgressRepository.findActiveEgress({}, owner),
    switchOff: async (input) => {
      switchedOffByComputer(input);
      return fakeEgressRepository.disableComputerEgress(
        {},
        { ...input, reason: 'computer', now: new Date() },
      );
    },
    record: async () => undefined,
    bytesSince: async () => 0,
  };
  api = http.createServer();
  routeWebSocketUpgrades(api, {
    socketIoPath: '/socket.io/',
    routes: [externalAgentRelayRoute(undefined, { bus: null, egress: dependencies })],
  });
  const apiPort = await listen(api);

  // The person's computer.
  daemon = daemonModule.startDaemon({
    wsUrl: `ws://127.0.0.1:${apiPort}/ws/external-agent`,
    agentId: AGENT,
    agentName: 'Network',
    runtime: { resumes: false, run: async () => '' },
    cwd: process.cwd(),
    write: false,
    credential: CREDENTIAL,
    noTurns: true,
    egress: {
      local: () => ({ ...local }),
      limits: limitsModule.createEgressLimits(),
      pollMs: 20,
      resolve: async (name: string) =>
        name === 'rebind.test'
          ? [
              { address: PUBLIC_ADDRESS, family: 4 },
              { address: '127.0.0.1', family: 4 },
            ]
          : [{ address: PUBLIC_ADDRESS, family: 4 }],
      interfaces: () => ({}),
      connect: (to: { host: string; port: number }) => {
        dialled.push({ host: to.host, port: to.port });
        return net.connect({ host: '127.0.0.1', port: echoPort, localAddress: '127.0.0.2' });
      },
    },
  });
  await waitFor(async () => (await externalEgressReadiness(AGENT)).allowed);
});

afterEach(async () => {
  daemon.stop();
  shutdownExternalAgentRelay();
  closeBridge();
  await routed.close();
  for (const server of [api, host]) {
    server.closeAllConnections();
    await new Promise<void>((resolve) => server.close(() => resolve()));
  }
});

const newSession = (digit: string) => ({ sessionId: digit.repeat(32), secret: digit.repeat(64) });

async function switchOn(): Promise<void> {
  await fakeEgressRepository.enableComputerEgress(
    {},
    { ownerOxyUserId: OWNER, computerId: AGENT, now: new Date() },
  );
  refreshExternalEgress(AGENT);
}

async function switchOff(): Promise<void> {
  await fakeEgressRepository.disableComputerEgress(
    {},
    { ownerOxyUserId: OWNER, computerId: AGENT, reason: 'settings', now: new Date() },
  );
  refreshExternalEgress(AGENT);
}

const attach = (session = newSession('a'), userId = OWNER) =>
  attachExternalEgress(AGENT, { userId, actorId: ACTOR, session });

const basic = (session: { sessionId: string; secret: string }) =>
  `Basic ${Buffer.from(`${session.sessionId}:${session.secret}`).toString('base64')}`;

/** One plain-HTTP request through the routed proxy, as the browser sends it. */
function browse(
  url: string,
  session: { sessionId: string; secret: string } | null,
): Promise<{ status: number; body: string; refusal?: string }> {
  return new Promise((resolve, reject) => {
    const request = http.request(
      {
        host: '127.0.0.1',
        port: routed.proxyPort,
        path: url,
        agent: false,
        headers: {
          host: new URL(url).host,
          ...(session ? { 'proxy-authorization': basic(session) } : {}),
        },
      },
      (response) => {
        let body = '';
        response.setEncoding('utf8');
        response.on('data', (chunk) => {
          body += chunk;
        });
        const done = () =>
          resolve({
            status: response.statusCode ?? 0,
            body,
            refusal: response.headers['x-gemies-os-egress'] as string | undefined,
          });
        response.on('end', done);
        response.on('error', done);
      },
    );
    request.on('error', reject);
    request.end();
  });
}

/** A CONNECT tunnel to port 443, kept open. */
function connectTunnel(session: { sessionId: string; secret: string }) {
  return new Promise<{ status: number; socket: net.Socket }>((resolve, reject) => {
    const request = http.request({
      host: '127.0.0.1',
      port: routed.proxyPort,
      method: 'CONNECT',
      path: 'secure.test:443',
      headers: { 'proxy-authorization': basic(session) },
    });
    request.on('connect', (response, socket) => {
      socket.on('error', () => undefined);
      resolve({ status: response.statusCode ?? 0, socket });
    });
    request.on('error', reject);
    request.end();
  });
}

describe('routing a browser through the person’s computer', () => {
  it('is off by default: nothing can be routed until the person switches it on', async () => {
    await expect(attach()).rejects.toMatchObject({ code: 'switched_off' });
    expect(await browse('http://echo.test/', newSession('a'))).toMatchObject({
      status: 502,
      refusal: 'route-unavailable',
    });
    expect(reached).toEqual([]);
  });

  it('needs the computer’s own yes as well', async () => {
    await switchOn();
    local.allowed = false;
    await waitFor(async () => !(await externalEgressReadiness(AGENT)).allowed);
    await expect(attach()).rejects.toMatchObject({ code: 'not_allowed_on_computer' });
    expect(reached).toEqual([]);
  });

  it('leaves through the daemon, and only with the session’s own credentials', async () => {
    await switchOn();
    const session = newSession('a');
    await attach(session);

    expect(await browse('http://echo.test/', session)).toMatchObject({
      status: 200,
      body: '127.0.0.2',
    });
    expect(dialled).toEqual([{ host: PUBLIC_ADDRESS, port: 80 }]);

    expect((await browse('http://echo.test/', null)).status).toBe(407);
    expect((await browse('http://echo.test/', { ...session, secret: 'b'.repeat(64) })).status).toBe(
      407,
    );
    expect((await browse('http://echo.test/', newSession('b'))).status).toBe(502);
    expect(reached).toEqual(['/']);
  });

  it('carries nobody else’s browser', async () => {
    await switchOn();
    await expect(attach(newSession('c'), 'user-b')).rejects.toBeInstanceOf(EgressUnavailableError);
    // Nor the owner's own request for another person's browser.
    await expect(
      attachExternalEgress(AGENT, {
        userId: OWNER,
        actorId: 'agent:g1:user:user-b',
        session: newSession('c'),
      }),
    ).rejects.toBeInstanceOf(EgressUnavailableError);
    expect((await browse('http://echo.test/', newSession('c'))).status).toBe(502);
    expect(reached).toEqual([]);
  });

  it('refuses a rebinding name, a private address and any other port on the computer', async () => {
    await switchOn();
    const session = newSession('a');
    await attach(session);
    for (const url of [
      'http://rebind.test/',
      'http://127.0.0.1/',
      'http://192.168.1.1/',
      'http://[::1]/',
      'http://169.254.169.254/latest/meta-data/',
      'http://echo.test:8080/',
    ]) {
      expect((await browse(url, session)).status, url).toBe(403);
    }
    expect(dialled).toEqual([]);
    expect(reached).toEqual([]);
  });

  it('switched off in Settings, cuts open connections at once and fails closed', async () => {
    await switchOn();
    const session = newSession('a');
    await attach(session);
    const held = await connectTunnel(session);
    expect(held.status).toBe(200);
    held.socket.write('GET /hold HTTP/1.1\r\nHost: secure.test\r\n\r\n');
    await waitFor(() => reached.includes('/hold'));
    const closed = new Promise<void>((resolve) => held.socket.once('close', () => resolve()));
    held.socket.resume();

    await switchOff();
    await closed;
    expect(await browse('http://echo.test/after', session)).toMatchObject({
      status: 502,
      refusal: 'route-unavailable',
    });
    expect((await connectTunnel(session)).status).toBe(502);
    expect(reached).toEqual(['/hold']);
    await expect(attach(newSession('d'))).rejects.toMatchObject({ code: 'switched_off' });
  });

  it('switched off on the computer, cuts it and switches the person’s setting off too', async () => {
    await switchOn();
    const session = newSession('a');
    await attach(session);
    expect((await browse('http://echo.test/', session)).status).toBe(200);

    local.allowed = false;
    local.revokedAt = new Date().toISOString();
    await waitFor(() => switchedOffByComputer.mock.calls.length > 0);
    expect((await browse('http://echo.test/after', session)).status).toBe(502);
    expect(await fakeEgressRepository.findActiveEgress({}, OWNER)).toBeUndefined();
    expect(reached).toEqual(['/']);
  });

  it('ends with the computer going offline, and with the connection being removed', async () => {
    await switchOn();
    const first = newSession('a');
    await attach(first);
    daemon.stop();
    await waitFor(async () => (await browse('http://echo.test/', first)).status === 502);
    await expect(attach(newSession('e'))).rejects.toMatchObject({ code: 'computer_offline' });

    disconnectExternalAgent(AGENT, { reason: 'revoked' });
    expect((await browse('http://echo.test/', first)).status).toBe(502);
  });
});
