import { beforeEach, describe, expect, it, vi } from 'vitest';

const recorded = vi.hoisted(() => [] as Array<[string, number, Record<string, string>?]>);
vi.mock('@oxy.so/telemetry/metrics', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@oxy.so/telemetry/metrics')>()),
  createEmfPublisherIfDeployed: () => ({
    record: (metric: { name: string }, value: number, labels?: Record<string, string>) => {
      recorded.push([metric.name, value, labels]);
    },
    flush: () => undefined,
    stop: () => undefined,
  }),
}));

import { onAlert, checkSessionRunaway } from '../alerts.js';
import { writeMetricLine } from '../metrics.js';
import { publishOperationalGauges } from '../operational-metrics.js';

const failure = (source: string) => ['ObservabilityExportFailures', 1, { Source: source }];

beforeEach(() => {
  recorded.length = 0;
});

describe('observability export failures', () => {
  it('counts a metric line the stream refused, thrown or reported later', () => {
    writeMetricLine('{}', {
      write: () => {
        throw new Error('closed');
      },
    });
    writeMetricLine('{}', {
      write: ((_line: string, done: (error?: Error) => void) => {
        done(new Error('EPIPE'));
        return false;
      }) as NodeJS.WriteStream['write'],
    });
    expect(recorded).toEqual([failure('emf'), failure('emf')]);
  });

  it('writes the line, newline-terminated, and counts nothing', () => {
    const write = vi.fn(() => true);
    writeMetricLine('{"a":1}', { write });
    expect(write).toHaveBeenCalledWith('{"a":1}\n', expect.any(Function));
    expect(recorded).toEqual([]);
  });

  it('counts each gauge read that failed, and still publishes the rest', async () => {
    const db = {
      select: () => ({ from: () => ({ where: () => Promise.reject(new Error('down')) }) }),
    };
    await publishOperationalGauges(
      {
        record: () => undefined,
        flush: () => undefined,
        stop: () => undefined,
      },
      {
        db: db as never,
        queues: [{ queue: 'q', counts: () => Promise.reject(new Error('no redis')) }],
      },
    );
    // Four database gauges and one queue.
    expect(recorded).toEqual(Array.from({ length: 5 }, () => failure('gauge')));
  });

  it('counts an alert handler that threw', () => {
    onAlert(() => {
      throw new Error('webhook down');
    });
    checkSessionRunaway('s1', 700_000);
    expect(recorded).toEqual([failure('alert_handler')]);
  });
});
