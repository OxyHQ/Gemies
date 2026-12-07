/**
 * The limits the API holds a computer to, whatever the browser or the daemon does (ADR 0053): web
 * ports only, bounded connections and new ones a minute, a daily byte budget, and only streams the
 * browser opened.
 */
import {
  decodeEgressFrame,
  EGRESS_FRAME,
  EGRESS_MAX_STREAMS,
  encodeEgressDestination,
  encodeEgressFrame,
} from '@gemies/os-protocol';
import { describe, expect, it, vi } from 'vitest';
import { EgressBudget, EgressTunnel, type EgressUpstream } from '../egress-tunnel.js';

function tunnel(budget = new EgressBudget()) {
  let fromBrowser: (frame: Buffer) => void = () => undefined;
  let upstreamClosed: () => void = () => undefined;
  const toBrowser: Buffer[] = [];
  const toComputer: Buffer[] = [];
  const closed = vi.fn();
  const upstream: EgressUpstream = {
    send: (frame) => toBrowser.push(frame),
    close: vi.fn(),
    onFrame: (handler) => {
      fromBrowser = handler;
    },
    onClose: (handler) => {
      upstreamClosed = handler;
    },
  };
  const made = new EgressTunnel({
    channel: 7,
    upstream,
    budget,
    toComputer: (frame) => toComputer.push(frame),
    onClosed: closed,
  });
  const open = (stream: number, port = 443) =>
    fromBrowser(
      encodeEgressFrame(
        EGRESS_FRAME.open,
        0,
        stream,
        encodeEgressDestination({ host: 'example.com', port }),
      ),
    );
  const data = (stream: number, bytes: number) =>
    fromBrowser(encodeEgressFrame(EGRESS_FRAME.data, 0, stream, Buffer.alloc(bytes)));
  const decoded = (frames: Buffer[]) =>
    frames.map((frame) => {
      const { type, channel, stream, payload } = decodeEgressFrame(frame)!;
      return { type, channel, stream, text: payload.toString() };
    });
  return {
    made,
    open,
    data,
    upstream,
    closed,
    upstreamClosed: () => upstreamClosed(),
    toBrowser: () => decoded(toBrowser),
    toComputer: () => decoded(toComputer),
  };
}

const reasons = (frames: { type: number; text: string }[]) =>
  frames.filter((f) => f.type === EGRESS_FRAME.close).map((f) => f.text);

describe('a routed session on this instance', () => {
  it('passes web ports on, under the daemon’s channel, and refuses every other', () => {
    const t = tunnel();
    t.open(1, 443);
    t.open(2, 80);
    for (const [index, port] of [22, 25, 8080, 3128].entries()) t.open(10 + index, port);
    expect(t.toComputer().map((f) => [f.channel, f.stream])).toEqual([
      [7, 1],
      [7, 2],
    ]);
    expect(reasons(t.toBrowser())).toEqual(['blocked', 'blocked', 'blocked', 'blocked']);
  });

  it('forwards only streams the browser opened, and never an open from the computer', () => {
    const t = tunnel();
    t.open(1);
    t.made.fromComputer(encodeEgressFrame(EGRESS_FRAME.data, 7, 99, Buffer.from('x')));
    t.made.fromComputer(
      encodeEgressFrame(
        EGRESS_FRAME.open,
        7,
        1,
        encodeEgressDestination({ host: 'evil', port: 443 }),
      ),
    );
    expect(t.toBrowser()).toEqual([]);
    t.made.fromComputer(encodeEgressFrame(EGRESS_FRAME.data, 7, 1, Buffer.from('ok')));
    expect(t.toBrowser()).toEqual([{ type: EGRESS_FRAME.data, channel: 0, stream: 1, text: 'ok' }]);
  });

  it('caps connections at once and new connections a minute', () => {
    const t = tunnel();
    for (let stream = 1; stream <= EGRESS_MAX_STREAMS + 1; stream++) t.open(stream);
    expect(t.toComputer()).toHaveLength(EGRESS_MAX_STREAMS);
    expect(reasons(t.toBrowser())).toEqual(['limit']);

    let at = 0;
    const slow = tunnel(new EgressBudget(() => at, 1e9, 2));
    slow.open(1);
    slow.open(2);
    slow.open(3);
    expect(slow.toComputer()).toHaveLength(2);
    at = 61_000;
    slow.open(4);
    expect(slow.toComputer()).toHaveLength(3);
  });

  it('ends when the day’s bytes are spent, and counts what it carried', () => {
    const t = tunnel(new EgressBudget(Date.now, 100));
    t.open(1);
    t.data(1, 60);
    t.made.fromComputer(encodeEgressFrame(EGRESS_FRAME.data, 7, 1, Buffer.alloc(50)));
    expect(t.closed).toHaveBeenCalledWith({ bytesUp: 60, bytesDown: 50, connections: 1 });
    expect(t.upstream.close).toHaveBeenCalled();
    expect(reasons(t.toComputer())).toEqual(['done']);
  });

  it('closes the computer’s connections when the browser’s side goes', () => {
    const t = tunnel();
    t.open(1);
    t.open(2);
    t.upstreamClosed();
    expect(reasons(t.toComputer())).toEqual(['done', 'done']);
    expect(t.closed).toHaveBeenCalledOnce();
  });
});
