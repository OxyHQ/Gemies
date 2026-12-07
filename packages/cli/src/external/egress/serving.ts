/**
 * The daemon's side of routing (Gemies ADR 0053): it receives the browser's connections as frames on
 * the socket it already holds open to Gemies, dials them from this computer and passes bytes both
 * ways. Nothing listens here.
 *
 * A connection is dialled only when every gate holds: this computer's own consent (read from disk
 * for each one, and watched, so `gemies egress off` cuts what is open within a second), Gemies last
 * saying the person's switch is on, a public destination on ports 80 or 443 (`filter.ts`) and the
 * computer's limits (`limits.ts`).
 */
import { connect as netConnect, type Socket } from 'node:net';
import type { DaemonFrame } from '../types.js';
import { destinationAddress, type Interfaces, type Resolve } from './filter.js';
import type { EgressLimits } from './limits.js';
import {
  CHUNK_BYTES,
  type CloseReason,
  creditPayload,
  decodeDestination,
  decodeFrame,
  encodeFrame,
  FRAME,
  WINDOW_BYTES,
} from './wire.js';

export const CONSENT_POLL_MS = 500;
const CONNECT_TIMEOUT_MS = 15_000;
const IDLE_TIMEOUT_MS = 120_000;

export interface EgressLocalState {
  /** This computer's consent is on, for the current wording. */
  readonly allowed: boolean;
  /** ISO time it was last taken back here. */
  readonly revokedAt?: string;
}

/** What `gemies status` shows about this connection's routing. */
export interface EgressStatus {
  readonly allowedHere: boolean;
  /** Gemies' last word on the person's switch; null before it has said anything. */
  readonly onInGemies: boolean | null;
}

export interface EgressDaemonOptions {
  /** Read afresh for every connection and on every poll: never cached. */
  readonly local: () => EgressLocalState;
  /** The computer's allowance, shared by every connection of this daemon. */
  readonly limits: EgressLimits;
  readonly onStatus?: (status: EgressStatus) => void;
  readonly pollMs?: number;
  /**
   * This computer's own public addresses, IPv4 and IPv6, never to be dialled: a router can serve
   * its administration to whoever reaches them from inside (NAT hairpin). Asked once a connection.
   */
  readonly publicAddresses?: () => Promise<readonly string[]>;
  /** Replaced by tests. */
  readonly resolve?: Resolve;
  readonly interfaces?: () => Interfaces;
  readonly connect?: (options: { host: string; port: number; family: 4 | 6 }) => Socket;
}

export interface EgressServing {
  /** The socket authenticated; `supported` when this Gemies knows about routing. */
  authenticated(supported: boolean): void;
  serverState(frame: { active: boolean; consentAt?: string; publicAddress?: string }): void;
  binary(data: Buffer): void;
  /** The socket went away: every connection it carried ends now. */
  connectionLost(): void;
  stop(): void;
}

interface Stream {
  socket: Socket | null;
  /** Bytes from the site waiting for the browser's credit. */
  readonly queue: Buffer[];
  credit: number;
  /** The site finished; the close goes out once the queue has. */
  ended: boolean;
  bytes: number;
}

