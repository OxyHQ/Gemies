/**
 * The routed way out (Gemies ADR 0053): browser traffic that must leave from the person's own
 * computer instead of this host.
 *
 * It lives in the egress container beside `egress-proxy.ts`, on two ports of its own:
 *
 *  - **the routed proxy** (:3129), an HTTP proxy that REQUIRES the credentials of one browser
 *    session. A browser context that is routed is pointed here and nowhere else, so there is no
 *    request it can make that leaves from this host: with no tunnel registered for its credentials
 *    the answer is a refusal, never a direct dial. This file does not import `node:net`'s
 *    `connect`: it cannot reach the internet by itself.
 *  - **the tunnel hub** (:3130), a WebSocket only the control API opens, with the token it gave
 *    this container. Each connection registers ONE session's credentials and then carries that
 *    session's streams (`@gemies/os-protocol` egress frames). When it closes, for any reason,
 *    every stream of the session is destroyed and the session reaches nothing more.
 *
 * Names are resolved on the person's computer, not here: the daemon validates the address it
 * connects to. What is checked here is the shape of the destination (ports 80 and 443, no local
 * name, no private literal).
 */
import { timingSafeEqual } from 'node:crypto';
import { once } from 'node:events';
import {
  createServer,
  request as httpRequest,
  type IncomingMessage,
  type OutgoingHttpHeaders,
} from 'node:http';
import type { Socket } from 'node:net';
import { Duplex } from 'node:stream';
import {
  decodeEgressCloseReason,
  decodeEgressCredit,
  decodeEgressFrame,
  EGRESS_CHUNK_BYTES,
  EGRESS_FRAME,
  EGRESS_MAX_FRAME_BYTES,
  EGRESS_MAX_STREAMS,
  EGRESS_WINDOW_BYTES,
  type EgressCloseReason,
  encodeEgressCredit,
  encodeEgressDestination,
  encodeEgressFrame,
  egressSessionSchema,
} from '@gemies/os-protocol';
import { type WebSocket, WebSocketServer } from 'ws';
import { z } from 'zod';
import { REFUSAL_HEADER } from './egress-proxy.js';
import { allowedUrl } from './network.js';

const OPEN_TIMEOUT_MS = 20_000;
const STREAM_IDLE_MS = 120_000;
const REGISTER_TIMEOUT_MS = 10_000;
/** A browser holds at most six contexts, so six routed sessions. */
const MAX_TUNNELS = 6;

const HOP_BY_HOP = [
  'connection',
  'proxy-connection',
  'proxy-authorization',
  'proxy-authenticate',
  'keep-alive',
  'te',
  'trailer',
  'upgrade',
];

const registerSchema = z.object({ type: z.literal('register') }).extend(egressSessionSchema.shape);

export class TunnelRefusal extends Error {
  constructor(readonly reason: EgressCloseReason) {
    super(`The computer refused the connection (${reason})`);
    this.name = 'TunnelRefusal';
  }
}

/** One browser connection carried to the computer, as a socket the proxy can pipe. */
export class TunnelStream extends Duplex {
  private credit = EGRESS_WINDOW_BYTES;
  private waiting: (() => void) | null = null;
  /** Received bytes not yet credited back, because nobody has read them. */
  private unacknowledged = 0;
  private closedByPeer = false;
  private idle: NodeJS.Timeout | undefined;
  private opening: { resolve: () => void; reject: (error: Error) => void } | null = null;

  constructor(
    readonly id: number,
    private readonly send: (frame: Buffer) => void,
    private readonly forget: () => void,
  ) {
    super({ allowHalfOpen: false });
    this.touch();
  }

