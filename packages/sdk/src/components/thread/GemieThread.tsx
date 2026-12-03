import type { ConversationActionApprovals } from '../../runtime/action-approvals';
import { ActionApprovalCard } from './ActionApprovalCard';
import { AgentThinking } from '@oxy.so/bloom/agent-thinking';
import { AiChatThread, type AiChatThreadHandle } from '@oxy.so/bloom/ai-chat';
import { ChatDateHeader } from '@oxy.so/bloom/chat-screen';
import { Divider } from '@oxy.so/bloom/divider';
import { ThreadSkeleton } from './ThreadSkeleton';
import * as Skeleton from '@oxy.so/bloom/skeleton';
import {
  Fragment,
  memo,
  type ReactNode,
  type RefObject,
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
} from 'react';
import {
  type LayoutChangeEvent,
  type NativeScrollEvent,
  type NativeSyntheticEvent,
  View,
  StyleSheet,
} from 'react-native';
import { AT_BOTTOM_THRESHOLD } from '../../hooks/useAtBottom';
import { useMessageVote } from '../../hooks/useMessageVote';
import { useMessageReactions } from '../../hooks/useMessageReactions';
import { useOpenThought } from '../../hooks/useOpenThought';
import { useReadAloud } from '../../hooks/useReadAloud';
import { useThoughtScope } from '../../hooks/useThoughtScope';
import { useThreadRows } from '../../hooks/useThreadRows';
import { useTimelineWindow } from '../../hooks/useTimelineWindow';
import { useAgentRunFailureToast } from '../../hooks/useAgentRunFailureToast';
import { useFailedTurnToast } from '../../hooks/useFailedTurnToast';
import { copyText } from '../../lib/clipboard';
import { messageText } from '../../lib/content-utils';
import { useBubbles } from '../../lib/bubbles';
import { useLabels } from '../../lib/labels';
import type { GemieChatParticipants, GemieParticipant } from '../../lib/participants';
import { useConversationActivity } from '../../realtime/activity';
import type { AgentActivityState } from '../../runtime/thread/agent-activity';
import type { FailedTurn } from '../../runtime/turn-failure';
import type { Message } from '../../runtime/types';
import type { MessageReactionSnapshot } from '../../runtime/message-reactions';
import type { ThreadHistory } from '../../runtime/thread/thread-history';
import type { AgentState } from '../../types';
import { AgentResultCard } from './AgentResultCard';
import { AgentTaskCard } from './AgentTaskCard';
import { type ApprovalsProps, ApprovalCards } from './ApprovalCard';
import { GemieWorking } from './GemieWorking';
import { NewConversationOffer } from './NewConversationOffer';
import { type ThreadActions, ThreadRow } from './ThreadRow';

/**
 * How near the top asks for the page above, px.
 *
 * A screenful of warning rather than the top itself: asking at zero leaves the reader at a dead
 * end while the request flies, and a thread is read upwards at speed.
 */
const NEAR_TOP = 300;

/** The agent's offer to start the next stretch of the thread fresh. */
export interface NewConversationOfferProps {
  /** The agent's reason for offering. */
  reason: string;
  onAccept: () => void;
  onDismiss: () => void;
}

