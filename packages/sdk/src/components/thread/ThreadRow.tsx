import { messageFailureOf } from '../../runtime/thread/message-failure';
import { AgentProgress } from '@oxy.so/bloom/agent-progress';
import { AgentReplyIdentity } from '@oxy.so/bloom/agent-reply';
import {
  AiChatAssistantMessage,
  AiChatUserMessage,
  type AiChatTurnAction,
} from '@oxy.so/bloom/ai-chat';
import { Button } from '@oxy.so/bloom/button';
import { RiEditLine } from '@oxy.so/bloom/icons/RiEditLine';
import { RiFileCopyLine } from '@oxy.so/bloom/icons/RiFileCopyLine';
import { RiRefreshLine } from '@oxy.so/bloom/icons/RiRefreshLine';
import { RiStopFill } from '@oxy.so/bloom/icons/RiStopFill';
import { RiThumbDownLine } from '@oxy.so/bloom/icons/RiThumbDownLine';
import { RiThumbUpLine } from '@oxy.so/bloom/icons/RiThumbUpLine';
import { RiVolumeUpLine } from '@oxy.so/bloom/icons/RiVolumeUpLine';
import { TaskList } from '@oxy.so/bloom/task-list';
import { Text } from '@oxy.so/bloom/typography';
import { WebSearch } from '@oxy.so/bloom/web-search';
import { memo, useCallback } from 'react';
import { type LayoutChangeEvent, View } from 'react-native';
import Animated from 'react-native-reanimated';
import type { ReadAloudState } from '../../hooks/useReadAloud';
import type { Vote } from '../../hooks/useMessageVote';
import { agentCharacterOf } from '../../lib/participants';
import { gemieConversationOf } from '../../runtime/gemie-conversations';
import { GemieConversationCard } from './GemieConversationCard';
import { useBubbles } from '../../lib/bubbles';
import { messageText, questionParts } from '../../lib/content-utils';
import { hasAttachments, TurnAttachments } from './TurnAttachments';
import { TurnDiffComments } from './TurnDiffComments';
import { ANCHORS, useGemieFlights } from '../../lib/flights';
import { useLabels } from '../../lib/labels';
import { canvasResultOf } from '../../lib/canvas-result';
import { askedQuestions, isQuestionInvocation } from '../../lib/questions';
import { parseCatalogueTool, useToolRenderers } from '../../lib/tool-renderers';
import { isWebInvocation, taskListLog, webSearchLog } from '../../lib/work-log';
import { useGemieRuntime } from '../../runtime/config';
import {
  type Message,
  buildAgentWork,
  cardOf,
  formatElapsed,
  getToolPillLabel,
  isExternalStep,
  messageCheckpoint,
  turnFileChanges,
} from '../../runtime/model';
import type { OpenThought } from '../../hooks/useOpenThought';
import type { RowView } from '../../hooks/useRowJump';
import { PlanPreviewCard } from '../PlanPreviewCard';
import { AskedQuestions } from '../QuestionCard';
import { CanvasComponent } from '../canvas/CanvasComponent';
import { ReplyMarkdown } from '../ReplyMarkdown';
import { AgentWork } from './AgentWork';
import { MessageBlockBoundary } from './MessageBlockBoundary';
import { FileChangesCard } from '../diff/FileChangesCard';
import { ToolResultCard } from './ToolResultCard';
import { ChatBubble } from './ChatBubble';
import { TurnMenu } from './TurnMenu';
import { TurnStatusLine } from './TurnStatusLine';
import { createTokenStyles } from '@oxy.so/bloom/theme';

/**
 * What a row can do, built once by the thread so every memoised row sees the same object: the
 * thread re-renders per streamed token, and a function made per row would re-render them all.
 */
