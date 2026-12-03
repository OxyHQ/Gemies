/**
 * The stream frames of ADR 0020, read strictly (`docs/agent-embedding.md` §2, §4, §5).
 *
 * A frame is kept only when it has the version and every field the contract names, with the
 * types it names; anything else is not that frame and is dropped whole, never half-applied. Pure:
 * `use-conversation-stream.ts` decides what each one does to the thread.
 */

/**
 * A group member that speaks in a room's turn, as `alia.agent_start` names it (ADR 0025). The
 * frames' `consultId` is the id of that speaking turn: the wire's name for it.
 */
export interface MemberTurnAgent {
  id: string;
  name: string;
  handle?: string;
  color?: string;
  character?: unknown;
}

export type MemberTurnEvent =
  | { type: 'start'; consultId: string; agent: MemberTurnAgent; task?: string }
  | { type: 'delta'; consultId: string; content: string }
  | {
      type: 'tool';
      consultId: string;
      phase: 'call' | 'result';
      toolCallId: string;
      name: string;
      input?: Record<string, unknown>;
      output?: unknown;
    }
  | {
      type: 'end';
      consultId: string;
      status: 'completed' | 'failed';
      content?: string;
      messageId?: string;
      errorCode?: string;
    };
type Raw = Record<string, unknown>;

const isObject = (value: unknown): value is Raw =>
  value !== null && typeof value === 'object' && !Array.isArray(value);
const isText = (value: unknown): value is string => typeof value === 'string' && value !== '';
const optionalText = (value: unknown): string | undefined =>
  typeof value === 'string' && value !== '' ? value : undefined;

/** A frame of this contract: version 1 and the speaking turn it belongs to. */
function versioned(data: unknown): (Raw & { consultId: string }) | null {
  if (!isObject(data) || data.eventVersion !== 1 || !isText(data.consultId)) return null;
  return data as Raw & { consultId: string };
}

/** The member frame `event` carries, or `null` when it is not one or not well-formed. */
export function parseMemberTurnEvent(event: string, data: unknown): MemberTurnEvent | null {
  const frame = versioned(data);
  if (frame === null) return null;
  const { consultId } = frame;
  switch (event) {
    case 'alia.agent_start': {
      const agent = frame.agent;
      if (!isObject(agent) || !isText(agent.id) || !isText(agent.name)) return null;
      return {
        type: 'start',
        consultId,
        agent: {
          id: agent.id,
          name: agent.name,
          ...(optionalText(agent.handle) ? { handle: agent.handle as string } : {}),
          ...(optionalText(agent.color) ? { color: agent.color as string } : {}),
          ...(agent.character === undefined || agent.character === null
            ? {}
            : { character: agent.character }),
        },
        ...(optionalText(frame.task) ? { task: frame.task as string } : {}),
      };
    }
    case 'alia.agent_delta':
      return typeof frame.content === 'string'
        ? { type: 'delta', consultId, content: frame.content }
        : null;
    case 'alia.agent_tool': {
      const { phase, toolCallId, name, input } = frame;
      if ((phase !== 'call' && phase !== 'result') || !isText(toolCallId) || !isText(name)) {
        return null;
      }
      if (input !== undefined && !isObject(input)) return null;
      return {
        type: 'tool',
        consultId,
        phase,
        toolCallId,
        name,
        ...(input === undefined ? {} : { input }),
        ...(phase === 'result' ? { output: frame.output } : {}),
      };
    }
    case 'alia.agent_end': {
      const { status, content, error, messageId } = frame;
      if (status !== 'completed' && status !== 'failed') return null;
      if (content !== undefined && typeof content !== 'string') return null;
      if (messageId !== undefined && !isText(messageId)) return null;
      const errorCode = isObject(error) && isText(error.code) ? error.code : undefined;
      return {
        type: 'end',
        consultId,
        status,
        ...(content === undefined ? {} : { content }),
        ...(messageId === undefined ? {} : { messageId }),
        ...(errorCode === undefined ? {} : { errorCode }),
      };
    }
    default:
      return null;
  }
}

