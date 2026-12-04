/**
 * The frames of a routed connection (Gemies ADR 0053). Mirrors OxyHQ/Gemies'
 * `packages/gemies-os-protocol/src/egress.ts`; `egress-e2e.test.ts` runs the two together.
 *
 *     [type u8][channel u32][stream u32][payload]
 */
export const FRAME = { open: 1, opened: 2, data: 3, credit: 4, close: 5 } as const;
export type FrameType = (typeof FRAME)[keyof typeof FRAME];

export type CloseReason = 'done' | 'blocked' | 'unreachable' | 'limit' | 'refused' | 'protocol';

export const HEADER_BYTES = 9;
export const CHUNK_BYTES = 16 * 1024;
/** Unacknowledged DATA a side may have per stream and direction. */
export const WINDOW_BYTES = 128 * 1024;

export interface Frame {
  readonly type: FrameType;
  readonly channel: number;
  readonly stream: number;
  readonly payload: Buffer;
}

const TYPES: readonly number[] = Object.values(FRAME);

export function encodeFrame(
  type: FrameType,
  channel: number,
  stream: number,
  payload: Uint8Array = Buffer.alloc(0),
): Buffer {
  const frame = Buffer.allocUnsafe(HEADER_BYTES + payload.length);
  frame.writeUInt8(type, 0);
  frame.writeUInt32BE(channel, 1);
  frame.writeUInt32BE(stream, 5);
  frame.set(payload, HEADER_BYTES);
  return frame;
}

export function decodeFrame(data: Buffer): Frame | null {
  if (data.length < HEADER_BYTES || data.length > HEADER_BYTES + CHUNK_BYTES) return null;
  const type = data.readUInt8(0);
  if (!TYPES.includes(type)) return null;
  return {
    type: type as FrameType,
    channel: data.readUInt32BE(1),
    stream: data.readUInt32BE(5),
    payload: data.subarray(HEADER_BYTES),
  };
}

export function decodeDestination(payload: Buffer): { host: string; port: number } | null {
  try {
    const { host, port } = JSON.parse(payload.toString('utf8')) as Record<string, unknown>;
    return typeof host === 'string' &&
      host.length > 0 &&
      host.length <= 253 &&
      typeof port === 'number' &&
      Number.isInteger(port)
      ? { host, port }
      : null;
  } catch {
    return null;
  }
}

export function creditPayload(bytes: number): Buffer {
  const payload = Buffer.allocUnsafe(4);
  payload.writeUInt32BE(bytes, 0);
  return payload;
}