export interface ThreadActions {
  /** Copy a turn's words; resolves whether they really reached the clipboard. */
  copy: (text: string) => Promise<boolean>;
  vote: (messageId: string, vote: Vote, conversationId: string | undefined) => void;
  /** The emoji left on a message: what this screen holds for it, and the tap that leaves or takes one. */
  reactionsOf: (
    messageId: string,
    stored?: readonly string[],
    conversationId?: string,
    revision?: number,
  ) => readonly string[];
  react: (
    messageId: string,
    emoji: string,
    stored: readonly string[] | undefined,
    conversationId: string | undefined,
    revision?: number,
  ) => void;
  readAloud: (messageId: string, text: string, conversationId: string | undefined) => void;
  /** Absent where the host has no thought panel: the "worked for" line is then plain text. */
  openThought?: OpenThought;
  /** Quote a turn's words into the composer. Absent where there is no composer to quote into. */
  reply?: (text: string) => void;
  /** A thread read by somebody it was shared with: words to copy, nothing to vote on or play. */
  readOnly?: boolean;
}

export interface ThreadRowProps {
  message: Message;
  /** The row only for a message that arrived while the conversation was open; history never animates. */
  isNew: boolean;
  /** The last of Alia's own replies: the one that may be streaming. */
  isLastReply: boolean;
  /** A turn is in flight. Given only to the last reply, so a turn starting re-renders one row. */
  isLoading: boolean;
  /** The conversation that holds this message, or `undefined` while none does (`Message.unsaved` also withholds it). */
  conversationId: string | undefined;
  /** Where this row ended up, for the one row a jump is aimed at. */
  onLayout?: (event: LayoutChangeEvent) => void;
  /** Hands the thread the row's view, which a jump measures. Stable across renders. */
  registerRow?: (messageId: string, view: RowView | null) => void;
  /** The row is the find bar's current match. */
  highlighted?: boolean;
  actions: ThreadActions;
  /** This reply's read-aloud, as a primitive so only its own row re-renders. */
  readAloudState: ReadAloudState;
  /** A call or a dictation holds the audio. */
  readAloudBlocked: boolean;
  /** Given only to the one reply that may be regenerated. */
  onRegenerate?: (assistantMessageId: string) => void;
  /** Given only to a question that may be edited. */
  onStartEdit?: (userMessageId: string) => void;
  /** The turn's timing for its work summary, as epoch ms, or `null` for a turn the server has not stamped. */
  workStartedAt: number | null;
  workEndedAt: number | null;
}

const isPresent = <T,>(value: T | null): value is T => value !== null;

/**
 * One turn of the thread: a question in Bloom's bubble, or a reply with its work summary, cards
 * and Markdown.
 *
 * The turn's own actions are each offered only where they can be done — read aloud and copy need
 * words, regenerate a finished reply in a thread not busy with another turn — and the row under
 * the turn and the long-press menu are the same list.
 */
