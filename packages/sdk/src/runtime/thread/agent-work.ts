import { toolCallStatus } from '../../lib/tool-call-status';
import type { ToolInvocation } from '../types';
import { type CallFileChange, fileChangesOf, isCheckpointCall } from './file-changes';

/**
 * What a coding agent did in a turn, as one work log: the tool calls of an external agent
 * (Codex, Claude Code, OpenCode on the person's computer, ADR 0043 §5) in the order they started,
 * each a step with what it is, where it stands and how long it took.
 *
 * Pure: the stored invocations go in, the log the thread draws comes out. A turn has ONE log, not
 * one per run of consecutive calls: the turn stores its calls beside its text, not between, so the
 * text cannot split a run. Calls that draw their own card (weather, a chart, a question) are not
 * steps; they never are an external agent's.
 */

/**
 * An external agent's step is stored under its CLI's own id with this prefix (the API's
 * `EXTERNAL_STEP_PREFIX`), which is how a step of one is told from a tool of the turn's own model.
 */
export const EXTERNAL_STEP_PREFIX = 'ext_';

export function isExternalStep(call: Pick<ToolInvocation, 'toolCallId'>): boolean {
  return call.toolCallId.startsWith(EXTERNAL_STEP_PREFIX);
}

/** What kind of work a step is: it picks the glyph, and whether the step has output to show. */
export type AgentStepKind = 'command' | 'read' | 'edit' | 'search' | 'web' | 'tool';

/**
 *  - `running`: still going in a live turn.
 *  - `ok`: it finished.
 *  - `failed`: it finished with an error (a CLI error, a non-zero exit).
 *  - `declined`: the person said no to it.
 *  - `interrupted`: it never finished and its turn is over.
 */
export type AgentStepStatus = 'running' | 'ok' | 'failed' | 'declined' | 'interrupted';

export interface StepOutput {
  readonly text: string;
  /** What came before `text` was dropped to keep it a bounded size. */
  readonly truncated: boolean;
}

export interface AgentStep {
  /** The stored call's id: what a step is addressed by (its realtime topic, its row key). */
  readonly id: string;
  readonly kind: AgentStepKind;
  /** The tool the CLI named (`Bash`, `Read`, `Edit`…). */
  readonly tool: string;
  /** What it acts on: the command, the path, the pattern. */
  readonly target: string | undefined;
  readonly status: AgentStepStatus;
  /** Epoch ms the step began, when the server said. */
  readonly startedAt: number | undefined;
  /** How long it ran, once it finished. */
  readonly durationMs: number | undefined;
  readonly exitCode: number | undefined;
  /** What a command printed, as stored (bounded). Absent for a step with none. */
  readonly output: StepOutput | undefined;
  /** Whether the step's output is something to show: a command's, running or finished. */
  readonly hasOutput: boolean;
  /** The files an edit changed, as the diff viewer draws them; none for any other step. */
  readonly changes: readonly CallFileChange[];
}

export interface AgentWork {
  readonly steps: readonly AgentStep[];
  readonly running: number;
  readonly failed: number;
  /** First step's start to the last step's end, when the server stamped them. */
  readonly startedAt: number | undefined;
  readonly endedAt: number | undefined;
}

const KINDS: ReadonlyArray<readonly [AgentStepKind, readonly string[]]> = [
  ['command', ['bash', 'shell', 'exec', 'execcommand', 'command', 'terminal', 'run', 'powershell']],
  ['read', ['read', 'view', 'cat', 'open']],
  ['edit', ['edit', 'write', 'multiedit', 'notebookedit', 'patch', 'applypatch', 'filechange']],
  ['search', ['grep', 'glob', 'ls', 'find', 'list', 'search', 'codesearch']],
  ['web', ['websearch', 'webfetch', 'fetch', 'browse', 'browser']],
];

/** The kind of work a CLI's tool name is. Names differ by CLI (`Bash`, `Shell`, `exec_command`). */
export function stepKind(tool: string): AgentStepKind {
  const name = tool.toLowerCase().replace(/[^a-z]/g, '');
  for (const [kind, names] of KINDS) if (names.includes(name)) return kind;
  return 'tool';
}

