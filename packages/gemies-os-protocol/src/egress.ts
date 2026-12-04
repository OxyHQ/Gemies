/**
 * Routing a gemie's browser through its person's own computer (Gemies ADR 0053): the wire.
 *
 * One TCP connection of the browser is one STREAM. Its bytes cross three hops as the same binary
 * frame: the browser's egress proxy → GemiesOS's control API → the Gemies API instance that holds
 * the computer's socket → the daemon (`@gemies/cli`), which dials the destination. Only the two
 * ends keep stream state; the hops in between forward frames and count them.
 *
 *     [type u8][channel u32][stream u32][payload]
 *
 * `channel` names one browser session's tunnel on a socket that carries several (the daemon's);
 * between the egress proxy and the API it is 0. `stream` is chosen by the egress proxy.
 *
 * Flow control is per stream and per direction: a side may have {@link EGRESS_WINDOW_BYTES} of
 * DATA unacknowledged and waits for CREDIT, so no hop buffers more than window × streams.
 *
 * `@gemies/cli` is published on its own and keeps a mirror of this file
 * (`packages/cli/src/external/egress/wire.ts`); `egress-e2e.test.ts` runs the two together.
 */
import { z } from 'zod';

/** The only destination ports a routed browser may reach. */
export const EGRESS_PORTS: readonly number[] = [80, 443];

export const EGRESS_FRAME = {
  /** Proxy → daemon: dial `{host, port}`. */
  open: 1,
  /** Daemon → proxy: connected. */
  opened: 2,
  data: 3,
  /** The receiver consumed this many bytes (u32): the sender may send as many again. */
  credit: 4,
  /** Either side: the stream is over. Payload: an {@link EgressCloseReason}. */
  close: 5,
} as const;

export type EgressFrameType = (typeof EGRESS_FRAME)[keyof typeof EGRESS_FRAME];

export const EGRESS_CLOSE_REASONS = [
  'done',
  'blocked',
  'unreachable',
  'limit',
  'refused',
  'protocol',
] as const;

export type EgressCloseReason = (typeof EGRESS_CLOSE_REASONS)[number];

export const EGRESS_HEADER_BYTES = 9;
export const EGRESS_CHUNK_BYTES = 16 * 1024;
export const EGRESS_WINDOW_BYTES = 128 * 1024;
export const EGRESS_MAX_FRAME_BYTES = EGRESS_HEADER_BYTES + EGRESS_CHUNK_BYTES;
/** Streams one browser session may have open at once. */
export const EGRESS_MAX_STREAMS = 48;

/** What names a browser session's tunnel: minted by the Gemies API for that session only. */
export const egressSessionSchema = z
  .object({
    sessionId: z.string().regex(/^[0-9a-f]{32}$/),
    secret: z.string().regex(/^[0-9a-f]{64}$/),
  })
  .strict();

export type EgressSession = z.infer<typeof egressSessionSchema>;

/**
 * The route an `open` asks for: absent, from this host; a session's credentials, a new routed
 * session; `keep`, the routed session that is already open.
 */
export const browserEgressRequestSchema = z.union([egressSessionSchema, z.literal('keep')]);

export type BrowserEgressRequest = z.infer<typeof browserEgressRequestSchema>;

export interface EgressFrame {
  type: EgressFrameType;
  channel: number;
  stream: number;
  payload: Buffer;
}

const TYPES: readonly number[] = Object.values(EGRESS_FRAME);

export function encodeEgressFrame(
  type: EgressFrameType,
  channel: number,
  stream: number,
  payload: Uint8Array = Buffer.alloc(0),
): Buffer {
  const frame = Buffer.allocUnsafe(EGRESS_HEADER_BYTES + payload.length);
  frame.writeUInt8(type, 0);
  frame.writeUInt32BE(channel, 1);
  frame.writeUInt32BE(stream, 5);
  frame.set(payload, EGRESS_HEADER_BYTES);
  return frame;
}

/** `null` for anything that is not a well-formed frame within the size limit. */
export function decodeEgressFrame(data: Buffer): EgressFrame | null {
  if (data.length < EGRESS_HEADER_BYTES || data.length > EGRESS_MAX_FRAME_BYTES) return null;
  const type = data.readUInt8(0);
  if (!TYPES.includes(type)) return null;
  return {
    type: type as EgressFrameType,
    channel: data.readUInt32BE(1),
    stream: data.readUInt32BE(5),
    payload: data.subarray(EGRESS_HEADER_BYTES),
  };
}

const openSchema = z
  .object({ host: z.string().min(1).max(253), port: z.number().int().min(1).max(65535) })
  .strict();

export type EgressDestination = z.infer<typeof openSchema>;

export function encodeEgressDestination(destination: EgressDestination): Buffer {
  return Buffer.from(JSON.stringify(destination), 'utf8');
}

export function decodeEgressDestination(payload: Buffer): EgressDestination | null {
  try {
    const parsed = openSchema.safeParse(JSON.parse(payload.toString('utf8')));
    return parsed.success ? parsed.data : null;
  } catch {
    return null;
  }
}

export function encodeEgressCredit(bytes: number): Buffer {
  const payload = Buffer.allocUnsafe(4);
  payload.writeUInt32BE(bytes, 0);
  return payload;
}

/** The bytes a CREDIT frame returns, or 0 when it is malformed. */
export function decodeEgressCredit(payload: Buffer): number {
  return payload.length === 4 ? payload.readUInt32BE(0) : 0;
}

export function decodeEgressCloseReason(payload: Buffer): EgressCloseReason {
  const reason = payload.toString('utf8');
  return (EGRESS_CLOSE_REASONS as readonly string[]).includes(reason)
    ? (reason as EgressCloseReason)
    : 'protocol';
}