export const ThreadRow = memo(function ThreadRow({
  message,
  isNew,
  isLastReply,
  isLoading,
  conversationId,
  onLayout,
  registerRow,
  highlighted = false,
  actions,
  readAloudState,
  readAloudBlocked,
  onRegenerate,
  onStartEdit,
  workStartedAt,
  workEndedAt,
}: ThreadRowProps) {
  const styles = useStyles();
  const { t } = useLabels();
  const isReply = message.role === 'assistant';
  const question = isReply ? null : questionParts(message);
  const text = question === null ? messageText(message) : question.text;
  const diffComments = question?.diffComments ?? [];
  const attached = !isReply && hasAttachments(message.content);
  const storedIn = message.unsaved === true ? undefined : conversationId;
  const hasText = text.length > 0;
  const rowRef = useCallback(
    (view: RowView | null) => registerRow?.(message.id, view),
    [registerRow, message.id],
  );
  const rowStyle = highlighted ? styles.highlighted : undefined;

  const copyAction: AiChatTurnAction | null = hasText
    ? {
        key: 'copy',
        label: t('chat.copy'),
        icon: RiFileCopyLine,
        onPress: () => void actions.copy(text),
      }
    : null;

  const bubbles = useBubbles();
  const questionQuote = actions.reply;
  const onQuestionReply =
    questionQuote !== undefined && !actions.readOnly && text.length > 0
      ? () => questionQuote(text)
      : undefined;

  if (!isReply) {
    const editAction: AiChatTurnAction | null =
      onStartEdit === undefined
        ? null
        : {
            key: 'edit',
            label: t('chat.edit'),
            icon: RiEditLine,
            onPress: () => onStartEdit(message.id),
          };
    const questionActions = [copyAction, editAction].filter(isPresent);
    return (
      <Animated.View ref={rowRef} onLayout={onLayout} style={rowStyle}>
        {text.length === 0 && !attached && diffComments.length === 0 ? null : (
          // Bloom's user turn, with the breathing room above it the thread has always had.
          <View style={styles.question}>
            <TurnMenu actions={questionActions} label={t('chat.turnActions')}>
              {bubbles ? (
                // An agent's thread: the person's turn is a bubble in the theme's primary, never Bloom's
                // larger default.
                <ChatBubble side="user" menu={questionActions} onReply={onQuestionReply}>
                  {(foreground) => (
                    <>
                      <TurnAttachments
                        content={message.content}
                        tone="outgoing"
                        onColor={foreground}
                      />
                      <TurnDiffComments comments={diffComments} color={foreground} />
                      {text.length > 0 ? (
                        <Text variant="body-regular" selectable style={{ color: foreground }}>
                          {text}
                        </Text>
                      ) : null}
                    </>
                  )}
                </ChatBubble>
              ) : (
                <AiChatUserMessage animate={isNew} actions={questionActions}>
                  {/* Bloom's user turn sits on a neutral surface, not the accent. */}
                  <TurnAttachments content={message.content} tone="incoming" />
                  {diffComments.length > 0 ? <TurnDiffComments comments={diffComments} /> : null}
                  {text}
                </AiChatUserMessage>
              )}
            </TurnMenu>
          </View>
        )}
      </Animated.View>
    );
  }

  return (
    <Animated.View ref={rowRef} onLayout={onLayout} style={rowStyle}>
      <ReplyTurn
        message={message}
        text={text}
        isNew={isNew}
        isLastReply={isLastReply}
        isLoading={isLoading}
        storedIn={storedIn}
        conversationId={conversationId}
        actions={actions}
        copyAction={copyAction}
        readAloudState={readAloudState}
        readAloudBlocked={readAloudBlocked}
        onRegenerate={onRegenerate}
        workStartedAt={workStartedAt}
        workEndedAt={workEndedAt}
      />
    </Animated.View>
  );
});

interface ReplyTurnProps {
  message: Message;
  text: string;
  isNew: boolean;
  isLastReply: boolean;
  isLoading: boolean;
  storedIn: string | undefined;
  /** The conversation the turn is in, saved or not: a running step's output is followed under it. */
  conversationId: string | undefined;
  actions: ThreadActions;
  copyAction: AiChatTurnAction | null;
  readAloudState: ReadAloudState;
  readAloudBlocked: boolean;
  onRegenerate?: (assistantMessageId: string) => void;
  workStartedAt: number | null;
  workEndedAt: number | null;
}

