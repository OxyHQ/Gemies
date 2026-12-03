/**
 * Folds a turn's frames into the state a snapshot carries.
 *
 * The owner feeds it every frame it writes. The words, the reasoning and the tool calls are the
 * state a reader rebuilds a message from, so they are folded into one value; every other event
 * (a title, the context card, a pending host action, usage) is kept as its own frame, newest first
 * to survive the bound. Group-room deltas (`alia.agent_delta`) are not state of this turn: a
 * room's replies are stored messages the person's sockets already deliver.
 */

import {
  TURN_SNAPSHOT_MAX_BYTES,
  TURN_SNAPSHOT_MAX_FRAMES,
  type SnapshotFrame,
  type SnapshotToolInvocation,
  type TurnSnapshot,
} from '../../../domain/chat-turn-replay.js';

/** One SSE frame, read back: its event name (`''` for the unnamed OpenAI chunk) and `data:` payload. */
export interface ParsedFrame {
  readonly event: string;
  readonly data: string;
}

/** Read the frames this API writes: at most one `event:` line and one `data:` line, in any order. */
export function parseFrame(frame: string): ParsedFrame | null {
  let event = '';
  let data: string | null = null;
  for (const line of frame.split('\n')) {
    if (line.startsWith('event: ')) event = line.slice(7).trim();
    else if (line.startsWith('data: ')) data = line.slice(6);
  }
  return data === null ? null : { event, data };
}

type Raw = Record<string, unknown>;
const isObject = (value: unknown): value is Raw =>
  value !== null && typeof value === 'object' && !Array.isArray(value);

/** Events whose payload is not state of the turn's own message. */
const NOT_TURN_STATE = new Set(['alia.agent_delta']);

export class TurnStateFold {
  private content = '';
  private reasoning = '';
  private readonly tools = new Map<string, SnapshotToolInvocation>();
  private frames: Array<SnapshotFrame & { readonly bytes: number }> = [];
  private frameBytes = 0;
  /** The error envelope of the last error frame: how the turn ended, when it ended in one. */
  error: Raw | undefined;

  apply(seq: number, { event, data }: ParsedFrame): void {
    if (data === '[DONE]') return;
    let parsed: unknown;
    try {
      parsed = JSON.parse(data);
    } catch {
      return;
    }
    if (!isObject(parsed)) return;

    if (event === 'alia.reasoning') {
      if (typeof parsed.content === 'string') this.reasoning += parsed.content;
      return;
    }
    if (event === 'alia.tool_result') {
      this.applyToolResult(parsed);
      return;
    }
    if (event !== '') {
      if (!NOT_TURN_STATE.has(event)) this.keep(seq, event, data);
      return;
    }
    if (isObject(parsed.error)) {
      this.error = parsed.error;
      return;
    }
    const choice = Array.isArray(parsed.choices) ? parsed.choices[0] : undefined;
    const delta = isObject(choice) && isObject(choice.delta) ? choice.delta : undefined;
    let folded = false;
    if (delta !== undefined) {
      if (typeof delta.content === 'string' && delta.content !== '') {
        this.content += delta.content;
        folded = true;
      }
      if (typeof delta.reasoning === 'string' && delta.reasoning !== '') {
        this.reasoning += delta.reasoning;
        folded = true;
      }
      if (Array.isArray(delta.tool_calls)) {
        for (const call of delta.tool_calls) this.applyToolCall(call);
        folded = true;
      }
    }
    // A stop chunk, the usage chunk: no words, but the client reads them (`finish_reason`, credits).
    if (!folded) this.keep(seq, '', data);
  }

  private applyToolCall(call: unknown): void {
    if (!isObject(call) || typeof call.id !== 'string' || !isObject(call.function)) return;
    const name = call.function.name;
    if (typeof name !== 'string') return;
    this.tools.set(call.id, {
      toolCallId: call.id,
      toolName: name,
      state: 'call',
      arguments: typeof call.function.arguments === 'string' ? call.function.arguments : '{}',
    });
  }

  private applyToolResult(result: Raw): void {
    const id = result.tool_call_id;
    if (typeof id !== 'string') return;
    const call = this.tools.get(id);
    this.tools.set(id, {
      toolCallId: id,
      toolName: call?.toolName ?? (typeof result.name === 'string' ? result.name : 'unknown'),
      state: 'result',
      arguments: call?.arguments ?? '{}',
      result: result.output,
    });
  }

  /** Keep a frame, dropping the oldest ones past the bound. The newest is always kept. */
  private keep(seq: number, event: string, data: string): void {
    const bytes = Buffer.byteLength(data) + event.length;
    this.frames.push({ seq, event, data, bytes });
    this.frameBytes += bytes;
    while (
      this.frames.length > 1 &&
      (this.frames.length > TURN_SNAPSHOT_MAX_FRAMES || this.frameBytes > TURN_SNAPSHOT_MAX_BYTES)
    ) {
      const dropped = this.frames.shift();
      if (dropped) this.frameBytes -= dropped.bytes;
    }
  }

  /** The turn's state as of `seq`, the newest frame folded in. */
  snapshot(turnId: string, seq: number): TurnSnapshot {
    return {
      eventVersion: 1,
      turnId,
      seq,
      content: this.content,
      reasoning: this.reasoning,
      toolInvocations: [...this.tools.values()],
      frames: this.frames.map(({ seq: frameSeq, event, data }) => ({
        seq: frameSeq,
        event,
        data,
      })),
    };
  }
}
