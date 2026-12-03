import {
  createEmfPublisherIfDeployed,
  type EmfPublisher,
  type MetricDefinition,
} from '@oxy.so/telemetry/metrics';
import { log } from '../logger.js';

/** What did not get out: a closed set, so it is a dimension. */
export type ExportSource = 'emf' | 'gauge' | 'activity' | 'alert_handler';

export const OBSERVABILITY_EXPORT_FAILURES: MetricDefinition = {
  name: 'ObservabilityExportFailures',
  unit: 'Count',
  kind: 'sum',
  dimensionSets: [['Source']],
};

/**
 * A metric line, gauge, activity report or alert that was lost. Logged as well as counted: when
 * the metric channel itself is what failed, the log line is the record.
 */
export function observabilityExportFailed(source: ExportSource, error: unknown): void {
  log.general.warn({ err: error, source }, 'observability.export_failed');
  operationalMetrics?.record(OBSERVABILITY_EXPORT_FAILURES, 1, { Source: source });
}

/**
 * One EMF line to stdout, as the publisher's default writes it, except that a failed write is
 * counted: the publisher swallows a throw, and a stream reports most failures only to a callback.
 */
export function writeMetricLine(
  line: string,
  stream: Pick<NodeJS.WriteStream, 'write'> = process.stdout,
): void {
  try {
    stream.write(`${line}\n`, (error) => {
      if (error) observabilityExportFailed('emf', error);
    });
  } catch (error) {
    observabilityExportFailed('emf', error);
  }
}

/**
 * Gemies' operational metrics, published to CloudWatch (`Gemies/Api`) through the shared Oxy EMF
 * publisher (`@oxy.so/telemetry/metrics`), like oxy-api and Mention.
 *
 * This was a hand-rolled Prometheus registry behind `GET /internal/metrics` that nothing scraped, so
 * every counter reset on each deploy and no history existed. EMF is aggregated in memory and written
 * once a minute to stdout, which the task's `awslogs` driver already ships: history with no agent,
 * sidecar or scraper. It is `null` off ECS (a laptop, CI, a test), where nothing is recorded.
 *
 * Every metric is ONE billed CloudWatch metric (dimension `Service` only) unless its definition names
 * a closed label set in `dimensionSets`; every other label is a free property of the log line, grouped
 * in Logs Insights.
 */
export const operationalMetrics: EmfPublisher | null = createEmfPublisherIfDeployed({
  namespace: 'Gemies/Api',
  service: 'alia',
  write: (line) => writeMetricLine(line),
});

export const LEGACY_STORAGE_READS: MetricDefinition = {
  name: 'LegacyStorageReads',
  unit: 'Count',
  kind: 'sum',
};

export const OXY_FILES_FALLBACK_WRITES: MetricDefinition = {
  name: 'OxyFilesFallbackWrites',
  unit: 'Count',
  kind: 'sum',
};

/** One read served from Alia's own bucket instead of Oxy Files. The durable count is `legacy_storage_reads`. */
export function legacyStorageReadRecorded(kind: string): void {
  operationalMetrics?.record(LEGACY_STORAGE_READS, 1, { Kind: kind });
}

/** A private-content write Oxy did not take, stored in the legacy bucket instead. */
export function privateContentFallbackRecorded(kind: string, reason: string): void {
  operationalMetrics?.record(OXY_FILES_FALLBACK_WRITES, 1, { Kind: kind, Reason: reason });
}

const channelAdmissionMetric: MetricDefinition = {
  name: 'ChannelInboundRateLimited',
  unit: 'Count',
  kind: 'sum',
};

export function channelAdmissionLimited(outcome: 'deferred' | 'rejected', platform: string): void {
  operationalMetrics?.record(channelAdmissionMetric, 1, { Outcome: outcome, Platform: platform });
}

/** Flush the last interval and stop the timer, for graceful shutdown. */
export function stopOperationalMetrics(): void {
  operationalMetrics?.stop();
}