  open(host: string, port: number, timeoutMs = OPEN_TIMEOUT_MS): Promise<void> {
    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => {
        this.opening = null;
        reject(new TunnelRefusal('unreachable'));
        this.destroy();
      }, timeoutMs);
      this.opening = {
        resolve: () => {
          clearTimeout(timer);
          resolve();
        },
        reject: (error) => {
          clearTimeout(timer);
          reject(error);
        },
      };
      this.send(
        encodeEgressFrame(EGRESS_FRAME.open, 0, this.id, encodeEgressDestination({ host, port })),
      );
    });
  }

  private touch(): void {
    clearTimeout(this.idle);
    this.idle = setTimeout(() => this.destroy(), STREAM_IDLE_MS);
    this.idle.unref?.();
  }

  // ── from the computer ──

  opened(): void {
    this.opening?.resolve();
    this.opening = null;
  }

  receive(payload: Buffer): void {
    this.touch();
    this.unacknowledged += payload.length;
    // A computer that ignores the window is not buffered for.
    if (this.unacknowledged > EGRESS_WINDOW_BYTES) {
      this.destroy(new TunnelRefusal('protocol'));
      return;
    }
    if (this.push(payload)) this.acknowledge();
  }

  credited(bytes: number): void {
    this.credit = Math.min(EGRESS_WINDOW_BYTES, this.credit + bytes);
    const resume = this.waiting;
    this.waiting = null;
    resume?.();
  }

  peerClosed(reason: EgressCloseReason): void {
    this.closedByPeer = true;
    if (this.opening) {
      this.opening.reject(new TunnelRefusal(reason));
      this.opening = null;
      this.destroy();
      return;
    }
    if (reason === 'done') {
      this.push(null);
      return;
    }
    this.destroy(new TunnelRefusal(reason));
  }

  private acknowledge(): void {
    if (this.unacknowledged === 0 || this.destroyed) return;
    this.send(
      encodeEgressFrame(EGRESS_FRAME.credit, 0, this.id, encodeEgressCredit(this.unacknowledged)),
    );
    this.unacknowledged = 0;
  }

  override _read(): void {
    this.acknowledge();
  }

  // ── to the computer ──

  override _write(
    chunk: Buffer,
    _encoding: BufferEncoding,
    callback: (error?: Error | null) => void,
  ): void {
    let offset = 0;
    const pump = () => {
      while (offset < chunk.length) {
        if (this.destroyed) return callback(new TunnelRefusal('refused'));
        const size = Math.min(EGRESS_CHUNK_BYTES, chunk.length - offset, this.credit);
        if (size <= 0) {
          this.waiting = pump;
          return;
        }
        this.credit -= size;
        this.send(
          encodeEgressFrame(EGRESS_FRAME.data, 0, this.id, chunk.subarray(offset, offset + size)),
        );
        offset += size;
      }
      this.touch();
      callback();
    };
    pump();
  }

  override _destroy(error: Error | null, callback: (error: Error | null) => void): void {
    clearTimeout(this.idle);
    this.waiting = null;
    this.opening?.reject(error ?? new TunnelRefusal('refused'));
    this.opening = null;
    if (!this.closedByPeer) {
      this.send(encodeEgressFrame(EGRESS_FRAME.close, 0, this.id, Buffer.from('done')));
    }
    this.forget();
    callback(error);
  }
}

class Tunnel {
  private readonly streams = new Map<number, TunnelStream>();
  private nextId = 1;
  constructor(
    private readonly socket: WebSocket,
    readonly secret: string,
  ) {}

  async connect(host: string, port: number): Promise<TunnelStream> {
    if (this.streams.size >= EGRESS_MAX_STREAMS) throw new TunnelRefusal('limit');
    const id = this.nextId++;
    const stream = new TunnelStream(
      id,
      (frame) => {
        if (this.socket.readyState === this.socket.OPEN) this.socket.send(frame);
      },
      () => this.streams.delete(id),
    );
    // A stream nobody listens to must not take the process down when it fails.
    stream.on('error', () => undefined);
    this.streams.set(id, stream);
    await stream.open(host, port);
    return stream;
  }

  receive(data: Buffer): void {
    const frame = decodeEgressFrame(data);
    if (!frame) {
      this.close();
      return;
    }
    const stream = this.streams.get(frame.stream);
    if (!stream) return;
    switch (frame.type) {
      case EGRESS_FRAME.opened:
        stream.opened();
        break;
      case EGRESS_FRAME.data:
        stream.receive(frame.payload);
        break;
      case EGRESS_FRAME.credit:
        stream.credited(decodeEgressCredit(frame.payload));
        break;
      case EGRESS_FRAME.close:
        stream.peerClosed(decodeEgressCloseReason(frame.payload));
        break;
    }
  }

  /** The route is gone: every stream dies now. */
  destroy(): void {
    for (const stream of [...this.streams.values()]) stream.destroy(new TunnelRefusal('refused'));
  }

  close(): void {
    this.destroy();
    this.socket.terminate();
  }
}

export interface EgressTunnelOptions {
  /** The bearer the control API presents on the hub. */
  token: string;
  host?: string;
  /** 0 picks a free port (tests). */
  proxyPort?: number;
  hubPort?: number;
}

export interface EgressTunnelServer {
  proxyPort: number;
  hubPort: number;
  close(): Promise<void>;
}

/**
 * Constant-time equality for the two secrets here, both 256 random bits made for one session or one
 * container's life: nothing to stretch, and their length is public.
 */
function sameSecret(presented: string, expected: string): boolean {
  const a = Buffer.from(presented);
  const b = Buffer.from(expected);
  return a.length === b.length && timingSafeEqual(a, b);
}

