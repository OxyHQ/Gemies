import {
  EXTERNAL_STEP_OUTPUT_CHARS,
  EXTERNAL_TURN_OUTPUT_CHARS,
} from '../../domain/external-agent.js';

/**
 * What a command step of an external agent printed, as the server keeps and forwards it (ADR 0043
 * §5). The daemon reports output as it appears; this holds the TAIL of it (what a person reads is
 * the end, where the error is), bounds it per step and per turn, and coalesces what it forwards so
 * a command that prints a line per millisecond is a few frames a second, not thousands.
 *
 * The buffer is in memory for the length of one turn and holds nothing after it: the stored
 * conversation keeps the settled, capped output (`settle`), and a person watching live follows the
 * frames this publishes on the step's realtime topic only while they have the step open.
 */

/** What of a step's output is kept, and whether anything before it was dropped. */
export interface StepOutputSnapshot {
  readonly text: string;
  readonly truncated: boolean;
}

/** The most a live frame carries: the tail of the step's output. Whole-tail frames, never diffs. */
export const STEP_OUTPUT_LIVE_CHARS = 16 * 1024;
/** The fastest a step's frames go out while output flows. */
export const STEP_OUTPUT_FLUSH_MS = 250;
/**
 * How often an unchanged running step repeats its tail, so someone who opens the step while the
 * command is quiet is not left looking at nothing until its next line.
 */
export const STEP_OUTPUT_KEYFRAME_MS = 2_000;

/** The last `max` characters of `text`, never starting inside a surrogate pair. */
export function outputTail(text: string, max: number): { text: string; cut: boolean } {
  if (max <= 0) return { text: '', cut: text.length > 0 };
  if (text.length <= max) return { text, cut: false };
  let start = text.length - max;
  const unit = text.charCodeAt(start);
  if (unit >= 0xdc00 && unit <= 0xdfff) start += 1;
  return { text: text.slice(start), cut: true };
}

interface LiveStep {
  text: string;
  truncated: boolean;
  /** Changed since the last frame went out. */
  dirty: boolean;
}

export interface StepOutputsOptions {
  /** Where live frames go; absent, the buffer only keeps (a turn nobody can follow). */
  readonly publish?: (stepId: string, snapshot: StepOutputSnapshot) => void;
  readonly stepChars?: number;
  readonly turnChars?: number;
  readonly liveChars?: number;
  readonly flushMs?: number;
  readonly keyframeMs?: number;
}

/** The output of every command step of one turn. */
export class StepOutputs {
  private readonly steps = new Map<string, LiveStep>();
  private readonly stepChars: number;
  private readonly turnChars: number;
  private readonly liveChars: number;
  private readonly flushMs: number;
  private readonly keyframeMs: number;
  private flushTimer: NodeJS.Timeout | undefined;
  private keyframeTimer: NodeJS.Timeout | undefined;
  /** Characters already handed to stored results: the turn's budget is spent as steps settle. */
  private stored = 0;
  private closed = false;

  constructor(private readonly options: StepOutputsOptions = {}) {
    this.stepChars = options.stepChars ?? EXTERNAL_STEP_OUTPUT_CHARS;
    this.turnChars = options.turnChars ?? EXTERNAL_TURN_OUTPUT_CHARS;
    this.liveChars = options.liveChars ?? STEP_OUTPUT_LIVE_CHARS;
    this.flushMs = options.flushMs ?? STEP_OUTPUT_FLUSH_MS;
    this.keyframeMs = options.keyframeMs ?? STEP_OUTPUT_KEYFRAME_MS;
  }

  private step(id: string): LiveStep {
    let step = this.steps.get(id);
    if (!step) {
      step = { text: '', truncated: false, dirty: false };
      this.steps.set(id, step);
    }
    return step;
  }

  /** What the command printed since the last report. */
  append(id: string, delta: string): void {
    if (this.closed || delta === '') return;
    const step = this.step(id);
    const kept = outputTail(step.text + delta, this.stepChars);
    step.text = kept.text;
    step.truncated ||= kept.cut;
    this.touch(step);
  }

  /** The command's whole output, from a daemon that reports it once. It replaces what streamed. */
  replace(id: string, whole: string): void {
    if (this.closed || whole === '') return;
    const step = this.step(id);
    const kept = outputTail(whole, this.stepChars);
    step.text = kept.text;
    step.truncated = step.truncated || kept.cut;
    this.touch(step);
  }

  /**
   * The step ended: what its stored result keeps. It spends the turn's budget, so a turn of many
   * noisy commands stores its first ones whole and says the later ones were cut, rather than
   * growing without bound. The step stops publishing.
   */
  settle(id: string): StepOutputSnapshot | undefined {
    const step = this.steps.get(id);
    if (!step) return undefined;
    this.steps.delete(id);
    if (step.text === '') return undefined;
    const room = Math.max(0, this.turnChars - this.stored);
    const kept = outputTail(step.text, Math.min(this.stepChars, room));
    this.stored += kept.text.length;
    return { text: kept.text, truncated: step.truncated || kept.cut };
  }

  /** The turn is over: send what is pending and stop the timers. */
  close(): void {
    if (this.closed) return;
    this.flush();
    this.closed = true;
    if (this.flushTimer) clearTimeout(this.flushTimer);
    if (this.keyframeTimer) clearInterval(this.keyframeTimer);
    this.flushTimer = undefined;
    this.keyframeTimer = undefined;
    this.steps.clear();
  }

  private touch(step: LiveStep): void {
    step.dirty = true;
    if (!this.options.publish) return;
    this.flushTimer ??= setTimeout(() => {
      this.flushTimer = undefined;
      this.flush();
    }, this.flushMs);
    this.flushTimer.unref?.();
    if (!this.keyframeTimer) {
      this.keyframeTimer = setInterval(() => this.flush(true), this.keyframeMs);
      this.keyframeTimer.unref?.();
    }
  }

  /** Publish each step that changed (or, on a keyframe, each step that has output at all). */
  private flush(all = false): void {
    const { publish } = this.options;
    if (!publish) return;
    for (const [id, step] of this.steps) {
      if (step.text === '' || !(step.dirty || all)) continue;
      step.dirty = false;
      const live = outputTail(step.text, this.liveChars);
      publish(id, { text: live.text, truncated: step.truncated || live.cut });
    }
  }
}
