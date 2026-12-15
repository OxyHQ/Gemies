/**
 * Where a turn's replay buffer lives, so any instance can resume a turn another one is running.
 *
 * The instance that runs the turn is the only writer (`TurnEventLog`); a resume request may land
 * on any instance and reads. With Redis the buffer is a sorted set per turn scored by sequence
 * number, with its meta and its checkpoint beside it, and live frames reach other instances over
 * pub/sub, the way the room bus does (`room/bus.ts`). Without Redis it is a process-local map, which
 * is also what the tests run on. A buffer is an optimisation of the stored turn, never its record:
 * every write is best effort and a read that finds nothing falls back to the stored message.
 */

import { EventEmitter } from 'node:events';
import type Redis from 'ioredis';
import {
  TURN_REPLAY_ACTIVE_TTL_SECONDS,
  TURN_REPLAY_FINISHED_TTL_SECONDS,
  type ReplayFrame,
  type TurnReplayMeta,
  type TurnReplayStatus,
  type TurnSnapshot,
} from '../../../domain/chat-turn-replay.js';
import { log } from '../../logger.js';
import { getRedisClient, getRedisSubClient } from '../../redis.js';

/** What a subscriber hears of a running turn. */
export type LiveEvent =
  | { readonly kind: 'frame'; readonly frame: ReplayFrame }
  | { readonly kind: 'end'; readonly status: TurnReplayStatus };

export interface ReplayAppend {
  readonly frame: ReplayFrame;
  readonly meta: TurnReplayMeta;
  /**
   * Drop every frame at or below this number. Always sent with `checkpoint`, in one step, so the
   * dropped frames are never missing without their state being recorded.
   */
  readonly evictThrough?: number;
  readonly checkpoint?: TurnSnapshot;
}

export interface ReplayRead {
  /** The frames after the cursor still buffered, oldest first. */
  readonly frames: readonly ReplayFrame[];
  readonly meta: TurnReplayMeta | null;
  /** The state through the newest frame evicted so far; absent while nothing has been evicted. */
  readonly checkpoint: TurnSnapshot | null;
}

export interface TurnReplayStore {
  /** Record that the turn exists, before it has written a frame. */
  begin(turnId: string, meta: TurnReplayMeta): Promise<void>;
  append(turnId: string, append: ReplayAppend): Promise<void>;
  /** The turn is over: its final meta, and a short life for the buffer. */
  end(turnId: string, meta: TurnReplayMeta): Promise<void>;
  /** The frames after `afterSeq`, the meta and the checkpoint, read together. */
  read(turnId: string, afterSeq: number): Promise<ReplayRead>;
  /**
   * Calls `handler` for every frame and the end of the turn from now on, once the returned promise
   * has resolved. A resume subscribes BEFORE it reads, so nothing falls between the two.
   */
  subscribe(turnId: string, handler: (event: LiveEvent) => void): Promise<() => void>;
}

function deliver(handlers: Iterable<(event: LiveEvent) => void>, event: LiveEvent): void {
  for (const handler of [...handlers]) {
    try {
      handler(event);
    } catch (err: unknown) {
      log.general.warn({ err }, 'A turn replay subscriber threw');
    }
  }
}

interface MemoryEntry {
  frames: ReplayFrame[];
  meta: TurnReplayMeta | null;
  checkpoint: TurnSnapshot | null;
  expiry: ReturnType<typeof setTimeout> | undefined;
}