/** A UI effect the model asked the embedding client for (`alia.host_action`). */
export interface HostAction {
  toolCallId: string;
  app: string;
  name: string;
  input: Record<string, unknown>;
  /**
   * The model is waiting for this action's result within the same turn: its outcome is answered
   * at once on the turn's `host-results` route, never with the next request.
   */
  awaitsResult?: true;
  /** The turn that waits, present exactly when `awaitsResult` is. */
  turnId?: string;
}

/** The host action an `alia.host_action` frame carries, or `null` when it is not well-formed. */
export function parseHostAction(data: unknown): HostAction | null {
  if (!isObject(data) || data.eventVersion !== 1) return null;
  const { toolCallId, app, name, input, awaitsResult, turnId } = data;
  if (!isText(toolCallId) || !isText(app) || !isText(name)) return null;
  if (input !== undefined && !isObject(input)) return null;
  if (awaitsResult !== undefined && (awaitsResult !== true || !isText(turnId))) return null;
  return {
    toolCallId,
    app,
    name,
    input: (input as Record<string, unknown> | undefined) ?? {},
    ...(awaitsResult === true ? { awaitsResult: true as const, turnId: turnId as string } : {}),
  };
}

/** The error code that ends a turn an agent's feature gate refused (§5). */
export const FEATURE_ENTITLEMENT_REQUIRED = 'feature_entitlement_required';

/** The feature an error refused, when the error is a feature gate's refusal. */
export function lockedFeatureOf(error: unknown): string | null {
  if (!isObject(error) || error.code !== FEATURE_ENTITLEMENT_REQUIRED) return null;
  return isText(error.feature) ? error.feature : null;
}

/** The event name of a resume's snapshot of the turn (`resumable-stream.ts`). */
export const TURN_SNAPSHOT_EVENT = 'alia.snapshot';

/** One tool call of a snapshot; `arguments` is the JSON string the wire sends them as. */
export interface SnapshotToolInvocation {
  toolCallId: string;
  toolName: string;
  state: 'call' | 'result';
  arguments: string;
  result?: unknown;
}

/**
 * The turn's state the server sends when a reconnect cannot be given the frames it missed: the
 * words, the reasoning and the tool calls so far, and the turn's other frames. `seq` is the number
 * the state runs through; `reasoning` is absent when the reader should keep its own.
 */
export interface TurnSnapshot {
  seq?: number;
  content: string;
  reasoning?: string;
  toolInvocations: SnapshotToolInvocation[];
  frames: Array<{ seq: number; event: string; data: string }>;
}

/** The snapshot a `alia.snapshot` frame carries, or `null` when it is not well-formed. */
export function parseTurnSnapshot(data: unknown): TurnSnapshot | null {
  if (!isObject(data) || data.eventVersion !== 1 || typeof data.content !== 'string') return null;
  if (data.reasoning !== undefined && typeof data.reasoning !== 'string') return null;
  if (data.seq !== undefined && !(Number.isSafeInteger(data.seq) && (data.seq as number) >= 0)) {
    return null;
  }
  if (!Array.isArray(data.toolInvocations) || !Array.isArray(data.frames)) return null;

  const toolInvocations: SnapshotToolInvocation[] = [];
  for (const call of data.toolInvocations) {
    if (!isObject(call) || !isText(call.toolCallId) || !isText(call.toolName)) return null;
    if (call.state !== 'call' && call.state !== 'result') return null;
    if (typeof call.arguments !== 'string') return null;
    toolInvocations.push({
      toolCallId: call.toolCallId,
      toolName: call.toolName,
      state: call.state,
      arguments: call.arguments,
      ...(call.result === undefined ? {} : { result: call.result }),
    });
  }
  const frames: TurnSnapshot['frames'] = [];
  for (const frame of data.frames) {
    if (
      !isObject(frame) ||
      !Number.isSafeInteger(frame.seq) ||
      typeof frame.event !== 'string' ||
      typeof frame.data !== 'string'
    ) {
      return null;
    }
    frames.push({ seq: frame.seq as number, event: frame.event, data: frame.data });
  }
  return {
    ...(data.seq === undefined ? {} : { seq: data.seq as number }),
    content: data.content,
    ...(data.reasoning === undefined ? {} : { reasoning: data.reasoning }),
    toolInvocations,
    frames,
  };
}
