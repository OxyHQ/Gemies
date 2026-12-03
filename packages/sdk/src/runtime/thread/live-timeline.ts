import type { Message } from '../types';
import { isDirectGemie } from '../../lib/alia-gemie';
import { indexLiveTimeline } from './chat-timeline.generated';

const NO_STREAMS: readonly Message[] = [];

type RowIndex = ReturnType<typeof indexLiveTimeline>;
interface Projection {
  readonly index: RowIndex;
  /** Only IDs, roles, dates and authors may be read from this snapshot. */
  readonly shape: Message[];
}
interface TextRevision {
  readonly projections: Map<string | undefined, Projection>;
  positions?: Map<string, number[]>;
}

// Only a payload update performed here shares a revision. An edit, author change,
// new message, completed turn or arbitrary external snapshot always starts a new one.
const revisions = new WeakMap<readonly Message[], TextRevision>();
function revision(messages: readonly Message[]): TextRevision {
  let current = revisions.get(messages);
  if (!current) {
    current = { projections: new Map() };
    revisions.set(messages, current);
  }
  return current;
}

function visibleRows(messages: Message[], index: RowIndex): Message[] {
  if (index.excluded.length === 0) return messages;
  let nextExcluded = 0;
  return messages.filter((_, i) => {
    if (index.excluded[nextExcluded] !== i) return true;
    nextExcluded++;
    return false;
  });
}

export function liveTimeline(messages: Message[], directGemieId?: string) {
  const state = revision(messages);
  let projection = state.projections.get(directGemieId);
  let live: Message[];
  if (!projection) {
    const index = indexLiveTimeline(messages, (id) => isDirectGemie(id, directGemieId));
    live = visibleRows(messages, index);
    projection = { index, shape: live };
    state.projections.set(directGemieId, projection);
  } else {
    live = visibleRows(messages, projection.index);
  }
  return {
    live,
    streaming:
      projection.index.streaming.length === 0
        ? NO_STREAMS
        : projection.index.streaming.map((i) => messages[i]!),
    shape: projection.shape,
  };
}

/** One ID index serves all member deltas until the message list changes structurally. */
function positionsFor(messages: Message[], state: TextRevision) {
  if (state.positions) return state.positions;
  const positions = new Map<string, number[]>();
  for (let i = 0; i < messages.length; i++) {
    const id = messages[i]!.id;
    const earlier = positions.get(id);
    if (earlier) earlier.push(i);
    else positions.set(id, [i]);
  }
  state.positions = positions;
  return positions;
}

/** Copy the array once, then update only the members or lead that actually sent a delta. */
export function appendStreamBatch(
  messages: Message[],
  members: ReadonlyMap<string, string>,
  content = '',
  reasoning = '',
): Message[] {
  const state = revision(messages);
  let next: Message[] | undefined;
  if (members.size > 0) {
    const positions = positionsFor(messages, state);
    for (const [id, words] of members) {
      for (const i of positions.get(id) ?? []) {
        const previous = messages[i]!;
        next ??= messages.slice();
        next[i] = {
          ...previous,
          content: (typeof previous.content === 'string' ? previous.content : '') + words,
        };
      }
    }
  }
  const i = messages.length - 1;
  const last = (next ?? messages)[i];
  if ((content || reasoning) && last?.role === 'assistant') {
    next ??= messages.slice();
    next[i] = {
      ...last,
      ...(content ? { content: last.content + content } : {}),
      ...(reasoning ? { thinking: (last.thinking || '') + reasoning } : {}),
    };
  }
  if (!next) return messages;
  revisions.set(next, state);
  return next;
}