export interface GemieThreadProps {
  /** The conversation being streamed into. */
  messages: Message[];
  /** The conversation on screen: what a vote, a saved scroll position and the thought panel are addressed to. */
  conversationId?: string;
  /** A turn is in flight. */
  isLoading: boolean;
  /** The conversation's messages are still on their way. */
  conversationLoading?: boolean;
  participants?: GemieChatParticipants;
  defaultAuthor?: GemieParticipant;
  showActivity?: boolean;
  autoFollow?: boolean;
  isAtBottom?: boolean;
  history?: ThreadHistory;
  /**
   * The message a jump was aimed at, by cursor, or `null` at the present. A window is half before
   * the hit and half after, so landing at its end — which is what following the newest does with
   * any list — leaves the reader twenty messages past the thing they searched for.
   */
  focusCursor?: string | null;
  /**
   * The turn that got no answer. It is told with a toast and a Retry, and the person's message
   * stays in the thread.
   */
  failedTurn?: FailedTurn | null;
  onRetryTurn?: () => void;
  /**
   * Ask for Alia's last reply again. Offered on that reply only, and only once it has finished: an
   * earlier one would throw away every turn after it, and a thread has no branches to keep them in.
   */
  onRegenerate?: (assistantMessageId: string) => void;
  /** Load one of this conversation's questions into the composer to rewrite it. */
  onStartEdit?: (userMessageId: string) => void;
  newConversationOffer?: NewConversationOfferProps;
  /**
   * A coding CLI asking its own user for permission to run something on their computer, while the
   * turn waits (ADR 0043 §5). Drawn after the turns, where the person is looking.
   */
  approvals?: ApprovalsProps;
  actionApprovals?: ConversationActionApprovals;
  /** The run an agent is on for this conversation: in progress, or the card it leaves. */
  agentActivity?: AgentActivityState | null;
  /**
   * A voice call is on. Its composer is the call's controls, so there is nowhere for an edit or a
   * regenerate to go, and reading a reply aloud would talk over it.
   */
  call?: { agentState: AgentState | undefined };
  /** Shown, centred above the composer, while there is nothing to read and nothing on its way. */
  empty?: ReactNode;
  /**
   * Bloom's thread handle, for a jump to a cursor and for a restore: `scrollToEnd`,
   * `scrollToOffset`, and `getScrollView()` for the one thing neither covers.
   */
  threadRef: RefObject<AiChatThreadHandle | null>;
  onScroll?: (event: NativeSyntheticEvent<NativeScrollEvent>) => void;
  /** Quote a turn's words into the composer (a bubble's reply button). Omitted, the button is not drawn. */
  onReply?: (text: string) => void;
  /** A saved reaction updates the live message as well as the account's store. */
  onReactionChange?: (update: MessageReactionSnapshot) => void;
  /** A conversation read by somebody it was shared with: no votes, no read-aloud, no regenerate. */
  readOnly?: boolean;
}

/** True for a reply with no word and no tool call yet: the thinking indicator's moment. */
function isSilent(message: Message | undefined): boolean {
  if (message === undefined || message.role === 'user') return true;
  return (
    message.role === 'assistant' &&
    messageText(message).length === 0 &&
    (message.toolInvocations?.length ?? 0) === 0
  );
}

/**
 * The conversation's thread: its turns in Bloom's AI Chat thread, the same on the sheet, the
 * screen and the Alia app.
 *
 * It draws a list it is handed and owns what belongs to the list: the window over a long history
 * and the scroll that goes with it (`useTimelineWindow`), the day lines and the seams between an
 * agent's conversations, each turn's actions, the thought panel's selection, and the toast for a
 * turn that failed. What the conversation IS — its messages, the history behind it, the turn in
 * flight — comes in as props from `useConversationThread` and the thread hooks.
 */
