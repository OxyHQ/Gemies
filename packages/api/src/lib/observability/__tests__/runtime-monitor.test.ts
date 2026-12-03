import type { EmfPublisher, MetricDefinition } from '@oxy.so/telemetry/metrics';
import { describe, expect, it, vi } from 'vitest';
import { log } from '../../logger.js';
import {
  createHeapAttribution,
  SPAN_GROWTH_BYTES,
  SPIKE_GROWTH_BYTES,
} from '../heap-attribution.js';
import { type RuntimeSources, runtimeTick } from '../runtime-monitor.js';

function recorder() {
  const recorded: Array<[string, number]> = [];
  const publisher: EmfPublisher = {
    record: (metric: MetricDefinition, value: number) => {
      recorded.push([metric.name, value]);
    },
    flush: () => undefined,
    stop: () => undefined,
  };
  return { recorded, publisher };
}

const sources = (over: Partial<RuntimeSources> = {}): RuntimeSources => ({
  eventLoopLag: () => ({ maxMs: 12, p99Ms: 4 }),
  memory: () => ({ heapUsedBytes: 1000, rssBytes: 2000 }),
  heap: { sample: () => undefined },
  ...over,
});

describe('runtime monitor', () => {
  it('records lag and memory once a minute', () => {
    const { recorded, publisher } = recorder();
    const tick = runtimeTick(publisher, sources());
    for (let second = 0; second < 59; second++) tick();
    expect(recorded).toEqual([]);
    tick();
    expect(recorded).toEqual([
      ['EventLoopLagP99', 4],
      ['EventLoopLagMax', 12],
      ['HeapUsed', 1000],
      ['ResidentMemory', 2000],
    ]);
  });

  it('counts a heap spike and logs a stalled loop', () => {
    const warn = vi.spyOn(log.general, 'warn');
    const { recorded, publisher } = recorder();
    const spike = { heapUsedBytes: 5, growthBytes: 4, suspects: [] };
    const tick = runtimeTick(
      publisher,
      sources({
        eventLoopLag: () => ({ maxMs: 2500, p99Ms: 900 }),
        heap: { sample: () => spike },
      }),
    );
    tick();
    expect(recorded).toEqual([['HeapSpikes', 1]]);
    for (let second = 1; second < 60; second++) tick();
    expect(recorded).toContainEqual(['EventLoopLagMax', 2500]);
    warn.mockRestore();
  });
});

describe('heap attribution', () => {
  it('names the open and just-ended work that grew when the heap spikes', () => {
    let heap = 0;
    const attribution = createHeapAttribution(() => heap);
    expect(attribution.sample()).toBeUndefined();
    const endSmall = attribution.track(
      () => 'small',
      () => 'req_small',
    );
    attribution.track(
      () => 'chat.turn',
      () => 'chatcmpl-big',
    );
    const endDone = attribution.track(
      () => 'http.request /library',
      () => 'req_done',
    );
    heap = SPAN_GROWTH_BYTES - 1;
    expect(endSmall()).toBe(SPAN_GROWTH_BYTES - 1);
    heap = SPIKE_GROWTH_BYTES;
    expect(endDone()).toBe(SPIKE_GROWTH_BYTES);

    expect(attribution.sample()).toEqual({
      heapUsedBytes: SPIKE_GROWTH_BYTES,
      growthBytes: SPIKE_GROWTH_BYTES,
      suspects: [
        { name: 'chat.turn', traceId: 'chatcmpl-big', growthBytes: SPIKE_GROWTH_BYTES },
        { name: 'http.request /library', traceId: 'req_done', growthBytes: SPIKE_GROWTH_BYTES },
      ],
    });
    // One report per spike, then quiet.
    heap = SPIKE_GROWTH_BYTES * 3;
    expect(attribution.sample()).toBeUndefined();
  });
});