function record(value: unknown): Record<string, unknown> | undefined {
  return value !== null && typeof value === 'object' && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : undefined;
}

const text = (value: unknown): string | undefined =>
  typeof value === 'string' && value !== '' ? value : undefined;
const count = (value: unknown): number | undefined =>
  typeof value === 'number' && Number.isFinite(value) ? value : undefined;

function stampOf(value: unknown): number | undefined {
  const at = typeof value === 'string' ? Date.parse(value) : Number.NaN;
  return Number.isNaN(at) ? undefined : at;
}

function statusOf(call: ToolInvocation, live: boolean, exitCode: number | undefined) {
  const result = record(call.result);
  const reported = result?.status;
  if (reported === 'declined' || reported === 'denied') return 'declined';
  const base = toolCallStatus(call, live);
  if (base === 'running') return 'running';
  if (base === 'interrupted') return 'interrupted';
  if (base === 'error' || reported === 'error' || (exitCode !== undefined && exitCode !== 0)) {
    return 'failed';
  }
  return 'ok';
}

/** One stored call as a step. */
export function agentStepOf(call: ToolInvocation, live: boolean): AgentStep {
  const args = record(call.args);
  const result = call.state === 'result' ? record(call.result) : undefined;
  const kind = stepKind(call.toolName);
  const exitCode = count(result?.exitCode);
  const stored = text(result?.output);
  return {
    id: call.toolCallId,
    kind,
    tool: call.toolName,
    target: text(args?.summary) ?? text(result?.summary),
    status: statusOf(call, live, exitCode),
    startedAt: stampOf(args?.startedAt),
    durationMs: count(result?.durationMs),
    exitCode,
    output:
      stored === undefined
        ? undefined
        : { text: stored, truncated: result?.outputTruncated === true },
    hasOutput: kind === 'command' || stored !== undefined,
    changes: fileChangesOf(call),
  };
}

/**
 * The turn's work log, or `null` when an external agent did nothing in it.
 *
 * `live` is whether the turn is still running: a call with no result is `running` then and
 * `interrupted` after, so a log never says "done" about work that did not finish.
 */
export function buildAgentWork(
  calls: readonly ToolInvocation[] | undefined,
  live: boolean,
): AgentWork | null {
  // A turn's checkpoint is not something the agent did: the thread draws it as the turn's changes.
  const steps = (calls ?? [])
    .filter((call) => isExternalStep(call) && !isCheckpointCall(call))
    .map((call) => agentStepOf(call, live));
  if (steps.length === 0) return null;
  const first = steps.find((step) => step.startedAt !== undefined);
  const ends = steps.flatMap((step) =>
    step.startedAt !== undefined && step.durationMs !== undefined
      ? [step.startedAt + step.durationMs]
      : [],
  );
  return {
    steps,
    running: steps.filter((step) => step.status === 'running').length,
    failed: steps.filter((step) => step.status === 'failed').length,
    startedAt: first?.startedAt,
    endedAt: ends.length > 0 ? Math.max(...ends) : undefined,
  };
}

/**
 * How long the work took: to its last finished step, or — while a step is still running — to
 * `now`. `undefined` when the server stamped nothing (a turn stored before steps carried times).
 */
export function workElapsedMs(work: AgentWork, now: number): number | undefined {
  if (work.startedAt === undefined) return undefined;
  const end = work.running > 0 ? now : work.endedAt;
  return end === undefined ? undefined : Math.max(0, end - work.startedAt);
}

/** A step's duration as a row prints it: `340ms`, `2.4s`, `1m 5s`. */
export function formatStepDuration(ms: number): string {
  if (ms < 1000) return `${Math.max(0, Math.round(ms))}ms`;
  if (ms < 10_000) return `${(ms / 1000).toFixed(1)}s`;
  const total = Math.round(ms / 1000);
  const hours = Math.floor(total / 3600);
  const minutes = Math.floor((total % 3600) / 60);
  const seconds = total % 60;
  if (hours > 0) return `${hours}h ${minutes}m`;
  if (minutes > 0) return `${minutes}m ${seconds}s`;
  return `${seconds}s`;
}