export function createEgressServing(
  options: EgressDaemonOptions & {
    readonly send: (frame: DaemonFrame) => void;
    readonly sendBinary: (data: Buffer) => void;
    readonly log: (message: string) => void;
  },
): EgressServing {
  const { limits } = options;
  const dial = options.connect ?? ((target) => netConnect(target));
  const streams = new Map<string, Stream>();
  let supported = false;
  let server: { active: boolean; consentAt?: string; publicAddress?: string } | null = null;
  let reported: boolean | null = null;
  let revokedFor: string | undefined;
  let lastStatus = '';
  let own: Promise<readonly string[]> | null = null;
  let timer: NodeJS.Timeout | undefined;

  const keyOf = (channel: number, stream: number) => `${channel}:${stream}`;

  const emit = (channel: number, stream: number, reason: CloseReason) => {
    options.sendBinary(encodeFrame(FRAME.close, channel, stream, Buffer.from(reason)));
  };

  const drop = (key: string) => {
    const entry = streams.get(key);
    if (!entry) return;
    streams.delete(key);
    entry.socket?.destroy();
    limits.closed();
  };

  const finish = (channel: number, stream: number, reason: CloseReason) => {
    if (!streams.has(keyOf(channel, stream))) return;
    drop(keyOf(channel, stream));
    emit(channel, stream, reason);
  };

  const dropAll = () => {
    for (const key of [...streams.keys()]) drop(key);
  };

  /** Counts one connection's bytes; ends it past its own cap or the day's. */
  const count = (channel: number, stream: number, entry: Stream, bytes: number): boolean => {
    entry.bytes += bytes;
    const withinDay = limits.spend(bytes);
    if (withinDay && entry.bytes <= limits.maxStreamBytes) return true;
    finish(channel, stream, 'limit');
    return false;
  };

  /** Sends what the browser has room for; stops reading the site while it has none. */
  const flush = (channel: number, stream: number, entry: Stream) => {
    while (entry.queue.length > 0 && entry.credit > 0) {
      const head = entry.queue[0] as Buffer;
      const size = Math.min(CHUNK_BYTES, head.length, entry.credit);
      options.sendBinary(encodeFrame(FRAME.data, channel, stream, head.subarray(0, size)));
      entry.credit -= size;
      if (size === head.length) entry.queue.shift();
      else entry.queue[0] = head.subarray(size);
    }
    if (entry.queue.length > 0) entry.socket?.pause();
    else if (entry.ended) finish(channel, stream, 'done');
    else entry.socket?.resume();
  };

  const allowedNow = () => options.local().allowed && server?.active === true;

  const open = async (channel: number, stream: number, payload: Buffer) => {
    const key = keyOf(channel, stream);
    if (streams.has(key)) return;
    if (!allowedNow()) return emit(channel, stream, 'refused');
    const destination = decodeDestination(payload);
    if (!destination) return emit(channel, stream, 'protocol');
    if (!limits.open()) return emit(channel, stream, 'limit');
    const entry: Stream = {
      socket: null,
      queue: [],
      credit: WINDOW_BYTES,
      ended: false,
      bytes: 0,
    };
    streams.set(key, entry);
    own ??= (options.publicAddresses?.() ?? Promise.resolve([])).catch(() => []);
    const result = await destinationAddress(destination.host, destination.port, {
      ...(options.resolve ? { resolve: options.resolve } : {}),
      ...(options.interfaces ? { interfaces: options.interfaces } : {}),
      deny: [...(await own), ...(server?.publicAddress ? [server.publicAddress] : [])],
    });
    // Closed, or switched off, while the name was resolving.
    if (streams.get(key) !== entry) return;
    if (!result.ok) return finish(channel, stream, result.reason);
    if (!allowedNow()) return finish(channel, stream, 'refused');
    // To the address that was checked, never to the name again.
    const socket = dial({ host: result.address, port: destination.port, family: result.family });
    entry.socket = socket;
    const connectTimer = setTimeout(
      () => finish(channel, stream, 'unreachable'),
      CONNECT_TIMEOUT_MS,
    );
    socket.once('connect', () => {
      clearTimeout(connectTimer);
      // Not `done`: the other end must not read a cut answer as a complete one.
      socket.setTimeout(IDLE_TIMEOUT_MS, () => finish(channel, stream, 'unreachable'));
      options.sendBinary(encodeFrame(FRAME.opened, channel, stream));
    });
    socket.on('data', (data: Buffer) => {
      if (streams.get(key) !== entry || !count(channel, stream, entry, data.length)) return;
      entry.queue.push(data);
      flush(channel, stream, entry);
    });
    socket.on('end', () => {
      if (streams.get(key) !== entry) return;
      entry.ended = true;
      flush(channel, stream, entry);
    });
    // A reset is a failure, never an end: what was still queued is lost with it.
    socket.on('error', () => finish(channel, stream, 'unreachable'));
    socket.on('close', () => {
      clearTimeout(connectTimer);
      if (streams.get(key) !== entry) return;
      entry.ended = true;
      flush(channel, stream, entry);
    });
  };

  /** Tells Gemies what this computer allows, and cuts what is open the moment it stops. */
  const sync = () => {
    const local = options.local();
    if (!local.allowed) dropAll();
    const status: EgressStatus = {
      allowedHere: local.allowed,
      onInGemies: server ? server.active : null,
    };
    const text = JSON.stringify(status);
    if (text !== lastStatus) {
      lastStatus = text;
      options.onStatus?.(status);
    }
    if (!supported) return;
    // Taken back HERE after the person switched it on THERE: their switch goes off too.
    const revoke =
      !local.allowed &&
      local.revokedAt !== undefined &&
      server?.active === true &&
      server.consentAt !== undefined &&
      Date.parse(local.revokedAt) >= Date.parse(server.consentAt) &&
      revokedFor !== server.consentAt;
    if (reported === local.allowed && !revoke) return;
    reported = local.allowed;
    if (revoke) revokedFor = server?.consentAt;
    options.send({ type: 'egress-state', allowed: local.allowed, ...(revoke ? { revoke } : {}) });
    options.log(
      local.allowed
        ? 'browser routing is allowed on this computer'
        : 'browser routing is not allowed on this computer',
    );
  };

  const stopWatching = () => {
    clearInterval(timer);
    timer = undefined;
  };

  return {
    authenticated(serverSupports) {
      supported = serverSupports;
      server = null;
      reported = null;
      // The network may have changed while disconnected.
      own = null;
      sync();
      stopWatching();
      timer = setInterval(sync, options.pollMs ?? CONSENT_POLL_MS);
      timer.unref?.();
    },
    serverState(frame) {
      server = frame;
      if (!frame.active) dropAll();
      sync();
    },
    binary(data) {
      const frame = decodeFrame(data);
      if (!frame) return;
      const { type, channel, stream, payload } = frame;
      if (type === FRAME.open) {
        void open(channel, stream, payload);
        return;
      }
      const key = keyOf(channel, stream);
      const entry = streams.get(key);
      if (!entry) return;
      if (type === FRAME.close) {
        drop(key);
        return;
      }
      if (type === FRAME.credit) {
        if (payload.length !== 4) return;
        entry.credit = Math.min(WINDOW_BYTES, entry.credit + payload.readUInt32BE(0));
        flush(channel, stream, entry);
        return;
      }
      if (type !== FRAME.data) return;
      if (!entry.socket || !options.local().allowed) {
        finish(channel, stream, 'refused');
        return;
      }
      // A sender that ignores the window is not buffered for.
      if (entry.socket.writableLength + payload.length > WINDOW_BYTES) {
        finish(channel, stream, 'protocol');
        return;
      }
      if (!count(channel, stream, entry, payload.length)) return;
      entry.socket.write(payload, (error) => {
        if (!error && streams.get(key) === entry) {
          options.sendBinary(
            encodeFrame(FRAME.credit, channel, stream, creditPayload(payload.length)),
          );
        }
      });
    },
    connectionLost() {
      supported = false;
      server = null;
      reported = null;
      stopWatching();
      dropAll();
      limits.flush();
    },
    stop() {
      this.connectionLost();
    },
  };
}
