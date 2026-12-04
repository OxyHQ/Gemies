/**
 * What this computer will carry for a routed browser at most (Gemies ADR 0053). Constants, enforced
 * here whatever the server does: connections at once, new connections a minute, bytes a connection
 * and bytes a day (UTC, both directions, kept across restarts).
 */
export const MAX_STREAMS = 64;
export const MAX_OPENS_PER_MINUTE = 600;
export const MAX_STREAM_BYTES = 256 * 1024 * 1024;
export const MAX_BYTES_PER_DAY = 2 * 1024 * 1024 * 1024;
/** Unsaved bytes before the day's count is written again. */
const SAVE_EVERY_BYTES = 4 * 1024 * 1024;

export interface EgressUsage {
  /** `YYYY-MM-DD`, UTC. */
  readonly day: string;
  readonly bytes: number;
}

export interface UsageStore {
  load(): EgressUsage | undefined;
  save(usage: EgressUsage): void;
}

export interface LimitOptions {
  readonly store?: UsageStore;
  readonly now?: () => number;
  readonly maxStreams?: number;
  readonly maxOpensPerMinute?: number;
  readonly maxStreamBytes?: number;
  readonly maxBytesPerDay?: number;
}

/** One computer's allowance, shared by every connection this daemon serves. */
export interface EgressLimits {
  /** Takes a connection slot, or says there is none. */
  open(): boolean;
  /** Returns a slot. */
  closed(): void;
  /** Counts bytes; false once the day's allowance is spent. */
  spend(bytes: number): boolean;
  readonly maxStreamBytes: number;
  usedToday(): number;
  /** Writes the count now. */
  flush(): void;
}

export function createEgressLimits(options: LimitOptions = {}): EgressLimits {
  const now = options.now ?? Date.now;
  const maxStreams = options.maxStreams ?? MAX_STREAMS;
  const maxOpens = options.maxOpensPerMinute ?? MAX_OPENS_PER_MINUTE;
  const maxDaily = options.maxBytesPerDay ?? MAX_BYTES_PER_DAY;
  const today = () => new Date(now()).toISOString().slice(0, 10);

  let streams = 0;
  let opens: number[] = [];
  const saved = options.store?.load();
  let day = saved?.day ?? today();
  let bytes = saved?.bytes ?? 0;
  let unsaved = 0;

  const roll = () => {
    if (day === today()) return;
    day = today();
    bytes = 0;
  };
  const flush = () => {
    unsaved = 0;
    options.store?.save({ day, bytes });
  };

  return {
    maxStreamBytes: options.maxStreamBytes ?? MAX_STREAM_BYTES,
    open() {
      roll();
      const at = now();
      opens = opens.filter((time) => at - time < 60_000);
      if (streams >= maxStreams || opens.length >= maxOpens || bytes >= maxDaily) return false;
      streams += 1;
      opens.push(at);
      return true;
    },
    closed() {
      streams = Math.max(0, streams - 1);
      if (streams === 0 && unsaved > 0) flush();
    },
    spend(count) {
      roll();
      bytes += count;
      unsaved += count;
      if (unsaved >= SAVE_EVERY_BYTES) flush();
      return bytes <= maxDaily;
    },
    usedToday() {
      roll();
      return bytes;
    },
    flush,
  };
}
