/**
 * Spans: one structured `trace.span` log line per piece of traced work, written when it ends. The
 * log is the trace store; an operator holding a trace id reads its spans and every other line
 * written under it.
 */

import { log } from '../logger.js';
import { heapAttribution, SPAN_GROWTH_BYTES } from './heap-attribution.js';

export type SpanName = 'http.request' | 'chat.turn';

/**
 * Everything a span can say: identifiers, codes and measurements, never a prompt, an argument or
 * an answer. A closed list, named one by one where it is logged (`lib/__tests__/log-content.test.ts`).
 */
export interface SpanAttributes {
  readonly method?: string;
  /** The route's pattern, never the requested path. */
  readonly route?: string;
  readonly status?: number;
  readonly aborted?: boolean;
  readonly outcome?: 'completed' | 'failed' | 'incomplete';
  readonly errorCode?: string;
}

export interface Span {
  /** Ends the span once and logs it; later calls do nothing. */
  end(attributes?: SpanAttributes): void;
  /** Ends the span without logging it. */
  discard(): void;
}

export function startSpan(
  name: SpanName,
  /** Read when needed: a request's id is settled while it is being served. */
  traceId: () => string,
): Span {
  const startedAt = performance.now();
  let label: string = name;
  const stopTracking = heapAttribution.track(() => label, traceId);
  let ended = false;
  return {
    discard() {
      if (ended) return;
      ended = true;
      stopTracking();
    },
    end(attributes = {}) {
      if (ended) return;
      ended = true;
      const { method, route, status, aborted, outcome, errorCode } = attributes;
      if (route !== undefined) label = `${name} ${route}`;
      const heapGrowthBytes = stopTracking();
      // An undefined field is left out of the line.
      log.general.info(
        {
          traceId: traceId(),
          span: name,
          durationMs: Math.round(performance.now() - startedAt),
          heapGrowthBytes: heapGrowthBytes >= SPAN_GROWTH_BYTES ? heapGrowthBytes : undefined,
          method,
          route,
          status,
          aborted,
          outcome,
          errorCode,
        },
        'trace.span',
      );
    },
  };
}