/** Process-local store: the no-Redis fallback, and the one unit tests run on. */
export function createInMemoryTurnReplayStore(): TurnReplayStore {
  const entries = new Map<string, MemoryEntry>();
  const emitter = new EventEmitter();
  emitter.setMaxListeners(0);

  const entryOf = (turnId: string): MemoryEntry => {
    let entry = entries.get(turnId);
    if (!entry) {
      entry = { frames: [], meta: null, checkpoint: null, expiry: undefined };
      entries.set(turnId, entry);
    }
    return entry;
  };
  const expireAfter = (turnId: string, entry: MemoryEntry, seconds: number): void => {
    clearTimeout(entry.expiry);
    entry.expiry = setTimeout(() => entries.delete(turnId), seconds * 1000);
    entry.expiry.unref();
  };

  return {
    async begin(turnId, meta) {
      const entry = entryOf(turnId);
      entry.meta = meta;
      expireAfter(turnId, entry, TURN_REPLAY_ACTIVE_TTL_SECONDS);
    },
    async append(turnId, { frame, meta, evictThrough, checkpoint }) {
      const entry = entryOf(turnId);
      entry.frames.push(frame);
      entry.meta = meta;
      if (evictThrough !== undefined) {
        entry.frames = entry.frames.filter((kept) => kept.seq > evictThrough);
        entry.checkpoint = checkpoint ?? entry.checkpoint;
      }
      expireAfter(turnId, entry, TURN_REPLAY_ACTIVE_TTL_SECONDS);
      emitter.emit(turnId, { kind: 'frame', frame } satisfies LiveEvent);
    },
    async end(turnId, meta) {
      const entry = entryOf(turnId);
      entry.meta = meta;
      expireAfter(turnId, entry, TURN_REPLAY_FINISHED_TTL_SECONDS);
      emitter.emit(turnId, { kind: 'end', status: meta.status } satisfies LiveEvent);
    },
    async read(turnId, afterSeq) {
      const entry = entries.get(turnId);
      if (!entry) return { frames: [], meta: null, checkpoint: null };
      return {
        frames: entry.frames.filter((frame) => frame.seq > afterSeq),
        meta: entry.meta,
        checkpoint: entry.checkpoint,
      };
    },
    async subscribe(turnId, handler) {
      const listener = (event: LiveEvent) => deliver([handler], event);
      emitter.on(turnId, listener);
      return () => {
        emitter.off(turnId, listener);
      };
    },
  };
}

const keyOf = (turnId: string, part: 'frames' | 'meta' | 'checkpoint') =>
  `alia:turn-replay:${turnId}:${part}`;
const channelOf = (turnId: string) => `alia:turn-replay:${turnId}`;

/** A frame is stored as `<seq>\n<frame>`: a sorted-set member must be unique, and two deltas can be equal. */
const memberOf = ({ seq, frame }: ReplayFrame) => `${seq}\n${frame}`;
function frameOf(member: string): ReplayFrame | null {
  const split = member.indexOf('\n');
  const seq = Number(member.slice(0, split));
  return split > 0 && Number.isSafeInteger(seq) ? { seq, frame: member.slice(split + 1) } : null;
}

function readJson<T>(value: unknown): T | null {
  if (typeof value !== 'string') return null;
  try {
    return JSON.parse(value) as T;
  } catch {
    return null;
  }
}

/**
 * Redis store. One subscriber connection serves every turn of the process: a channel is subscribed
 * while it has a handler and released with the last one. A publish that fails still reaches this
 * process's own subscribers.
 */
