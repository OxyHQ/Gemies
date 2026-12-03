# Observability

What the API records, and how to follow one failure from a person's screen to the logs.

## Trace id

Every request has one id. A chat turn's is its run id (`chatcmpl-<uuid>`), the same one it answers
and charges under; every other request gets `req_<uuid>`.

- Every response carries it in `X-Request-Id`.
- Every error body (status 400 and up) and every error frame of a stream carries it as `traceId`:
  inside `error` when that is an object, beside it when it is a string. A JSON-RPC answer is left
  alone. `reference` is unchanged: it marks a turn that failed (clients show its code, not its
  message), and holds the same run id.
- Every log line written while serving the request has `traceId` (`lib/logger.ts`).
- In the SDK, the line under a failed turn ends in `Ref <id>`.

**To triage a report:** take the `Ref` and search the API's log group for `traceId = "<id>"` (a
chat turn's Kaana ids are on its `inference.correlation` line).

Work a request leaves behind in other processes (queue jobs, the effect worker) does not carry it.

## Spans

One `trace.span` log line when a piece of work ends (`lib/observability/spans.ts`):

| `span` | Covers | Notable fields |
| --- | --- | --- |
| `http.request` | One request, until its response closed | `method`, `route` (the pattern), `status`, `errorCode`, `aborted` |
| `chat.turn` | One run of the chat handler, settlement included | `outcome` (`completed`, `failed`, `incomplete`), `errorCode` |

A stream answers 200 whether or not its turn failed: filter on `errorCode`, not `status`. Healthy
`/health` probes write no span. Spans are log lines only; there is no trace exporter.

## Metrics

CloudWatch namespace `Gemies/Api`, as EMF on stdout (`lib/observability/metrics.ts`). In addition
to the operational counters and gauges:

| Metric | Meaning |
| --- | --- |
| `EventLoopLagP99`, `EventLoopLagMax` | Event-loop delay over the last minute, per task |
| `HeapUsed`, `ResidentMemory` | Memory at the reading, per task |
| `HeapSpikes` | The heap grew 128 MB within ten seconds |
| `ObservabilityExportFailures` | Something observability should have delivered was lost. `Source`: `emf` (a metric line), `gauge` (a database or queue read), `activity` (platform activity), `alert_handler` |

Two log lines go with them: `event_loop.stall` (a pause of a second or more) and `heap.spike`, whose
`suspects` are the spans that were open or had just ended and grew the heap most, each with its trace
id. Growth includes other requests' allocations: suspects, not culprits. A span that grew the heap
by 8 MB or more also reports `heapGrowthBytes`.
