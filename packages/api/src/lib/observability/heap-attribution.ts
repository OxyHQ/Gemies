/**
 * Which work was running when the heap jumped.
 *
 * Adapted from T3 Code's `apps/server/src/observability/HeapAttribution.ts` (MIT, see
 * THIRD_PARTY_NOTICES.md), without Effect. Heap growth is approximate: it includes other requests'
 * allocations and garbage collection, so a spike names suspects, not culprits.
 */

const MB = 1024 * 1024;
/** Smaller growth is noise from concurrent work. */
export const SPAN_GROWTH_BYTES = 8 * MB;
export const SPIKE_GROWTH_BYTES = 128 * MB;
const SPIKE_WINDOW_SAMPLES = 10;
const SPIKE_COOLDOWN_SAMPLES = 60;
const RECENT_SPANS = 32;
const REPORTED_SPANS = 8;

export interface HeapSuspect {
  readonly name: string;
  readonly traceId: string;
  readonly growthBytes: number;
}

export interface HeapSpike {
  readonly heapUsedBytes: number;
  readonly growthBytes: number;
  /** What was open, or had just ended, and grew the most. */
  readonly suspects: readonly HeapSuspect[];
}

export interface HeapAttribution {
  /** Follow one span; the returned function ends it and says how much the heap grew meanwhile. */
  track(name: () => string, traceId: () => string): () => number;
  /** Take one sample (once a second). Returns the spike it saw, if any. */
  sample(): HeapSpike | undefined;
}

export function createHeapAttribution(
  heapUsed: () => number = () => process.memoryUsage().heapUsed,
): HeapAttribution {
  interface Open {
    readonly name: () => string;
    readonly traceId: () => string;
    readonly startHeap: number;
    readonly startTick: number;
  }
  const open = new Set<Open>();
  const recent: Array<HeapSuspect & { readonly endTick: number }> = [];
  const samples: number[] = [];
  let cooldown = 0;
  let tick = 0;

  return {
    track(name, traceId) {
      const span: Open = { name, traceId, startHeap: heapUsed(), startTick: tick };
      open.add(span);
      return () => {
        open.delete(span);
        const growthBytes = heapUsed() - span.startHeap;
        if (growthBytes >= SPAN_GROWTH_BYTES) {
          recent.push({ name: name(), traceId: traceId(), growthBytes, endTick: tick });
          if (recent.length > RECENT_SPANS) recent.shift();
        }
        return growthBytes;
      };
    },
    sample() {
      const heap = heapUsed();
      tick++;
      samples.push(heap);
      if (samples.length > SPIKE_WINDOW_SAMPLES) samples.shift();
      if (cooldown > 0) {
        cooldown--;
        return undefined;
      }
      const growthBytes = heap - Math.min(...samples);
      if (growthBytes < SPIKE_GROWTH_BYTES) return undefined;
      cooldown = SPIKE_COOLDOWN_SAMPLES;
      const suspects = [
        // Spans open since before the window, such as long streams, would claim all of its growth.
        ...[...open]
          .filter((span) => tick - span.startTick <= samples.length)
          .map((span) => ({
            name: span.name(),
            traceId: span.traceId(),
            growthBytes: heap - span.startHeap,
          })),
        ...recent.filter((span) => tick - span.endTick <= samples.length),
      ]
        .filter((suspect) => suspect.growthBytes >= SPAN_GROWTH_BYTES)
        .sort((left, right) => right.growthBytes - left.growthBytes)
        .slice(0, REPORTED_SPANS)
        .map(({ name, traceId, growthBytes: grown }) => ({ name, traceId, growthBytes: grown }));
      recent.length = 0;
      return { heapUsedBytes: heap, growthBytes, suspects };
    },
  };
}

/** The process's own, shared by the spans that feed it and the monitor that samples it. */
export const heapAttribution = createHeapAttribution();