export function createRedisTurnReplayStore(publisher: Redis, subscriber: Redis): TurnReplayStore {
  /** A channel's handlers, and the Redis subscription they ride on (a later handler waits for it too). */
  const channels = new Map<
    string,
    { handlers: Set<(event: LiveEvent) => void>; ready: Promise<unknown> }
  >();
  subscriber.on('message', (channel: string, payload: string) => {
    const subscribed = channels.get(channel);
    if (!subscribed) return;
    const event = readJson<LiveEvent>(payload);
    if (event) deliver(subscribed.handlers, event);
  });

  const publish = async (turnId: string, event: LiveEvent): Promise<void> => {
    try {
      await publisher.publish(channelOf(turnId), JSON.stringify(event));
    } catch (err: unknown) {
      log.general.warn({ err }, 'Could not publish a turn replay event; delivering locally');
      const subscribed = channels.get(channelOf(turnId));
      if (subscribed) deliver(subscribed.handlers, event);
    }
  };

  const check = (results: Array<[Error | null, unknown]> | null): void => {
    for (const [err] of results ?? []) if (err) throw err;
  };

  return {
    async begin(turnId, meta) {
      await publisher.set(
        keyOf(turnId, 'meta'),
        JSON.stringify(meta),
        'EX',
        TURN_REPLAY_ACTIVE_TTL_SECONDS,
      );
    },
    async append(turnId, { frame, meta, evictThrough, checkpoint }) {
      const frames = keyOf(turnId, 'frames');
      const tx = publisher.multi().zadd(frames, frame.seq, memberOf(frame));
      if (evictThrough !== undefined && checkpoint !== undefined) {
        tx.zremrangebyscore(frames, '-inf', evictThrough);
        tx.set(
          keyOf(turnId, 'checkpoint'),
          JSON.stringify(checkpoint),
          'EX',
          TURN_REPLAY_ACTIVE_TTL_SECONDS,
        );
      }
      tx.set(keyOf(turnId, 'meta'), JSON.stringify(meta), 'EX', TURN_REPLAY_ACTIVE_TTL_SECONDS);
      tx.expire(frames, TURN_REPLAY_ACTIVE_TTL_SECONDS);
      check(await tx.exec());
      await publish(turnId, { kind: 'frame', frame });
    },
    async end(turnId, meta) {
      const tx = publisher.multi();
      tx.set(keyOf(turnId, 'meta'), JSON.stringify(meta), 'EX', TURN_REPLAY_FINISHED_TTL_SECONDS);
      tx.expire(keyOf(turnId, 'frames'), TURN_REPLAY_FINISHED_TTL_SECONDS);
      tx.expire(keyOf(turnId, 'checkpoint'), TURN_REPLAY_FINISHED_TTL_SECONDS);
      check(await tx.exec());
      await publish(turnId, { kind: 'end', status: meta.status });
    },
    async read(turnId, afterSeq) {
      // One transaction: the checkpoint read here covers every frame evicted before the frames read.
      const results = await publisher
        .multi()
        .zrangebyscore(keyOf(turnId, 'frames'), `(${afterSeq}`, '+inf')
        .get(keyOf(turnId, 'meta'))
        .get(keyOf(turnId, 'checkpoint'))
        .exec();
      check(results);
      const [members, meta, checkpoint] = (results ?? []).map(([, value]) => value);
      return {
        frames: ((members as string[] | null) ?? []).flatMap((member) => frameOf(member) ?? []),
        meta: readJson<TurnReplayMeta>(meta),
        checkpoint: readJson<TurnSnapshot>(checkpoint),
      };
    },
    async subscribe(turnId, handler) {
      const channel = channelOf(turnId);
      let subscribed = channels.get(channel);
      if (!subscribed) {
        subscribed = { handlers: new Set(), ready: subscriber.subscribe(channel) };
        channels.set(channel, subscribed);
      }
      subscribed.handlers.add(handler);
      try {
        await subscribed.ready;
      } catch (err: unknown) {
        subscribed.handlers.delete(handler);
        if (subscribed.handlers.size === 0) channels.delete(channel);
        throw err;
      }
      return () => {
        const current = channels.get(channel);
        if (!current) return;
        current.handlers.delete(handler);
        if (current.handlers.size === 0) {
          channels.delete(channel);
          subscriber.unsubscribe(channel).catch((err: unknown) => {
            log.general.warn({ err, channel }, 'Could not unsubscribe from a turn replay channel');
          });
        }
      };
    },
  };
}

let shared: TurnReplayStore | null = null;

/** The process's store: Redis when `REDIS_URL` is set, else in-process. */
export function getTurnReplayStore(): TurnReplayStore {
  if (shared) return shared;
  const publisher = getRedisClient();
  const subscriber = getRedisSubClient();
  shared =
    publisher && subscriber
      ? createRedisTurnReplayStore(publisher, subscriber)
      : createInMemoryTurnReplayStore();
  return shared;
}
