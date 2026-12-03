import { useCallback, useEffect, useMemo, useRef } from 'react';
import { isDirectGemie } from '../lib/alia-gemie';
import { useLabels } from '../lib/labels';
import { type Message, type ThreadMessage, arrivedIds, turnTimings } from '../runtime/model';
import { indexThreadHistory } from '../runtime/thread/chat-timeline.generated';
import { indexDatePage, threadDateReader } from '../runtime/thread/message-days';
import { seamsAtLiveRow } from '../runtime/thread/thread-history';
import { liveTimeline } from '../runtime/thread/live-timeline';
import { useTimelineShape } from './useTimelineWindow';

/** The history of a conversation that has none, as ONE array: a fresh `[]` per render would break every memo. */
const NO_HISTORY: ThreadMessage[] = [];

/** For a row the timings map has never heard of: a shared frozen object keeps memoised rows still. */
const EMPTY_TIMING = Object.freeze({ startedAt: null, endedAt: null });

/** A historic untagged reply belongs to the direct conversation's own Gemie. */
function belongsInThread(message: Message, directGemieId: string | undefined): boolean {
  const author = message.agentInfo?.id;
  return (
    message.role !== 'assistant' || author === undefined || isDirectGemie(author, directGemieId)
  );
}

/** True for Alia's own replies (a delegated agent's are not). */
function isGemieReply(message: Message): boolean {
  return message.role === 'assistant' && !message.agentInfo;
}

export interface UseThreadRowsOptions {
  /** The conversation being streamed into. */
  messages: Message[];
  /** Everything said in the thread before it, oldest first. Empty where nothing is behind it. */
  history: readonly ThreadMessage[] | undefined;
  /** The conversation being streamed into: where the seam between the history and the live rows falls. */
  conversationId: string | undefined;
  /** The conversation's messages are still on their way. */
  conversationLoading: boolean;
  showTime?: boolean;
  directGemieId?: string;
}

/**
 * What the thread draws, derived once per change of its STRUCTURE.
 *
 * The live list as ids, roles, stamps and speakers is what a streamed token never changes, so
 * everything derived from the whole thread (day lines, seams, turn timings, the last answer of
 * Alia's, the window's ids) is keyed on that rather than on the messages: a token re-derives
 * nothing, it re-renders the row it was written into and that is all.
 */
export function useThreadRows({
  messages,
  history: historyMessages,
  conversationId,
  conversationLoading,
  showTime,
  directGemieId,
}: UseThreadRowsOptions) {
  const { t, locale } = useLabels();
  const history = useMemo(
    () =>
      directGemieId === undefined
        ? (historyMessages ?? NO_HISTORY)
        : (historyMessages?.filter((message) => belongsInThread(message, directGemieId)) ??
          NO_HISTORY),
    [historyMessages, directGemieId],
  );

  const projected = useMemo(() => liveTimeline(messages, directGemieId), [messages, directGemieId]);
  const { live, streaming } = projected;

  /**
   * Everything on screen, in reading order: the history first, the conversation being streamed
   * into after it. Every position below — which row is last, which is the last of Alia's — is an
   * index into THIS, not into the live messages.
   */
  const rows = useMemo<Message[]>(
    () => (history.length === 0 ? live : [...history, ...live]),
    [history, live],
  );

  const liveShape = useTimelineShape(projected.shape);
  const shape = useMemo<readonly Message[]>(
    () => (history.length === 0 ? liveShape : [...history, ...liveShape]),
    [history, liveShape],
  );
  const ids = useMemo(() => shape.map((m) => m.id), [shape]);

  /**
   * The live rows that arrived since the last change to the list, which are the only ones that
   * animate in. A history row never does, and neither does a conversation that was loaded or
   * switched to (`arrivedIds`).
   */
  const previousLive = useRef<{ ids: readonly string[]; loading: boolean } | null>(null);
  const arrived = useMemo(
    () =>
      arrivedIds(
        previousLive.current?.ids ?? null,
        previousLive.current?.loading ?? false,
        liveShape,
      ),
    [liveShape],
  );
  useEffect(() => {
    previousLive.current = { ids: liveShape.map((m) => m.id), loading: conversationLoading };
  }, [liveShape, conversationLoading]);
  const firstArrivedReply = useMemo(
    () => liveShape.find((message) => message.role === 'assistant' && arrived.has(message.id))?.id,
    [arrived, liveShape],
  );

  /**
   * Every turn's start and end, computed once for the whole thread: asked per row it is O(n²), and
   * this list re-renders roughly twenty times a second while an answer streams.
   */
  const timings = useMemo(() => turnTimings(shape), [shape]);

  // Re-read the device calendar on transcript changes. New replies normally keep the
  // same day and time zone, so their arrival can reuse the history's translated labels.
  const { today, timeZone } = useMemo(
    () =>
      shape.length === 0
        ? { today: 0, timeZone: undefined }
        : {
            today: new Date().setHours(0, 0, 0, 0),
            timeZone: Intl.DateTimeFormat().resolvedOptions().timeZone,
          },
    [shape],
  );
  const readDates = useMemo(
    () => threadDateReader(new Date(today), locale, showTime, timeZone),
    [today, locale, showTime, timeZone],
  );
  const historyDates = useMemo(() => indexDatePage(history, readDates, t), [history, readDates, t]);
  const liveDates = useMemo(
    () => indexDatePage(liveShape, readDates, t, historyDates.lastDate),
    [liveShape, readDates, t, historyDates.lastDate],
  );
  const dateLabelFor = useCallback(
    (id: string) => liveDates.labels.get(id) ?? historyDates.labels.get(id),
    [liveDates, historyDates],
  );

  /**
   * Where one conversation of a thread ends and the next begins: the model was given a fresh
   * context there, and everything above is out of its sight (`threadSeamIds`).
   */
  const historyIndex = useMemo(() => indexThreadHistory(history), [history]);
  const firstLiveId = liveShape[0]?.id;
  const seamIds = useMemo(
    () => seamsAtLiveRow(historyIndex, firstLiveId, conversationId ?? ''),
    [historyIndex, firstLiveId, conversationId],
  );
  const reactionConversationIds = useMemo(
    () => [...(conversationId ? [conversationId] : []), ...historyIndex.conversationIDs],
    [historyIndex, conversationId],
  );

  const timingOf = useCallback(
    (messageId: string) => timings.get(messageId) ?? EMPTY_TIMING,
    [timings],
  );

  const lastReplyIndex = useMemo(
    () => shape.reduce((acc, m, i) => (isGemieReply(m) ? i : acc), -1),
    [shape],
  );

  return {
    rows,
    live,
    streaming,
    history,
    ids,
    arrived,
    firstArrivedReply,
    dateLabelFor,
    seamIds,
    reactionConversationIds,
    lastReplyIndex,
    timingOf,
  };
}