function ReplyTurn({
  message,
  text,
  isNew,
  isLastReply,
  isLoading,
  storedIn,
  conversationId,
  actions,
  copyAction,
  readAloudState,
  readAloudBlocked,
  onRegenerate,
  workStartedAt,
  workEndedAt,
}: ReplyTurnProps) {
  const styles = useStyles();
  const { t } = useLabels();
  const { faviconUrl } = useGemieRuntime().host;
  const renderers = useToolRenderers();
  const flights = useGemieFlights();
  const toolInvocations = message.toolInvocations ?? [];
  const plan = message.plan;
  const agent = message.agentInfo;
  const { readOnly = false } = actions;
  /** In an agent's thread every reply is a bubble, and so is any reply under another gemie's name. */
  const bubbled = useBubbles() || agent !== undefined;

  // A host's own drawing of a catalogue tool's result, before any generic card: keyed by the
  // tool's canonical name (`oxy_<app>__<tool>`), never by anything the model wrote.
  const rendered = toolInvocations.flatMap((call, index) => {
    if (call.state !== 'result') return [];
    const parsed = parseCatalogueTool(call.toolName);
    const render = parsed ? renderers[`${parsed.app}:${parsed.tool}`] : undefined;
    if (!parsed || render === undefined) return [];
    return [
      {
        key: call.toolCallId || `rendered-${message.id}-${index}`,
        call,
        node: render({
          app: parsed.app,
          tool: parsed.tool,
          toolCallId: call.toolCallId,
          input: call.args,
          output: call.result,
          ...(agent ? { agentId: agent.id } : {}),
        }),
      },
    ];
  });

  // A shared conversation has no canvas panel to open an artifact in, so it draws each one inline.
  const inlineCanvases = readOnly
    ? toolInvocations.flatMap((call, index) => {
        const canvas = canvasResultOf(call);
        return canvas === null
          ? []
          : [{ key: call.toolCallId || `canvas-${message.id}-${index}`, call, canvas }];
      })
    : [];
  // A gemie writing to another draws the card of their conversation, never a generic step.
  const gemieConversations = toolInvocations.flatMap((call, index) => {
    const conversation = gemieConversationOf(call);
    return conversation === null
      ? []
      : [{ key: call.toolCallId || `gemies-${message.id}-${index}`, call, conversation }];
  });
  const renderedCalls = new Set([
    ...rendered.map(({ call }) => call),
    ...inlineCanvases.map(({ call }) => call),
    ...gemieConversations.map(({ call }) => call),
  ]);

  // The calls the work summary lists: every one that did not draw its own card. Read on each
  // render — the list changes per streamed tool event and the row is memoised on `message`.
  // An external agent's steps are not in it: they are their own work log, whatever draws the turn.
  const workInvocations = toolInvocations.filter(
    (call) =>
      cardOf(call) === null &&
      !isQuestionInvocation(call) &&
      !renderedCalls.has(call) &&
      !isExternalStep(call),
  );
  const questions = toolInvocations.flatMap((call) => askedQuestions(call) ?? []);
  const toolCards = toolInvocations.flatMap((call, index) => {
    if (renderedCalls.has(call)) return [];
    const card = cardOf(call);
    return card === null ? [] : [{ key: call.toolCallId || `tool-${message.id}-${index}`, card }];
  });
  // The files an external agent edited this turn, whose patches its edit calls carry.
  const fileChanges = turnFileChanges(toolInvocations);
  // Its checkpoint, where it is the person's own stored conversation (ADR 0052).
  const checkpoint = readOnly || storedIn === undefined ? null : messageCheckpoint(toolInvocations);
  /** The template swaps the steps for the reply once the turn is done. */
  const turnWorking = isLoading && isLastReply && message.isStreaming === true;
  // What a coding agent on the person's computer did: one row, whoever's turn it is.
  const agentWork = buildAgentWork(toolInvocations, turnWorking);

  // Where the turn went — searches, page visits, research — as a `WebSearch` trail with its
  // sources, and everything else it did as a `TaskList`. Both are driven by `revealed` from the
  // calls that have really arrived, never by their own demo ticker.
  //
  // Not in an agent's thread: there the conversation reads as any chat does, and what the agent did
  // along the way (its tools, its searches, how long it worked) is the agent's own business, not a
  // line in the thread.
  const showsWork = !bubbled;
  const webLog = webSearchLog(
    showsWork ? workInvocations : [],
    showsWork ? message.researchProgress : undefined,
    {
      t,
      faviconUrl,
    },
  );
  const taskInvocations = workInvocations.filter((call) => !isWebInvocation(call));
  const taskLog =
    !showsWork || taskInvocations.length === 0 || turnWorking
      ? null
      : taskListLog(taskInvocations, false, { t });
  const hasWorkLog =
    showsWork && (webLog.steps.length > 0 || (workInvocations.length > 0 && !turnWorking));

  const reading =
    readAloudState === 'loading' || readAloudState === 'playing' || readAloudState === 'paused';
  const readAloudAction: AiChatTurnAction | null =
    !text || readOnly
      ? null
      : {
          key: 'read-aloud',
          label: reading ? t('chat.stopReading') : t('chat.readAloud'),
          icon: reading ? RiStopFill : RiVolumeUpLine,
          active: reading,
          disabled: readAloudBlocked && !reading,
          onPress: () => actions.readAloud(message.id, text, storedIn),
        };
  const regenerateAction: AiChatTurnAction | null =
    onRegenerate === undefined || message.isStreaming || isLoading || readOnly
      ? null
      : {
          key: 'regenerate',
          label: t('chat.regenerate'),
          icon: RiRefreshLine,
          onPress: () => onRegenerate(message.id),
        };
  /** Under a reply, after Bloom's like / dislike / copy. */
  const replyActions = [readAloudAction, regenerateAction].filter(isPresent);
  const hasFeedback = !message.isStreaming && text.length > 0 && !readOnly;
  /** The long-press menu: everything the rows offer, likes included. */
  const likeAction: AiChatTurnAction = {
    key: 'like',
    label: t('chat.like'),
    icon: RiThumbUpLine,
    onPress: () => actions.vote(message.id, 'up', storedIn),
  };
  const dislikeAction: AiChatTurnAction = {
    key: 'dislike',
    label: t('chat.dislike'),
    icon: RiThumbDownLine,
    onPress: () => actions.vote(message.id, 'down', storedIn),
  };
  /** A shared conversation is read, not judged: a finished reply still offers its words. */
  const copyOnly = readOnly && !message.isStreaming ? copyAction : null;
  /** The long-press menu, and a bubble's "more" (where "react" is the emoji bar beside it). */
  const moreActions = hasFeedback
    ? [readAloudAction, copyAction, regenerateAction, likeAction, dislikeAction].filter(isPresent)
    : [copyOnly].filter(isPresent);
  const reactions = actions.reactionsOf(
    message.id,
    message.reactions,
    storedIn,
    message.reactionRevision,
  );
  const onReact =
    readOnly || message.isStreaming || text.length === 0
      ? undefined
      : (emoji: string) =>
          actions.react(message.id, emoji, message.reactions, storedIn, message.reactionRevision);
  const quote = actions.reply;
  const onReply =
    quote !== undefined && !readOnly && text.length > 0 ? () => quote(text) : undefined;

  const { openThought } = actions;
  const viewDetails = openThought && (() => openThought(message.id, 'steps'));
  /** A reply under a gemie's name is drawn from its first frame: its identity shows who is writing. */
  const showsContent =
    agent !== undefined ||
    text.length > 0 ||
    hasWorkLog ||
    agentWork !== null ||
    toolCards.length > 0 ||
    fileChanges.length > 0 ||
    rendered.length > 0 ||
    gemieConversations.length > 0 ||
    inlineCanvases.length > 0 ||
    (message.isStreaming === true && message.source === 'voice');
  /** Its avatar is the source of the flight into the header while it is answering, and the landing of a group's first one. */
  const agentLive = agent !== undefined && message.isStreaming === true;
  const agentAnchor = agent ? ANCHORS.reply(agent.id) : undefined;

  const replyBody =
    message.source === 'voice' ? (
      <Text style={bubbled ? styles.bubbledVoiceReply : styles.voiceReply}>
        {text}
        {message.isStreaming ? '▌' : ''}
      </Text>
    ) : (
      <ReplyMarkdown
        size={bubbled ? 'md' : 'lg'}
        content={text}
        toolInvocations={message.toolInvocations}
        researchSources={message.researchProgress?.sources}
        streaming={message.isStreaming === true}
      />
    );

  return (
    <>
      {/* Plan Preview — shown before tool execution */}
      {plan && (
        <MessageBlockBoundary>
          <PlanPreviewCard steps={plan.steps} />
        </MessageBlockBoundary>
      )}

      {/* The template's steps: Bloom's AgentProgress, driven by the tool calls as the runtime
          reports them. Web calls are left to the WebSearch trail inside the turn, which streams
          them itself. */}
      {taskInvocations.length === 0 || !turnWorking ? null : (
        <AgentProgress
          steps={taskInvocations.map((call) => getToolPillLabel(call.toolName, t))}
          completedCount={taskInvocations.filter((call) => call.state === 'result').length}
        />
      )}

      {/* `isStreaming` opens the block for VOICE only: a voice row shows its cursor before it has
          words, while a text turn's placeholder — stamped `isStreaming` too — is the thinking
          indicator's until its first token arrives. */}
      {showsContent && (
        <View style={styles.reply}>
          {agent && agentAnchor ? (
            <View style={styles.replyIdentity}>
              <AgentReplyIdentity
                character={agentCharacterOf(agent)}
                name={agent.name}
                thinking={agentLive && text.length === 0}
                workingKey={agent.id}
                avatarRef={agentLive && flights ? flights.anchor(agentAnchor) : undefined}
                avatarHidden={
                  agentLive && flights
                    ? flights.isLeaving(agentAnchor) || flights.isLanding(agentAnchor)
                    : false
                }
              />
            </View>
          ) : null}
          {/* Bloom's reply: its reveal and its own feedback row (like / dislike / copy), then read
              aloud and regenerate. Copy confirms only what the clipboard did. */}
          <TurnMenu actions={moreActions} label={t('chat.turnActions')}>
            <AiChatAssistantMessage
              animate={isNew}
              feedback={hasFeedback && !bubbled}
              feedbackProps={{
                onLike: () => actions.vote(message.id, 'up', storedIn),
                onDislike: () => actions.vote(message.id, 'down', storedIn),
                onCopy: () => actions.copy(text),
                actions: replyActions,
                labels: {
                  like: t('chat.like'),
                  dislike: t('chat.dislike'),
                  copy: t('chat.copy'),
                  copied: t('chat.copied'),
                },
              }}
            >
              {!showsWork || workInvocations.length === 0 || turnWorking ? null : (
                <TurnStatusLine
                  label={
                    workStartedAt !== null && workEndedAt !== null
                      ? t('thought.workedFor', {
                          elapsed: formatElapsed(workEndedAt - workStartedAt),
                        })
                      : t('thought.worked')
                  }
                  hint={t('thought.viewDetails')}
                  onPress={viewDetails}
                />
              )}
              {/* A turn that reasoned without tools: its reasoning, a press away. */}
              {!showsWork ||
              workInvocations.length > 0 ||
              !message.thinking ||
              turnWorking ? null : (
                <TurnStatusLine
                  label={t('thought.reasoning')}
                  hint={t('thought.viewDetails')}
                  onPress={viewDetails}
                />
              )}
              {agentWork === null ? null : (
                <MessageBlockBoundary>
                  <AgentWork work={agentWork} conversationId={conversationId} />
                </MessageBlockBoundary>
              )}
              {taskLog === null ? null : (
                <TaskList
                  tasks={taskLog.tasks}
                  revealed={taskLog.revealed}
                  collapseOnComplete="all"
                  working={false}
                />
              )}
              {webLog.steps.length === 0 ? null : (
                <WebSearch
                  steps={webLog.steps}
                  revealed={webLog.revealed}
                  working={turnWorking ? t('chat.working') : false}
                  labels={{ sources: t('chat.sources') }}
                />
              )}
              {rendered.map(({ key, node }) => (
                <MessageBlockBoundary key={key}>{node}</MessageBlockBoundary>
              ))}
              {inlineCanvases.map(({ key, canvas }) => (
                <MessageBlockBoundary key={key}>
                  <View style={styles.canvas} testID="shared-canvas">
                    <CanvasComponent component={{ id: key, ...canvas }} />
                  </View>
                </MessageBlockBoundary>
              ))}
              {/* Each card in its own boundary: `cardOf` checks the card's NAME, and its data is
                  cast unchecked. */}
              {toolCards.map(({ key, card }) => (
                <MessageBlockBoundary key={key}>
                  <ToolResultCard card={card} />
                </MessageBlockBoundary>
              ))}
              {fileChanges.length === 0 ? null : (
                <MessageBlockBoundary>
                  <FileChangesCard
                    changes={fileChanges}
                    checkpoint={
                      checkpoint === null || storedIn === undefined
                        ? undefined
                        : { ...checkpoint, conversationId: storedIn }
                    }
                  />
                </MessageBlockBoundary>
              )}
              {gemieConversations.map(({ key, conversation }) => (
                <MessageBlockBoundary key={key}>
                  <GemieConversationCard
                    call={conversation}
                    startedLive={message.isStreaming === true}
                  />
                </MessageBlockBoundary>
              ))}
              {questions.length === 0 ? null : (
                <MessageBlockBoundary>
                  <AskedQuestions questions={questions} />
                </MessageBlockBoundary>
              )}
              {agent && message.turnOutcome === 'failed' && text.length === 0 ? (
                <Text style={styles.muted}>{t('chat.agentFailed', { name: agent.name })}</Text>
              ) : null}
              {/* A requested run that ended with no answer: the app's words, never the run's. */}
              {agent && messageFailureOf(message.content) === 'task_unfinished' ? (
                <Text style={styles.muted}>{t('chat.taskUnfinished', { name: agent.name })}</Text>
              ) : null}
              {bubbled ? (
                // Only the words are the bubble: the work log and the cards stay above it, whole.
                // Its turn actions are the icons beside it, so Bloom's own row under it is off.
                <ChatBubble
                  side="reply"
                  reactions={reactions}
                  onReact={onReact}
                  menu={moreActions}
                  onReply={onReply}
                >
                  {replyBody}
                </ChatBubble>
              ) : (
                replyBody
              )}
              {/* Bloom's feedback row always votes, so a reader of a shared one gets copy alone. */}
              {bubbled || copyOnly === null ? null : (
                <View style={styles.copyOnly}>
                  <Button
                    iconOnly
                    size="sm"
                    appearance="plain"
                    tone="neutral"
                    leadingIcon={RiFileCopyLine}
                    accessibilityLabel={copyOnly.label}
                    onPress={copyOnly.onPress}
                  />
                </View>
              )}
            </AiChatAssistantMessage>
          </TurnMenu>
        </View>
      )}
    </>
  );
}

const useStyles = createTokenStyles((t) => ({
  // An outline takes no room, so marking a match moves nothing the reader is looking at.
  highlighted: {
    borderRadius: 16,
    outlineWidth: 2,
    outlineStyle: 'solid',
    outlineColor: t.primary,
    outlineOffset: 4,
  },
  question: { marginTop: 8, width: '100%', flexDirection: 'column', alignItems: 'flex-end' },
  reply: { width: '100%', flexDirection: 'column' },
  copyOnly: { alignSelf: 'flex-start' },
  replyIdentity: { marginBottom: 2 },
  canvas: { borderRadius: 16, borderWidth: 1, borderColor: t.border, padding: 16 },
  muted: { fontSize: 14, color: t.mutedForeground, lineHeight: 20 },
  voiceReply: { fontSize: 16, lineHeight: 28, color: t.foreground },
  bubbledVoiceReply: { fontSize: 14, lineHeight: 20, color: t.foreground },
}));
