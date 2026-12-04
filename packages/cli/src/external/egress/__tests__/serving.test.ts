/** The daemon's gates: nothing is dialled unless this computer and Gemies both say yes. */
import net from 'node:net';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import type { DaemonFrame } from '../../types.js';
import { createEgressLimits, type LimitOptions } from '../limits.js';
import { parseTraceAddress } from '../public-address.js';
import { createEgressServing, type EgressServing } from '../serving.js';
import { decodeFrame, encodeFrame, FRAME } from '../wire.js';

let site: net.Server;
let port = 0;
const sockets: net.Socket[] = [];
beforeAll(async () => {
  site = net.createServer((socket) => {
    sockets.push(socket);
    socket.on('error', () => undefined);
    socket.on('data', (data) => socket.write(data));
  });
  await new Promise<void>((resolve) => site.listen(0, '127.0.0.1', resolve));
  port = (site.address() as net.AddressInfo).port;
});
afterAll(() => {
  for (const socket of sockets) socket.destroy();
  site.close();
});

const dialled: string[] = [];
let sent: DaemonFrame[] = [];
let frames: { type: number; stream: number; text: string }[] = [];
const local: { allowed: boolean; revokedAt?: string } = { allowed: false };

beforeEach(() => {
  dialled.length = 0;
  sent = [];
  frames = [];
  local.allowed = false;
  delete local.revokedAt;
});

function serving(limits: LimitOptions = {}): EgressServing {
  return createEgressServing({
    local: () => ({ ...local }),
    limits: createEgressLimits(limits),
    pollMs: 10,
    resolve: async () => [{ address: '93.184.216.34', family: 4 }],
    interfaces: () => ({}),
    connect: (target) => {
      dialled.push(`${target.host}:${target.port}`);
      return net.connect({ host: '127.0.0.1', port });
    },
    send: (frame) => sent.push(frame),
    sendBinary: (data) => {
      const frame = decodeFrame(data);
      if (frame) {
        frames.push({ type: frame.type, stream: frame.stream, text: frame.payload.toString() });
      }
    },
    log: () => undefined,
  });
}

const open = (daemon: EgressServing, stream = 1, destinationPort = 443) =>
  daemon.binary(
    encodeFrame(
      FRAME.open,
      1,
      stream,
      Buffer.from(JSON.stringify({ host: 'example.com', port: destinationPort })),
    ),
  );

async function waitFor(check: () => boolean, ms = 2000): Promise<void> {
  const deadline = Date.now() + ms;
  while (!check()) {
    if (Date.now() > deadline) throw new Error('timed out waiting');
    await new Promise((resolve) => setTimeout(resolve, 5));
  }
}

const closes = () => frames.filter((f) => f.type === FRAME.close).map((f) => f.text);

