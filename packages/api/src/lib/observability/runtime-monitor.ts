/**
 * How the process itself is doing: event-loop lag and memory as CloudWatch gauges, a log line when
 * the loop stalled, and one naming what was running when the heap jumped.
 *
 * Every task publishes its own readings (they are facts about the task, not about the system), so
 * the `Maximum` statistic in CloudWatch is the worst task.
 */

import { monitorEventLoopDelay } from 'node:perf_hooks';
import type { EmfPublisher, MetricDefinition } from '@oxy.so/telemetry/metrics';
import { createLogger } from '../logger.js';
import { type HeapAttribution, heapAttribution } from './heap-attribution.js';

const runtimeLog = createLogger('runtime');

/** The event-loop delay histogram `monitorEventLoopDelay` returns (`ELDHistogram` in `@types/node` 26). */
type EventLoopHistogram = ReturnType<typeof monitorEventLoopDelay>;

export const EVENT_LOOP_LAG_P99: MetricDefinition = {
  name: 'EventLoopLagP99',
  unit: 'Milliseconds',
  kind: 'gauge',
};
export const EVENT_LOOP_LAG_MAX: MetricDefinition = {
  name: 'EventLoopLagMax',
  unit: 'Milliseconds',
  kind: 'gauge',
};
export const HEAP_USED: MetricDefinition = { name: 'HeapUsed', unit: 'Bytes', kind: 'gauge' };
export const RESIDENT_MEMORY: MetricDefinition = {
  name: 'ResidentMemory',
  unit: 'Bytes',
  kind: 'gauge',
};
export const HEAP_SPIKES: MetricDefinition = { name: 'HeapSpikes', unit: 'Count', kind: 'sum' };

const LAG_RESOLUTION_MS = 20;
const SAMPLE_INTERVAL_MS = 1_000;
const SAMPLES_PER_READING = 60;
/** A pause a person notices; shorter ones are in the gauges only. */
export const STALL_LOG_THRESHOLD_MS = 1_000;

export interface RuntimeSources {
  /** The largest and the 99th-percentile delay since the last call, in milliseconds. */
  eventLoopLag(): { maxMs: number; p99Ms: number };
  memory(): { heapUsedBytes: number; rssBytes: number };
  heap: Pick<HeapAttribution, 'sample'>;
}

const milliseconds = (nanoseconds: number): number =>
  Number.isFinite(nanoseconds) ? Math.round(nanoseconds / 1e6) : 0;

function processSources(histogram: EventLoopHistogram): RuntimeSources {
  return {
    eventLoopLag() {
      const lag = {
        maxMs: milliseconds(histogram.max),
        p99Ms: milliseconds(histogram.percentile(99)),
      };
      histogram.reset();
      return lag;
    },
    memory() {
      const { heapUsed, rss } = process.memoryUsage();
      return { heapUsedBytes: heapUsed, rssBytes: rss };
    },
    heap: heapAttribution,
  };
}

/** One tick per second: a heap sample every time, the gauges every minute. */
export function runtimeTick(publisher: EmfPublisher | null, sources: RuntimeSources): () => void {
  let ticks = 0;
  return () => {
    const spike = sources.heap.sample();
    if (spike) {
      publisher?.record(HEAP_SPIKES, 1);
      const { heapUsedBytes, growthBytes, suspects } = spike;
      runtimeLog.warn({ heapUsedBytes, growthBytes, suspects }, 'heap.spike');
    }
    if (++ticks < SAMPLES_PER_READING) return;
    ticks = 0;
    const lag = sources.eventLoopLag();
    const memory = sources.memory();
    publisher?.record(EVENT_LOOP_LAG_P99, lag.p99Ms);
    publisher?.record(EVENT_LOOP_LAG_MAX, lag.maxMs);
    publisher?.record(HEAP_USED, memory.heapUsedBytes);
    publisher?.record(RESIDENT_MEMORY, memory.rssBytes);
    if (lag.maxMs >= STALL_LOG_THRESHOLD_MS) {
      const { maxMs, p99Ms } = lag;
      const { heapUsedBytes, rssBytes } = memory;
      runtimeLog.warn({ maxMs, p99Ms, heapUsedBytes, rssBytes }, 'event_loop.stall');
    }
  };
}

let monitor: { timer: ReturnType<typeof setInterval>; histogram: EventLoopHistogram } | null = null;

export function startRuntimeMonitor(publisher: EmfPublisher | null): void {
  if (monitor) return;
  const histogram = monitorEventLoopDelay({ resolution: LAG_RESOLUTION_MS });
  histogram.enable();
  const timer = setInterval(runtimeTick(publisher, processSources(histogram)), SAMPLE_INTERVAL_MS);
  timer.unref();
  monitor = { timer, histogram };
}

export function stopRuntimeMonitor(): void {
  if (!monitor) return;
  clearInterval(monitor.timer);
  monitor.histogram.disable();
  monitor = null;
}