/** `user:password` of a Basic Proxy-Authorization header, or null. */
function proxyCredentials(request: IncomingMessage): { user: string; password: string } | null {
  const header = request.headers['proxy-authorization'];
  if (typeof header !== 'string' || !header.startsWith('Basic ')) return null;
  const decoded = Buffer.from(header.slice(6), 'base64').toString('utf8');
  const at = decoded.indexOf(':');
  return at === -1 ? null : { user: decoded.slice(0, at), password: decoded.slice(at + 1) };
}

export async function startEgressTunnel(options: EgressTunnelOptions): Promise<EgressTunnelServer> {
  if (options.token.length < 32) throw new Error('The egress tunnel token is too short');
  const host = options.host ?? '127.0.0.1';
  const tunnels = new Map<string, Tunnel>();
  const sockets = new Set<Socket>();
  const expectedBearer = `Bearer ${options.token}`;

  // ── the hub ──

  const hub = createServer((_request, response) => {
    response.writeHead(404).end();
  });
  const upgrades = new WebSocketServer({ noServer: true, maxPayload: EGRESS_MAX_FRAME_BYTES });
  hub.on('upgrade', (request: IncomingMessage, socket, head) => {
    if (!sameSecret(request.headers.authorization ?? '', expectedBearer)) {
      socket.end('HTTP/1.1 401 Unauthorized\r\nConnection: close\r\nContent-Length: 0\r\n\r\n');
      return;
    }
    upgrades.handleUpgrade(request, socket, head, (ws) => {
      let sessionId: string | null = null;
      let tunnel: Tunnel | null = null;
      const registerTimer = setTimeout(() => ws.terminate(), REGISTER_TIMEOUT_MS);
      ws.on('error', () => ws.terminate());
      ws.on('message', (data: Buffer, isBinary: boolean) => {
        if (tunnel) {
          if (isBinary) tunnel.receive(data);
          return;
        }
        let message: unknown;
        try {
          message = JSON.parse(data.toString('utf8'));
        } catch {
          message = null;
        }
        const parsed = registerSchema.safeParse(message);
        if (
          !parsed.success ||
          (tunnels.size >= MAX_TUNNELS && !tunnels.has(parsed.data.sessionId))
        ) {
          ws.terminate();
          return;
        }
        clearTimeout(registerTimer);
        sessionId = parsed.data.sessionId;
        tunnels.get(sessionId)?.close();
        tunnel = new Tunnel(ws, parsed.data.secret);
        tunnels.set(sessionId, tunnel);
        ws.send(JSON.stringify({ type: 'ready' }));
      });
      ws.on('close', () => {
        clearTimeout(registerTimer);
        if (!tunnel || !sessionId) return;
        if (tunnels.get(sessionId) === tunnel) tunnels.delete(sessionId);
        tunnel.destroy();
      });
    });
  });

  // ── the routed proxy ──

  /** The session's tunnel, or why not: `auth` (prove yourself) or `gone` (the route is lost). */
  const tunnelFor = (request: IncomingMessage): Tunnel | 'auth' | 'gone' => {
    const credentials = proxyCredentials(request);
    if (!credentials) return 'auth';
    const tunnel = tunnels.get(credentials.user);
    if (!tunnel) return 'gone';
    return sameSecret(credentials.password, tunnel.secret) ? tunnel : 'auth';
  };

  const AUTHENTICATE = { 'proxy-authenticate': 'Basic realm="gemies-egress"' };

  const server = createServer((incoming, response) => {
    void (async () => {
      const found = tunnelFor(incoming);
      if (found === 'auth') {
        response.writeHead(407, AUTHENTICATE).end();
        return;
      }
      if (found === 'gone') {
        response
          .writeHead(502, { 'content-type': 'text/plain', [REFUSAL_HEADER]: 'route-unavailable' })
          .end('The route through your computer is not available');
        return;
      }
      let url: URL;
      try {
        url = allowedUrl(incoming.url ?? '');
        if (url.protocol !== 'http:') throw new Error('not http');
      } catch {
        response
          .writeHead(403, { 'content-type': 'text/plain', [REFUSAL_HEADER]: 'refused' })
          .end('Destination blocked');
        return;
      }
      let stream: TunnelStream;
      try {
        stream = await found.connect(url.hostname.replace(/^\[|\]$/g, ''), Number(url.port || 80));
      } catch (error) {
        const blocked = error instanceof TunnelRefusal && error.reason === 'blocked';
        response
          .writeHead(blocked ? 403 : 502, {
            'content-type': 'text/plain',
            [REFUSAL_HEADER]: blocked ? 'refused' : 'route-unavailable',
          })
          .end(blocked ? 'Destination blocked' : 'The computer could not reach the destination');
        return;
      }
      // The browser gave up while the computer was still connecting.
      if (response.destroyed) {
        stream.destroy();
        return;
      }
      const headers: OutgoingHttpHeaders = { ...incoming.headers, host: url.host };
      for (const name of HOP_BY_HOP) delete headers[name];
      headers.connection = 'close';
      const upstream = httpRequest(
        {
          createConnection: () => stream as unknown as Socket,
          path: `${url.pathname}${url.search}`,
          method: incoming.method,
          headers,
        },
        (result) => {
          const responseHeaders = { ...result.headers };
          for (const name of HOP_BY_HOP) delete responseHeaders[name];
          delete responseHeaders[REFUSAL_HEADER];
          // A site chooses its status line, and `writeHead` throws on one such as 000: uncaught
          // here, that would take the proxy down for everybody.
          try {
            response.writeHead(result.statusCode ?? 502, responseHeaders);
          } catch {
            response.destroy();
            result.destroy();
            return;
          }
          result.on('error', () => response.destroy());
          result.pipe(response);
        },
      );
      upstream.on('error', () => {
        if (!response.headersSent) response.writeHead(502);
        response.end();
      });
      // A route lost mid-answer cuts the answer: a truncated body must not read as complete.
      stream.once('error', () => response.destroy());
      incoming.on('aborted', () => upstream.destroy());
      response.on('close', () => {
        upstream.destroy();
        stream.destroy();
      });
      incoming.pipe(upstream);
    })().catch(() => response.destroy());
  });

  server.on('connect', (request: IncomingMessage, client: Socket, head: Buffer) => {
    client.on('error', () => client.destroy());
    void (async () => {
      const found = tunnelFor(request);
      if (found === 'auth') {
        client.end(
          'HTTP/1.1 407 Proxy Authentication Required\r\nProxy-Authenticate: Basic realm="gemies-egress"\r\nConnection: close\r\nContent-Length: 0\r\n\r\n',
        );
        return;
      }
      const refuse = (status: string) =>
        client.end(`HTTP/1.1 ${status}\r\nConnection: close\r\nContent-Length: 0\r\n\r\n`);
      if (found === 'gone') {
        refuse('502 Bad Gateway');
        return;
      }
      const authority = request.url ?? '';
      let url: URL;
      try {
        if (!/^(?:\[[0-9a-f:]+\]|[a-z0-9.-]+):443$/i.test(authority)) throw new Error('port');
        url = allowedUrl(`https://${authority}`);
      } catch {
        refuse('403 Forbidden');
        return;
      }
      let stream: TunnelStream;
      try {
        stream = await found.connect(url.hostname.replace(/^\[|\]$/g, ''), 443);
      } catch (error) {
        refuse(
          error instanceof TunnelRefusal && error.reason === 'blocked'
            ? '403 Forbidden'
            : '502 Bad Gateway',
        );
        return;
      }
      if (client.destroyed) {
        stream.destroy();
        return;
      }
      // A cut route destroys the browser's socket; a finished one lets what is buffered drain.
      stream.once('error', () => client.destroy());
      stream.once('close', () => client.end());
      client.once('close', () => stream.destroy());
      client.write('HTTP/1.1 200 Connection Established\r\n\r\n');
      if (head.length) stream.write(head);
      stream.pipe(client);
      client.pipe(stream);
    })().catch(() => client.destroy());
  });

  for (const listener of [server, hub]) {
    listener.on('connection', (socket) => {
      sockets.add(socket);
      socket.on('close', () => sockets.delete(socket));
    });
  }
  server.maxConnections = 256;
  server.headersTimeout = 15_000;
  server.requestTimeout = 60_000;

  server.listen(options.proxyPort ?? 0, host);
  hub.listen(options.hubPort ?? 0, host);
  await Promise.all([once(server, 'listening'), once(hub, 'listening')]);
  const portOf = (listener: typeof server) => {
    const address = listener.address();
    if (!address || typeof address === 'string')
      throw new Error('The egress tunnel could not listen');
    return address.port;
  };

  return {
    proxyPort: portOf(server),
    hubPort: portOf(hub),
    close: async () => {
      for (const tunnel of tunnels.values()) tunnel.close();
      tunnels.clear();
      upgrades.close();
      for (const socket of sockets) socket.destroy();
      await Promise.all(
        [server, hub].map(
          (listener) => new Promise<void>((resolve) => listener.close(() => resolve())),
        ),
      );
    },
  };
}
