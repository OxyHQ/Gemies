/**
 * A routed browser session's tunnel, through the control API (Gemies ADR 0053).
 *
 *     GET /v1/actors/:actor/browser/egress   (WebSocket; workload token)
 *     → { type: 'attach', sessionId, secret }
 *     ← { type: 'ready' } | { type: 'error', code, message }
 *     ↔ binary egress frames
 *
 * The Gemies API instance that holds the person's computer opens it: the one connection between
 * that instance and the browser's egress container, which is only reachable on the browser's
 * internal network. This process starts the browser stack if need be, registers the session on the
 * egress container's hub and then passes frames both ways without reading them. Either side
 * closing closes the other, and the session reaches nothing more.
 */
import type { IncomingMessage, Server } from 'node:http';
import type { Duplex } from 'node:stream';
import { egressSessionSchema, EGRESS_MAX_FRAME_BYTES } from '@gemies/os-protocol';
import { WebSocket, WebSocketServer } from 'ws';
import { z } from 'zod';
import type { WorkloadAuthority } from './attestation.js';
import type { BrowserService } from './browser-service.js';
import { HostError } from './errors.js';

const PATH = /^\/v1\/actors\/([^/]+)\/browser\/egress$/;
const ATTACH_TIMEOUT_MS = 10_000;
const HEARTBEAT_MS = 20_000;
const CONNECT_ATTEMPTS = 20;
const CONNECT_RETRY_MS = 250;

const attachSchema = z.object({ type: z.literal('attach') }).extend(egressSessionSchema.shape);

export interface EgressBridgeOptions {
  authority: Pick<WorkloadAuthority, 'verifyToken'>;
  /** Null when the browser is turned off on this host. */
  browser: Pick<BrowserService, 'egressTarget' | 'tunnelOpened'> | null;
  log: { warn: (obj: object, msg: string) => void };
  heartbeatMs?: number;
}

const refuse = (socket: Duplex, status: string) =>
  socket.end(`HTTP/1.1 ${status}\r\nConnection: close\r\nContent-Length: 0\r\n\r\n`);

/** The egress hub, once the container is listening. */
async function connectHub(url: string, token: string): Promise<WebSocket> {
  for (let attempt = 1; ; attempt += 1) {
    try {
      return await new Promise<WebSocket>((resolve, reject) => {
        const socket = new WebSocket(url, {
          headers: { authorization: `Bearer ${token}` },
          maxPayload: EGRESS_MAX_FRAME_BYTES,
        });
        const failed = (error: Error) => reject(error);
        socket.once('error', failed);
        socket.once('open', () => {
          socket.off('error', failed);
          resolve(socket);
        });
      });
    } catch (error) {
      if (attempt >= CONNECT_ATTEMPTS) throw error;
      await new Promise((resolve) => setTimeout(resolve, CONNECT_RETRY_MS));
    }
  }
}

/** Terminates a socket that stopped answering pings, so a vanished peer ends the route. */
function heartbeat(socket: WebSocket, everyMs: number): () => void {
  let answered = true;
  socket.on('pong', () => {
    answered = true;
  });
  const timer = setInterval(() => {
    if (socket.readyState !== WebSocket.OPEN) return;
    if (!answered) {
      socket.terminate();
      return;
    }
    answered = false;
    socket.ping();
  }, everyMs);
  timer.unref?.();
  return () => clearInterval(timer);
}

export function attachEgressBridge(server: Server, options: EgressBridgeOptions): () => void {
  const upgrades = new WebSocketServer({ noServer: true, maxPayload: EGRESS_MAX_FRAME_BYTES });
  const everyMs = options.heartbeatMs ?? HEARTBEAT_MS;

  const serve = (api: WebSocket, actorId: string) => {
    let hub: WebSocket | null = null;
    let release: (() => void) | null = null;
    let attaching = false;
    const stopApiHeartbeat = heartbeat(api, everyMs);
    let stopHubHeartbeat: (() => void) | null = null;
    const attachTimer = setTimeout(() => api.terminate(), ATTACH_TIMEOUT_MS);

    const fail = (error: unknown) => {
      const code = error instanceof HostError ? error.code : 'egress_unavailable';
      const message =
        error instanceof HostError ? error.message : 'The browser could not take the route';
      if (!(error instanceof HostError)) options.log.warn({}, 'egress tunnel failed');
      if (api.readyState === WebSocket.OPEN) {
        api.send(JSON.stringify({ type: 'error', code, message }));
      }
      api.close(1011);
    };

    api.on('error', () => api.terminate());
    api.on('close', () => {
      clearTimeout(attachTimer);
      stopApiHeartbeat();
      stopHubHeartbeat?.();
      release?.();
      hub?.terminate();
    });
    api.on('message', (data: Buffer, isBinary: boolean) => {
      if (hub && release) {
        if (isBinary && hub.readyState === WebSocket.OPEN) hub.send(data);
        return;
      }
      if (attaching) return;
      attaching = true;
      clearTimeout(attachTimer);
      void (async () => {
        if (!options.browser) {
          throw new HostError('The browser is turned off on this host', 404, 'browser_disabled');
        }
        const attach = attachSchema.parse(JSON.parse(data.toString('utf8')));
        const target = await options.browser.egressTarget(actorId);
        const socket = await connectHub(target.url, target.token);
        if (api.readyState !== WebSocket.OPEN) {
          socket.terminate();
          return;
        }
        hub = socket;
        stopHubHeartbeat = heartbeat(socket, everyMs);
        socket.on('error', () => socket.terminate());
        socket.on('close', () => {
          release?.();
          api.close(1011);
        });
        socket.on('message', (frame: Buffer, binary: boolean) => {
          if (binary) {
            if (api.readyState === WebSocket.OPEN) api.send(frame);
            return;
          }
          // The hub's one text message: the session is registered.
          if (release) return;
          release = (options.browser as NonNullable<typeof options.browser>).tunnelOpened(
            actorId,
            attach.sessionId,
            () => api.close(1000),
          );
          api.send(JSON.stringify({ type: 'ready' }));
        });
        socket.send(
          JSON.stringify({ type: 'register', sessionId: attach.sessionId, secret: attach.secret }),
        );
      })().catch(fail);
    });
  };

  const onUpgrade = (request: IncomingMessage, socket: Duplex, head: Buffer) => {
    // Not `new URL`: it throws on a request target such as `//`, and nothing here has
    // authenticated yet.
    const match = PATH.exec((request.url ?? '/').split('?')[0] as string);
    if (!match) {
      refuse(socket, '404 Not Found');
      return;
    }
    const header = request.headers.authorization;
    if (
      !options.authority.verifyToken(header?.startsWith('Bearer ') ? header.slice(7) : undefined)
    ) {
      refuse(socket, '401 Unauthorized');
      return;
    }
    let actorId: string;
    try {
      actorId = decodeURIComponent(match[1] as string);
    } catch {
      refuse(socket, '400 Bad Request');
      return;
    }
    upgrades.handleUpgrade(request, socket, head, (ws) => serve(ws, actorId));
  };

  // GemiesOS's only upgrade: there is nothing else on this server to route.
  server.on('upgrade', onUpgrade);
  return () => {
    server.off('upgrade', onUpgrade);
    for (const client of upgrades.clients) client.terminate();
    upgrades.close();
  };
}