export const GemieThread = memo(function GemieThread({
  messages,
  conversationId,
  isLoading,
  conversationLoading = false,
  participants,
  defaultAuthor,
  showActivity = true,
  autoFollow = true,
  isAtBottom = true,
  history: historyProps,
  focusCursor,
  failedTurn = null,
  onRetryTurn,
  onRegenerate,
  onStartEdit,
  newConversationOffer,
  approvals,
  actionApprovals,
  agentActivity,
  call,
  empty,
  threadRef,
  onScroll,
  onReply,
  onReactionChange,
  readOnly = false,
}: GemieThreadProps) {
  const { t } = useLabels();
  const callActive = call !== undefined;
  const voiceThinking = call?.agentState === 'thinking';
  const { messages: pastMessages, loading: loadingHistory = false, loadMore } = historyProps ?? {};
  const bubbles = useBubbles();
  const working = useConversationActivity(showActivity && !readOnly ? conversationId : undefined);

  useFailedTurnToast(failedTurn, onRetryTurn);
  useAgentRunFailureToast(agentActivity, failedTurn);

  const {
    rows,
    live,
    history,
    ids,
    arrived,
    firstArrivedReply,
    dayLabels,
    seamIds,
    lastReplyIndex,
    timingOf,
  } = useThreadRows({
    messages,
    history: pastMessages,
    conversationId,
    conversationLoading,
    showTime: bubbles,
  });

  // Mark replies that actually arrive while the reader is above the latest messages.
  const [newReplies, setNewReplies] = useState<{ conversationId: string; first: string } | null>(
    null,
  );
  const lastArrival = useRef<string | undefined>(undefined);
  useEffect(() => {
    const arrival = firstArrivedReply !== lastArrival.current ? firstArrivedReply : undefined;
    lastArrival.current = firstArrivedReply;
    if (!bubbles || readOnly || !conversationId || conversationLoading || isAtBottom) {
      setNewReplies(null);
      return;
    }
    if (arrival === undefined) return;
    setNewReplies((current) =>
      current?.conversationId === conversationId && ids.includes(current.first)
        ? current
        : { conversationId, first: arrival },
    );
  }, [firstArrivedReply, bubbles, readOnly, conversationId, conversationLoading, ids, isAtBottom]);
  const firstNewReply =
    newReplies?.conversationId === conversationId ? newReplies?.first : undefined;

  // ── The thought panel: this conversation as it reads it, and opening it on a turn ──
  const thoughtScope = useThoughtScope({
    conversationId,
    messages: live,
    conversationLoading,
    isLoading,
    failedTurn,
  });
  const lastLive = isLoading ? live[live.length - 1] : undefined;
  // An agent's thread reads as a chat, so its tools never open the thought panel on their own.
  const runningTurnId =
    !bubbles && lastLive?.role === 'assistant' && (lastLive.toolInvocations?.length ?? 0) > 0
      ? lastLive.id
      : null;
  const openThought = useOpenThought(thoughtScope, history, runningTurnId);

  // ── What a row can do ──
  const vote = useMessageVote();
  const reactions = useMessageReactions({
    conversationIds: [
      ...(conversationId ? [conversationId] : []),
      ...history.map((message) => message.conversationId),
    ],
    onChange: onReactionChange,
    enabled: !readOnly,
  });
  const readAloud = useReadAloud(callActive);
  const copy = useCallback((text: string) => copyText(text, t), [t]);
  const actions = useMemo<ThreadActions>(
    () => ({
      copy,
      vote,
      reactionsOf: reactions.reactionsOf,
      react: reactions.toggle,
      readAloud: readAloud.toggle,
      openThought,
      reply: onReply,
      readOnly,
    }),
    [
      copy,
      vote,
      reactions.reactionsOf,
      reactions.toggle,
      readAloud.toggle,
      openThought,
      onReply,
      readOnly,
    ],
  );

  /**
   * Whether the reply at `index` can be asked for again: Alia's last reply, the last thing in the
   * thread (a question after it has its own retry), not the one a failure hangs under, and with a
   * question of this conversation before it to replay.
   */
  const canRegenerate = (message: Message, index: number): boolean => {
    if (onRegenerate === undefined || callActive) return false;
    if (index !== lastReplyIndex || index !== rows.length - 1) return false;
    if (index < history.length || failedTurn?.anchorMessageId === message.id) return false;
    for (let i = index - 1; i >= history.length; i--) {
      if (rows[i]?.role === 'user') return true;
    }
    return false;
  };

  /**
   * The conversation that holds the row at `index`, as the id its own actions address: a vote on
   * an old message belongs to the stretch that ended, not to the one on screen.
   */
  const conversationOf = (index: number): string | undefined =>
    index < history.length ? history[index]?.conversationId : conversationId;

  // ── Which rows are mounted, and the scroll that goes with them ──
  /** The row a cursor jump was aimed at, as an index into what is shown, or -1. */
  const focusIndex = useMemo(
    () =>
      focusCursor === undefined || focusCursor === null
        ? -1
        : history.findIndex((m) => m.cursor === focusCursor),
    [history, focusCursor],
  );

  /**
   * Put the message a jump was aimed at under the reader's eyes, re-applied on every layout of
   * that row: the rows above it settle in installments, so the first position it reports is not
   * the one it keeps. Each call supersedes the last and the final one is right.
   */
  const handleFocusLayout = useCallback(
    (event: LayoutChangeEvent) => {
      threadRef.current?.scrollToOffset({ offset: Math.max(0, event.nativeEvent.layout.y) });
    },
    [threadRef],
  );

  const timeline = useTimelineWindow({
    ids,
    scrollKey: focusCursor == null ? (conversationId ?? null) : null,
    ready: !conversationLoading,
    focusIndex,
    turnInFlight: isLoading,
    atBottomThreshold: AT_BOTTOM_THRESHOLD,
    threadRef,
    onLoadHistory: loadMore,
    onScroll,
  });

  const nothingToShow =
    rows.length === 0 && !conversationLoading && !isLoading && !loadingHistory && !voiceThinking;
  if (nothingToShow) {
    return (
      // Screen reserves the composer; the empty state only owns its alignment.
      <View style={styles.empty}>
        <View style={styles.emptyContent}>{empty}</View>
      </View>
    );
  }

  const messageIds = new Set(rows.map((message) => message.id));
  const renderApproval = (entry: ConversationActionApprovals['entries'][number]) =>
    actionApprovals === undefined ? null : (
      <ActionApprovalCard key={entry.id} entry={entry} decide={actionApprovals.decide} />
    );
  const detachedApprovals = actionApprovals?.entries.filter(
    (entry) => entry.messageId === null || !messageIds.has(entry.messageId),
  );

  const renderRow = (message: Message, index: number) => {
    const fromHistory = index < history.length;
    const timing = timingOf(message.id);
    const dayLabel = dayLabels.get(message.id);
    const isLastReply = index === lastReplyIndex;
    return (
      <Fragment key={message.id || `row-${index}`}>
        {seamIds.has(message.id) ? <Divider spacing={16}>{t('chat.newStretch')}</Divider> : null}
        {dayLabel === undefined ? null : <ChatDateHeader label={dayLabel} placement="inline" />}
        {firstNewReply === message.id ? (
          <Divider spacing={16}>{t('chat.newMessages')}</Divider>
        ) : null}
        <ThreadRow
          message={message}
          // Only a message that arrived while this conversation was open animates in; none of the
          // history ever does.
          isNew={!fromHistory && arrived.has(message.id)}
          isLastReply={isLastReply}
          // Only the last reply reads it: handing it to every row would re-render the whole thread
          // when a turn starts and when it ends.
          isLoading={isLastReply ? isLoading : false}
          conversationId={conversationOf(index)}
          onLayout={index === focusIndex ? handleFocusLayout : undefined}
          actions={actions}
          defaultAuthor={defaultAuthor}
          readAloudState={readAloud.stateOf(message.id)}
          readAloudBlocked={readAloud.blocked}
          onRegenerate={canRegenerate(message, index) ? onRegenerate : undefined}
          // A question of an earlier conversation is not in the list an edit cuts, so the "edit"
          // would silently become a new turn.
          onStartEdit={
            message.role === 'user' && !fromHistory && !callActive ? onStartEdit : undefined
          }
          workStartedAt={timing.startedAt}
          workEndedAt={timing.endedAt}
        />
        {actionApprovals?.entries
          .filter((entry) => entry.messageId === message.id)
          .map(renderApproval)}
      </Fragment>
    );
  };

  /*
   * Bloom's thread, with the four behaviours Alia's own scroll hook had.
   *
   * `followAnimated={false}` is the one that is not a default: an ANIMATED `scrollToEnd` emits a
   * run of intermediate positions from above the end, and anything reading those as the reader's
   * own scrolling stops following at the first token — the classic autoscroll that switches
   * itself off and looks random. Unanimated there are no intermediate positions, so the trap is
   * unreachable rather than guarded against.
   *
   * `onStartReached` rather than an end-reached: a chat pages UPWARD. `maintainStartPosition`
   * adds the page's growth to the offset so the turn being read does not slide away under it.
   *
   * The keyboard is the container's to handle: Bloom's AI Chat family imports no keyboard
   * controller at all.
   */
  return (
    <View style={styles.thread}>
      <AiChatThread
        ref={threadRef}
        autoFollow={autoFollow}
        followAnimated={false}
        followThreshold={AT_BOTTOM_THRESHOLD}
        onStartReached={timeline.onStartReached}
        onStartReachedThreshold={NEAR_TOP}
        maintainStartPosition={timeline.onStartReached !== undefined}
        onScroll={timeline.onScroll}
      >
        {/* The transcript column, centred: a little wider than the composer (896 against its
            768), so the answer has room to breathe. */}
        <View style={styles.column}>
          {rows.length === 0 && conversationLoading ? <ThreadSkeleton /> : null}

          <View style={styles.list} onLayout={timeline.onListLayout}>
            {/* The slot the history loader shows in, held open for as long as there is history to
                load. The thread anchors ONE growth per request — the first after
                `onStartReached` — so a loader that appeared on request would spend that anchor on
                itself and leave the page that follows it to push the reader down. */}
            {loadMore === undefined && !loadingHistory ? null : (
              <View style={styles.historySlot}>
                {loadingHistory ? (
                  <Skeleton.Region style={styles.historyLoading}>
                    <Skeleton.Box width="70%" height={14} borderRadius={8} />
                    <Skeleton.Box width="45%" height={14} borderRadius={8} />
                  </Skeleton.Region>
                ) : null}
              </View>
            )}
            {rows
              .slice(timeline.start)
              .map((message, offset) => renderRow(message, timeline.start + offset))}
            {detachedApprovals?.map(renderApproval)}
          </View>

          {/* Agent execution — in-progress card or completed result card. A run that failed has no
              card, finished or still open: it is told with a toast (`useAgentRunFailureToast`). */}
          {agentActivity && agentActivity.eventCount > 0 && !agentActivity.hasError ? (
            agentActivity.isComplete ? (
              <AgentResultCard activity={agentActivity} />
            ) : (
              <AgentTaskCard activity={agentActivity} />
            )
          ) : null}

          {approvals === undefined || approvals.entries.length === 0 ? null : (
            <ApprovalCards {...approvals} />
          )}

          {/* The agent's offer to start the next stretch fresh. Last in the list on purpose: it
              must not cover what is being read, and ignoring it has to leave the thread exactly as
              it was. */}
          {newConversationOffer === undefined ? null : (
            <NewConversationOffer
              reason={newConversationOffer.reason}
              onAccept={newConversationOffer.onAccept}
              onDismiss={newConversationOffer.onDismiss}
            />
          )}

          {/* Waiting indicator for a call: the agent is thinking but there is no reply to hold it
              yet (right after the person spoke). */}
          <GemieWorking activity={working} participants={participants} messages={live} />

          {working.length === 0 &&
          voiceThinking &&
          !isLoading &&
          messages[messages.length - 1]?.role !== 'assistant' ? (
            <AgentThinking variant="wave" label={t('chat.thinking')} showTimer={false} />
          ) : null}

          {/* Bloom's `AgentChat`: while a turn is busy and its reply has no word yet, AgentThinking
              sits under the transcript, in its column. A turn already running tools shows their
              own working line. */}
          {working.length === 0 && isLoading && isSilent(messages[messages.length - 1]) ? (
            <AgentThinking variant="wave" label={t('chat.thinking')} />
          ) : null}
        </View>
      </AiChatThread>
    </View>
  );
});

const styles = StyleSheet.create({
  empty: {
    flexGrow: 1,
    flexShrink: 1,
    flexBasis: '0%',
    justifyContent: 'center',
    paddingHorizontal: 16,
  },
  emptyContent: { width: '100%', maxWidth: 768, alignSelf: 'center' },
  thread: { flexGrow: 1, flexShrink: 1, flexBasis: '0%' },
  column: { width: '100%', maxWidth: 896, alignSelf: 'center' },
  list: { position: 'relative' },
  historySlot: { height: 56, alignItems: 'center', justifyContent: 'center' },
  historyLoading: { width: '100%', gap: 10 },
});
