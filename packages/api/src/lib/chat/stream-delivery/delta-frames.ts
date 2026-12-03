/**
 * The frames of a chat stream that only append words, and how two of them become one.
 *
 * A delta is an OpenAI chunk whose only change is `delta.content`, an `alia.reasoning`, or a group
 * member's `alia.agent_delta`. Every reader concatenates their `content`, so two adjacent ones of the
 * same kind and the same envelope say exactly what one frame with both says. Anything else (a role,
 * a tool call, a finish reason, `alia_meta`, a comment) is not a delta and is never merged or moved.
 */

const FRAME =
  /^(?:id: (\d+)\n)?(?:event: (alia\.reasoning|alia\.agent_delta)\n)?data: (\{.*\})\n\n$/;

type Json = Record<string, unknown>;
const isObject = (value: unknown): value is Json =>
  value !== null && typeof value === 'object' && !Array.isArray(value);

export interface DeltaFrame {
  /** Equal for two deltas that may be merged: the event and every field except the words. */
  readonly key: string;
  readonly text: string;
  /** The frame's replay number, when it has been given one. */
  readonly id: string | undefined;
  /** The frame as written. */
  readonly frame: string;
  /** This frame carrying `text` under the number `id`. */
  render(text: string, id: string | undefined): string;
}

const frameOf = (id: string | undefined, event: string, payload: Json): string =>
  `${id === undefined ? '' : `id: ${id}\n`}${event === '' ? '' : `event: ${event}\n`}data: ${JSON.stringify(payload)}\n\n`;

/** The delta `frame` is, or `null` for any other frame. */
export function parseDeltaFrame(frame: string): DeltaFrame | null {
  // Every delta names its words; skip parsing the frames that cannot be one.
  if (!frame.includes('"content":')) return null;
  const match = FRAME.exec(frame);
  if (!match) return null;
  const [, id, event = '', data] = match;
  let payload: unknown;
  try {
    payload = JSON.parse(data);
  } catch {
    return null;
  }
  if (!isObject(payload)) return null;

  if (event !== '') {
    const { content } = payload;
    if (typeof content !== 'string') return null;
    const envelope = payload;
    return {
      key: JSON.stringify([event, { ...envelope, content: '' }]),
      text: content,
      id,
      frame,
      render: (text, nextId) => frameOf(nextId, event, { ...envelope, content: text }),
    };
  }

  const { choices } = payload;
  if (!Array.isArray(choices) || choices.length !== 1) return null;
  if ('alia_meta' in payload || 'usage' in payload) return null;
  const choice: unknown = choices[0];
  if (!isObject(choice) || choice.finish_reason !== null || !isObject(choice.delta)) return null;
  const { content } = choice.delta;
  if (typeof content !== 'string' || Object.keys(choice.delta).length !== 1) return null;
  const envelope = payload;
  const withContent = (text: string): Json => ({
    ...envelope,
    choices: [{ ...choice, delta: { content: text } }],
  });
  return {
    // `created` is the second the chunk was built: deltas either side of a tick still merge.
    key: JSON.stringify({ ...withContent(''), created: 0 }),
    text: content,
    id,
    frame,
    render: (text, nextId) => frameOf(nextId, '', withContent(text)),
  };
}

/** Adjacent deltas of one kind, held until they are written as one frame. */
export class MergedDelta {
  private readonly parts: string[];
  private lastId: string | undefined;

  constructor(private readonly head: DeltaFrame) {
    this.parts = [head.text];
    this.lastId = head.id;
  }

  /** Take `next` in; false when it is another kind of delta and must stay its own frame. */
  append(next: DeltaFrame): boolean {
    if (next.key !== this.head.key) return false;
    this.parts.push(next.text);
    // The newest number: a reader that has this frame has everything up to it.
    this.lastId = next.id;
    return true;
  }

  frame(): string {
    return this.parts.length === 1
      ? this.head.frame
      : this.head.render(this.parts.join(''), this.lastId);
  }
}