describe('the daemon’s gates', () => {
  it('is off by default: refuses, dials nothing and says so', async () => {
    const daemon = serving();
    daemon.authenticated(true);
    daemon.serverState({ active: true, consentAt: new Date().toISOString() });
    open(daemon);
    await waitFor(() => closes().length === 1);
    expect(closes()).toEqual(['refused']);
    expect(dialled).toEqual([]);
    expect(sent).toEqual([{ type: 'egress-state', allowed: false }]);
    daemon.stop();
  });

  it('refuses while Gemies says the person’s switch is off, or has said nothing', async () => {
    local.allowed = true;
    const daemon = serving();
    daemon.authenticated(true);
    open(daemon, 1);
    daemon.serverState({ active: false });
    open(daemon, 2);
    await waitFor(() => closes().length === 2);
    expect(closes()).toEqual(['refused', 'refused']);
    expect(dialled).toEqual([]);
    daemon.stop();
  });

  it('carries when both say yes, and cuts it when the computer takes its yes back', async () => {
    local.allowed = true;
    const daemon = serving();
    daemon.authenticated(true);
    daemon.serverState({ active: true, consentAt: '2026-12-04T09:00:00Z' });
    open(daemon);
    await waitFor(() => frames.some((f) => f.type === FRAME.opened));
    daemon.binary(encodeFrame(FRAME.data, 1, 1, Buffer.from('ping')));
    await waitFor(() => frames.some((f) => f.type === FRAME.data));
    expect(dialled).toEqual(['93.184.216.34:443']);

    const open0 = sockets.at(-1) as net.Socket;
    const gone = new Promise<void>((resolve) => open0.once('close', () => resolve()));
    local.allowed = false;
    local.revokedAt = '2026-12-04T10:00:00Z';
    await gone;
    await waitFor(() => sent.some((f) => f.type === 'egress-state' && f.revoke === true));
    // Told once, however long it stays off.
    await new Promise((resolve) => setTimeout(resolve, 50));
    expect(sent.filter((f) => f.type === 'egress-state' && f.revoke)).toHaveLength(1);
    open(daemon, 2);
    await waitFor(() => closes().includes('refused'));
    daemon.stop();
  });

  it('does not switch the person’s newer yes off for an older refusal', async () => {
    local.revokedAt = '2026-12-04T08:00:00Z';
    const daemon = serving();
    daemon.authenticated(true);
    daemon.serverState({ active: true, consentAt: '2026-12-04T09:00:00Z' });
    await new Promise((resolve) => setTimeout(resolve, 30));
    expect(sent).toEqual([{ type: 'egress-state', allowed: false }]);
    daemon.stop();
  });

  it('refuses a port that is not the web, and holds its own limits', async () => {
    local.allowed = true;
    const daemon = serving({ maxStreams: 1, maxBytesPerDay: 8 });
    daemon.authenticated(true);
    daemon.serverState({ active: true });
    open(daemon, 1, 22);
    await waitFor(() => closes().includes('blocked'));
    open(daemon, 2);
    await waitFor(() => frames.some((f) => f.type === FRAME.opened));
    open(daemon, 3);
    await waitFor(() => closes().includes('limit'));
    expect(dialled).toEqual(['93.184.216.34:443']);
    daemon.binary(encodeFrame(FRAME.data, 1, 2, Buffer.from('more than eight bytes')));
    await waitFor(() => closes().filter((reason) => reason === 'limit').length === 2);
    daemon.stop();
  });

  it('says nothing to a Gemies that does not know about routing', () => {
    local.allowed = true;
    const daemon = serving();
    daemon.authenticated(false);
    expect(sent).toEqual([]);
    daemon.stop();
  });
});

describe('the computer’s own public addresses', () => {
  it('are never dialled, whichever family Gemies saw', async () => {
    local.allowed = true;
    const daemon = createEgressServing({
      local: () => ({ ...local }),
      limits: createEgressLimits(),
      pollMs: 10,
      resolve: async () => [{ address: '93.184.216.34', family: 4 }],
      interfaces: () => ({}),
      publicAddresses: async () => ['93.184.216.34', '2a00:1450:4003:80f::9'],
      connect: () => {
        throw new Error('dialled');
      },
      send: () => undefined,
      sendBinary: (data) => {
        const frame = decodeFrame(data);
        if (frame) {
          frames.push({ type: frame.type, stream: frame.stream, text: frame.payload.toString() });
        }
      },
      log: () => undefined,
    });
    daemon.authenticated(true);
    daemon.serverState({ active: true, publicAddress: '2a00:1450:4003:80f::9' });
    open(daemon);
    await waitFor(() => closes().includes('blocked'));
    daemon.stop();
  });

  it('are read from the edge’s trace', () => {
    expect(parseTraceAddress('fl=1\nip=93.184.216.34\nts=2')).toBe('93.184.216.34');
    expect(parseTraceAddress('ip=2a00:1450::1\n')).toBe('2a00:1450::1');
    expect(parseTraceAddress('<html>not a trace</html>')).toBeNull();
  });
});
