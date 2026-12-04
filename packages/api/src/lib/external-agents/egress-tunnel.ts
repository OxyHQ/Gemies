/**
 * One routed browser session on the API instance that holds the person's computer (ADR 0053): the
 * middle of the path between the browser's egress container and the daemon.
 *
 * It passes frames both ways under the daemon socket's channel and holds the server's side of the
 * limits, whatever either end does: only ports 80 and 443, a bounded number of connections and of
 * new connections a minute, a daily byte budget, and an end for a tunnel nothing uses. It counts
 * bytes and connections for the audit; it never reads what they carry and never logs a destination.
 */
import {
  decodeEgressDestination,
  decodeEgressFrame,
  EGRESS_FRAME,
  EGRESS_MAX_STREAMS,
  EGRESS_PORTS,
  type EgressCloseReason,
  encodeEgressFrame,
} from '@gemies/os-protocol';
import {
  EGRESS_MAX_BYTES_PER_DAY,
  EGRESS_MAX_OPENS_PER_MINUTE,
  EGRESS_TUNNEL_IDLE_MS,
} from '../../domain/external-agent.js';

/** The connection to GemiesOS, which ends at the browser's egress container. */
export interface EgressUpstream {
  send(frame: Buffer): void;
  close(): void;
  onFrame(handler: (frame: Buffer) => void): void;
  onClose(handler: () => void): void;
}

/** What one computer has carried: shared by its tunnels on this instance. */
export class EgressBudget {
  private day = '';
  private bytes = 0;
  private opens: number[] = [];

  constructor(
    private readonly now: () => number = Date.now,
    private readonly maxBytesPerDay = EGRESS_MAX_BYTES_PER_DAY,
    private readonly maxOpensPerMinute = EGRESS_MAX_OPENS_PER_MINUTE,
  ) {}

  private today(): string {
    return new Date(this.now()).toISOString().slice(0, 10);
  }

  private roll(): void {
    const day = this.today();
    if (day !== this.day) {
      this.day = day;
      this.bytes = 0;
    }
  }

  /** What earlier sessions already used today, as the audit recorded it. */
  seed(bytes: number): void {
    this.roll();
    this.bytes = Math.max(this.bytes, bytes);
  }

  /** False once the day's bytes are spent. */
  spend(bytes: number): boolean {
    this.roll();
    this.bytes += bytes;
    return this.bytes <= this.maxBytesPerDay;
  }

  exhausted(): boolean {
    this.roll();
    return this.bytes >= this.maxBytesPerDay;
  }

  /** Takes one new connection from the minute's allowance, if there is one. */
  open(): boolean {
    const at = this.now();
    this.opens = this.opens.filter((time) => at - time < 60_000);
    if (this.opens.length >= this.maxOpensPerMinute) return false;
    this.opens.push(at);
    return true;
  }
}

export interface EgressTotals {
  bytesUp: number;
  bytesDown: number;
  connections: number;
}

export interface EgressTunnelOptions {
  /** Names this tunnel on the daemon's socket. */
  channel: number;
  upstream: EgressUpstream;
  /** Sends a binary frame to the daemon; a no-op once its socket is gone. */
  toComputer: (frame: Buffer) => void;
  budget: EgressBudget;
  /** Called once, when the tunnel ends for any reason. */
  onClosed: (totals: EgressTotals) => void;
  idleMs?: number;
}

export class EgressTunnel {
  private readonly streams = new Set<number>();
  private readonly totals: EgressTotals = { bytesUp: 0, bytesDown: 0, connections: 0 };
  private closed = false;
  private idle: NodeJS.Timeout | undefined;

  /** True once the route has ended; it never reopens. */
  get ended(): boolean {
    return this.closed;
  }

  constructor(private readonly options: EgressTunnelOptions) {
    options.upstream.onFrame((frame) => this.fromBrowser(frame));
    options.upstream.onClose(() => this.close());
    this.touch();
  }

  private touch(): void {
    clearTimeout(this.idle);
    this.idle = setTimeout(() => this.close(), this.options.idleMs ?? EGRESS_TUNNEL_IDLE_MS);
    this.idle.unref?.();
  }

  private refuse(stream: number, reason: EgressCloseReason): void {
    this.options.upstream.send(
      encodeEgressFrame(EGRESS_FRAME.close, 0, stream, Buffer.from(reason)),
    );
  }

  private fromBrowser(data: Buffer): void {
    if (this.closed) return;
    const frame = decodeEgressFrame(data);
    if (!frame) {
      this.close();
      return;
    }
    const { type, stream, payload } = frame;
    if (type === EGRESS_FRAME.open) {
      const destination = decodeEgressDestination(payload);
      if (!destination || !EGRESS_PORTS.includes(destination.port)) {
        this.refuse(stream, 'blocked');
        return;
      }
      if (
        this.streams.has(stream) ||
        this.streams.size >= EGRESS_MAX_STREAMS ||
        this.options.budget.exhausted() ||
        !this.options.budget.open()
      ) {
        this.refuse(stream, 'limit');
        return;
      }
      this.streams.add(stream);
      this.totals.connections += 1;
    } else if (!this.streams.has(stream)) {
      return;
    }
    // A browser never answers its own open.
    if (type === EGRESS_FRAME.opened) return;
    this.touch();
    if (type === EGRESS_FRAME.data) {
      this.totals.bytesUp += payload.length;
      if (!this.options.budget.spend(payload.length)) {
        this.close();
        return;
      }
    }
    if (type === EGRESS_FRAME.close) this.streams.delete(stream);
    this.options.toComputer(encodeEgressFrame(type, this.options.channel, stream, payload));
  }

  fromComputer(data: Buffer): void {
    if (this.closed) return;
    const frame = decodeEgressFrame(data);
    // A daemon only answers streams the browser opened; it opens none of its own.
    if (!frame || frame.type === EGRESS_FRAME.open || !this.streams.has(frame.stream)) return;
    const { type, stream, payload } = frame;
    this.touch();
    if (type === EGRESS_FRAME.data) {
      this.totals.bytesDown += payload.length;
      if (!this.options.budget.spend(payload.length)) {
        this.close();
        return;
      }
    }
    if (type === EGRESS_FRAME.close) this.streams.delete(stream);
    this.options.upstream.send(encodeEgressFrame(type, 0, stream, payload));
  }

  /** Ends the route: the computer drops its connections and the session reaches nothing more. */
  close(): void {
    if (this.closed) return;
    this.closed = true;
    clearTimeout(this.idle);
    for (const stream of this.streams) {
      this.options.toComputer(
        encodeEgressFrame(EGRESS_FRAME.close, this.options.channel, stream, Buffer.from('done')),
      );
    }
    this.streams.clear();
    this.options.upstream.close();
    this.options.onClosed({ ...this.totals });
  }
}
