/**
 * Spans: one structured `trace.span` log line per piece of traced work, written when it ends. The
 * log is the trace store; an operator holding a trace id reads its spans and every other line
 * written under it.
 */

import { log } from '../logger.js';
import { heapAttribution, SPAN_GROWTH_BYTES } from './heap-attribution.js';

export type SpanName = 'http.request' | 'chat.turn';

/** Identifiers, codes and measurements only: never a prompt, an argument or an answer. */
export type SpanAttributes = Record<string, string | number | boolean | undefined>;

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
      if (typeof attributes.route === 'string') label = `${name} ${attributes.route}`;
      const heapGrowthBytes = stopTracking();
      log.general.info(
        {
          traceId: traceId(),
          span: name,
          durationMs: Math.round(performance.now() - startedAt),
          ...(heapGrowthBytes >= SPAN_GROWTH_BYTES ? { heapGrowthBytes } : {}),
          ...attributes,
        },
        'trace.span',
      );
    },
  };
}
