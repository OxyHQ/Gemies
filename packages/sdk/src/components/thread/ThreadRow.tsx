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
import {
  memo,
  useCallback,
  type ReactNode,
  type ComponentRef,
  type Ref,
  useRef,
  useLayoutEffect,
} from 'react';
import { type LayoutChangeEvent, View } from 'react-native';
import Animated from 'react-native-reanimated';
import type { ReadAloudState } from '../../hooks/useReadAloud';
import type { Vote } from '../../hooks/useMessageVote';
import { type GemieParticipant, participantOf } from '../../lib/participants';
import { distinctGemieExchanges, gemieConversationOf } from '../../runtime/gemie-conversations';
import { GemieConversationCard, GemieConversationGroup } from './GemieConversationCard';
import { useBubbles } from '../../lib/bubbles';
import { ALIA_GEMIE_ID, canonicalGemieId } from '../../lib/alia-gemie';
import {
  getAttachmentsFromContent,
  messageText,
  questionParts,
  replyBubbleTexts,
} from '../../lib/content-utils';
import { replyPreview, replySenderName } from '../../lib/message-reply';
import type { MessageReply } from '../../runtime/types';
import { chatMediaParts, chatMediaText } from '../../runtime/message-media';
import { TurnRichMedia, type PollVote } from './TurnRichMedia';
import { TurnAttachments } from './TurnAttachments';
import type { LinkPreviewMessageProps } from '@oxy.so/bloom/message-media';
import { ChatLinkCard } from './ChatLinkCard';
import { TurnDiffComments } from './TurnDiffComments';
import { ANCHORS, useGemieFlights } from '../../lib/flights';
import { useLabels } from '../../lib/labels';
import { standaloneLink } from '../../lib/standalone-link';
import { canvasResultOf } from '../../lib/canvas-result';
import { askedQuestions, isQuestionInvocation } from '../../lib/questions';
import { parseCatalogueTool, useToolRenderers } from '../../lib/tool-renderers';
import { isWebInvocation, taskListLog, webSearchLog } from '../../lib/work-log';
import { type GemieRuntimeHost, useGemieRuntime } from '../../runtime/config';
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
import { MessageRail, ThreadCarousel } from './ThreadCarousel';
import { threadReadingColumn } from './thread-reading-layout';
import { ChatBubble } from './ChatBubble';
import { MessageBubbleGroup } from './MessageBubbleGroup';
import { GemieBubbleArrival } from './GemieBubbleArrival';
import { useMessageSelectionContext } from './message-selection-context';
import { TurnMenu } from './TurnMenu';
import { TurnStatusLine } from './TurnStatusLine';
import { createTokenStyles } from '@oxy.so/bloom/theme';

/**
 * What a row can do, built once by the thread so every memoised row sees the same object: the
 * thread re-renders per streamed token, and a function made per row would re-render them all.
 */
export interface ThreadActions {
  onVotePoll?: PollVote;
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
  reply?: (target: MessageReply, text: string) => void;
  openReply?: (target: MessageReply) => void;
  openDirectChat?: GemieRuntimeHost['openDirectChat'];
  /** A host's legacy text-only composer can quote local words before a message has been saved. */
  textOnlyReply?: boolean;
  /** A thread read by somebody it was shared with: words to copy, nothing to vote on or play. */
  readOnly?: boolean;
}

export interface ThreadRowProps {
  message: Message;
  /** Media associated with this turn’s last bubble. */
  messageMedia?: ReactNode;
  messageRail?: ReactNode;
  /** Metadata for a link shared with a Gemie, when supplied by the host. */
  linkPreview?: Pick<
    LinkPreviewMessageProps,
    'url' | 'title' | 'siteName' | 'description' | 'image'
  >;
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
  /** False for messages from an earlier conversation in a Gemie's history. */
  canReply?: boolean;
  canOpenReply?: boolean;
  continuesAuthor?: boolean;
  /** Turns already presented by this conversation, including when its history window moves. */
  presentedArrivals?: Set<string>;
  targetRef?: Ref<ComponentRef<typeof View>>;
  targetSegment?: number;
  highlightTarget?: boolean;
  /** This reply's read-aloud, as a primitive so only its own row re-renders. */
  readAloudState: ReadAloudState;
  /** A call or a dictation holds the audio. */
  readAloudBlocked: boolean;
  /** Given only to the one reply that may be regenerated. */
  onRegenerate?: (assistantMessageId: string) => void;
  /** Given only to a question that may be edited. */
  onStartEdit?: (userMessageId: string) => void;
  /** Author of unlabelled replies in a one-to-one chat. Groups use each message's author. */
  defaultAuthor?: GemieParticipant;
  /** The turn's timing for its work summary, as epoch ms, or `null` for a turn the server has not stamped. */
  workStartedAt: number | null;
  workEndedAt: number | null;
}

/** The person owns every outgoing turn, including in groups. Incoming turns identify their Gemie. */
export function continuesMessageAuthor(
  previous: Message | undefined,
  current: Message,
  defaultAuthor?: GemieParticipant,
): boolean {
  if (current.role === 'user') return previous?.role === 'user';
  if (
    previous?.role !== 'assistant' ||
    current.role !== 'assistant' ||
    current.plan ||
    current.toolInvocations?.length ||
    previous.toolInvocations?.some((call) => gemieConversationOf(call) !== null)
  )
    return false;
  const priorAuthor = previous.agentInfo?.id ?? defaultAuthor?.id;
  return (
    priorAuthor !== undefined &&
    priorAuthor === (current.agentInfo?.id ?? defaultAuthor?.id) &&
    messageText(previous).trim().length > 0
  );
}

const quoteExcerpt = (text: string): string =>
  Array.from(text.trim().replace(/\s+/gu, ' ').slice(0, 480)).slice(0, 240).join('');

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
  messageMedia,
  messageRail,
  linkPreview: suppliedLink,
  isNew,
  isLastReply,
  isLoading,
  conversationId,
  onLayout,
  registerRow,
  highlighted = false,
  actions,
  canReply = true,
  canOpenReply = true,
  continuesAuthor = false,
  presentedArrivals,
  targetRef,
  targetSegment,
  highlightTarget,
  readAloudState,
  readAloudBlocked,
  onRegenerate,
  onStartEdit,
  defaultAuthor,
  workStartedAt,
  workEndedAt,
}: ThreadRowProps) {
  const styles = useStyles();
  const { t } = useLabels();
  const isReply = message.role === 'assistant';
  const question = isReply ? null : questionParts(message);
  const text = question === null ? messageText(message) : question.text;
  const diffComments = question?.diffComments ?? [];
  const attachments = isReply ? [] : getAttachmentsFromContent(message.content);
  const parts = chatMediaParts(message.content);
  const cardText = parts.map(chatMediaText).join('\n');
  const copyText = [text, cardText].filter(Boolean).join('\n');
  const attached = attachments.length > 0 || parts.length > 0;
  const storedIn = message.unsaved === true ? undefined : conversationId;
  const hasText = text.length > 0;
  const storedAndWritable = !actions.readOnly && storedIn !== undefined && !message.isStreaming;
  const reply =
    !actions.readOnly && (actions.textOnlyReply || (canReply && storedAndWritable))
      ? actions.reply
      : undefined;
  const reactions = actions.reactionsOf(
    message.id,
    message.reactions,
    storedIn,
    message.reactionRevision,
  );
  const onReact =
    storedAndWritable && (hasText || attached)
      ? (emoji: string) =>
          actions.react(message.id, emoji, message.reactions, storedIn, message.reactionRevision)
      : undefined;
  const rowRef = useCallback(
    (view: RowView | null) => registerRow?.(message.id, view),
    [registerRow, message.id],
  );
  const rowStyle = highlighted ? styles.highlighted : undefined;

  const copyAction: AiChatTurnAction | null = copyText
    ? {
        key: 'copy',
        label: t('chat.copy'),
        icon: RiFileCopyLine,
        onPress: () => void actions.copy(copyText),
      }
    : null;

  const bubbles = useBubbles();
  const linkedAddress =
    bubbles && !message.isStreaming && !attached && !suppliedLink
      ? standaloneLink(text)
      : undefined;
  const linkPreview = suppliedLink ?? linkedAddress;
  const selection = useMessageSelectionContext();
  const firstAttachment = attachments[0];
  const quoteText =
    text.trim() ||
    cardText ||
    (firstAttachment?.type === 'file'
      ? firstAttachment.filename === firstAttachment.fileId
        ? t('chat.attachment.file')
        : firstAttachment.filename
      : firstAttachment
        ? t('chat.attachment.photo')
        : '');
  const onQuestionReply =
    reply && quoteText && message.role === 'user'
      ? () =>
          reply(
            {
              messageId: message.id,
              role: 'user',
              text: quoteExcerpt(quoteText),
            },
            quoteText,
          )
      : undefined;
  const original = message.replyTo;

  if (!isReply) {
    const editAction: AiChatTurnAction | null =
      onStartEdit === undefined || (parts.length > 0 && !hasText)
        ? null
        : {
            key: 'edit',
            label: t('chat.edit'),
            icon: RiEditLine,
            onPress: () => onStartEdit(message.id),
          };
    const questionActions = [copyAction, editAction].filter(isPresent);
    return (
      <Animated.View
        style={[threadReadingColumn, rowStyle]}
        onLayout={onLayout}
        ref={rowRef}
        collapsable={false}
      >
        {text.length === 0 && !attached && !messageMedia && diffComments.length === 0 ? null : (
          // Bloom's user turn, with the breathing room above it the thread has always had.
          <View
            ref={bubbles ? undefined : targetRef}
            collapsable={targetRef && !bubbles ? false : undefined}
            style={[styles.question, !bubbles && styles.plainQuestion]}
          >
            <TurnMenu
              actions={bubbles && selection ? [] : questionActions}
              label={t('chat.turnActions')}
            >
              {bubbles ? (
                // An agent's thread: the person's turn is a bubble in the theme's primary, never Bloom's
                // larger default.
                <ChatBubble
                  side="user"
                  continuesAuthor={continuesAuthor}
                  media={messageMedia}
                  selectionPart={
                    !message.isStreaming
                      ? { messageId: message.id, index: 0, text: copyText }
                      : undefined
                  }
                  plainText={attached || linkPreview || diffComments.length > 0 ? undefined : text}
                  menu={questionActions}
                  onReply={onQuestionReply}
                  bubbleRef={targetRef}
                  highlightTarget={highlightTarget}
                  replyTo={
                    original
                      ? {
                          senderName: replySenderName(original, t, defaultAuthor?.name),
                          preview: replyPreview(original, t),
                        }
                      : undefined
                  }
                  onPressReply={
                    original && canOpenReply && actions.openReply
                      ? () => actions.openReply?.(original)
                      : undefined
                  }
                  reactions={reactions}
                  onReact={onReact}
                >
                  {(foreground) => (
                    <>
                      {parts.length ? (
                        <TurnRichMedia
                          parts={parts}
                          tone="outgoing"
                          onColor={foreground}
                          messageId={message.id}
                          conversationId={storedIn}
                          onVote={storedAndWritable ? actions.onVotePoll : undefined}
                        />
                      ) : null}
                      <TurnAttachments
                        content={message.content}
                        tone="outgoing"
                        onColor={foreground}
                      />
                      <TurnDiffComments comments={diffComments} color={foreground} />
                      {text.length > 0 && !linkedAddress ? (
                        <Text
                          fitLines
                          variant="body-regular"
                          selectable
                          style={{ color: foreground }}
                        >
                          {text}
                        </Text>
                      ) : null}
                      {linkPreview ? (
                        <ChatLinkCard
                          {...linkPreview}
                          tone="outgoing"
                          onColor={foreground}
                          style={linkedAddress ? undefined : styles.linkPreview}
                        />
                      ) : null}
                    </>
                  )}
                </ChatBubble>
              ) : (
                <AiChatUserMessage animate={isNew} actions={questionActions}>
                  {/* Bloom's user turn sits on a neutral surface, not the accent. */}
                  {parts.length ? <TurnRichMedia parts={parts} tone="incoming" /> : null}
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
        linkPreview={linkPreview}
        addressOnly={!!linkedAddress}
        parts={parts}
        message={message}
        messageMedia={messageMedia}
        messageRail={messageRail}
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
        defaultAuthor={defaultAuthor}
        continuesAuthor={continuesAuthor}
        presentedArrivals={presentedArrivals}
        quote={reply}
        reactions={reactions}
        onReact={onReact}
        targetRef={targetRef}
        targetSegment={targetSegment}
        highlightTarget={highlightTarget}
        workStartedAt={workStartedAt}
        workEndedAt={workEndedAt}
      />
    </Animated.View>
  );
});

interface ReplyTurnProps {
  linkPreview?: ThreadRowProps['linkPreview'];
  addressOnly?: boolean;
  parts: ReturnType<typeof chatMediaParts>;
  message: Message;
  messageMedia?: ReactNode;
  messageRail?: ReactNode;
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
  defaultAuthor?: GemieParticipant;
  continuesAuthor: boolean;
  presentedArrivals?: Set<string>;
  quote?: ThreadActions['reply'];
  reactions: readonly string[];
  onReact?: (emoji: string) => void;
  targetRef?: Ref<ComponentRef<typeof View>>;
  targetSegment?: number;
  highlightTarget?: boolean;
  workStartedAt: number | null;
  workEndedAt: number | null;
}

function ReplyTurn({
  linkPreview,
  addressOnly,
  parts,
  message,
  messageMedia,
  messageRail,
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
  defaultAuthor,
  continuesAuthor,
  presentedArrivals,
  quote,
  reactions,
  onReact,
  targetRef,
  targetSegment = 0,
  highlightTarget,
  workStartedAt,
  workEndedAt,
}: ReplyTurnProps) {
  const styles = useStyles();
  const { t } = useLabels();
  const { faviconUrl, openDirectChat: hostOpenDirectChat } = useGemieRuntime().host;
  const renderers = useToolRenderers();
  const flights = useGemieFlights();
  const toolInvocations = message.toolInvocations ?? [];
  const plan = message.plan;
  const agent = message.agentInfo;
  const { readOnly = false } = actions;
  const selection = useMessageSelectionContext();
  /** In an agent's thread every reply is a bubble, and so is any reply under another gemie's name. */
  const bubbled = useBubbles() || agent !== undefined;
  const author = agent === undefined ? defaultAuthor : participantOf(agent);
  const openDirectChat = actions.openDirectChat ?? hostOpenDirectChat;
  const openAuthor =
    !selection?.parts.size &&
    author &&
    canonicalGemieId(author.id) !== ALIA_GEMIE_ID &&
    openDirectChat
      ? () => openDirectChat({ id: author.id, handle: author.handle })
      : undefined;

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
  const exchanges = distinctGemieExchanges(
    gemieConversations.map(({ conversation }) => conversation),
  );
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
  const copyOnly = (readOnly || parts.length > 0) && !message.isStreaming ? copyAction : null;
  /** The long-press menu, and a bubble's "more" (where "react" is the emoji bar beside it). */
  const moreActions = hasFeedback
    ? [readAloudAction, copyAction, regenerateAction, likeAction, dislikeAction].filter(isPresent)
    : [copyOnly].filter(isPresent);
  const { openThought } = actions;
  const viewDetails = openThought && (() => openThought(message.id, 'steps'));
  /** A reply under a gemie's name is drawn from its first frame: its identity shows who is writing. */
  const showsContent =
    parts.length > 0 ||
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
  const replyIdentity =
    author && !continuesAuthor ? (
      <View style={styles.replyIdentity}>
        <AgentReplyIdentity
          character={author.character}
          name={author.name}
          onPress={openAuthor}
          pressLabel={openAuthor ? t('chat.openDirectChatWith', { name: author.name }) : undefined}
          thinking={message.isStreaming === true && text.length === 0}
          workingKey={author.id}
          avatarRef={agentLive && agentAnchor && flights ? flights.anchor(agentAnchor) : undefined}
          avatarHidden={
            agentLive && agentAnchor && flights
              ? flights.isLeaving(agentAnchor) || flights.isLanding(agentAnchor)
              : false
          }
        />
      </View>
    ) : null;

  const isGemieReply =
    bubbled && (author === undefined || canonicalGemieId(author.id) !== ALIA_GEMIE_ID);
  const groupedCards = isGemieReply && toolCards.length > 1;
  const deliverBubbles = isGemieReply && message.source !== 'voice';
  const composing = message.isStreaming === true && !message.turnOutcome;
  const cardText = parts.map(chatMediaText).join('\n');
  const richBody =
    parts.length || linkPreview ? (
      <>
        {parts.length ? (
          <TurnRichMedia
            parts={parts}
            tone="incoming"
            messageId={message.id}
            conversationId={storedIn}
            onVote={!actions.readOnly && storedIn ? actions.onVotePoll : undefined}
          />
        ) : null}
        {linkPreview ? (
          <ChatLinkCard
            {...linkPreview}
            tone="incoming"
            style={addressOnly ? undefined : styles.linkPreview}
          />
        ) : null}
      </>
    ) : null;
  const bubbleTexts =
    deliverBubbles && (text.trim() || !richBody) ? replyBubbleTexts(text, composing) : [text];
  const lastBubble = bubbleTexts.at(-1);
  // A push may deliver the whole turn at once, with no streaming placeholder. Only a new
  // arrival gets that entrance. Revisiting it in the scroll window starts with everything visible.
  const fresh = isNew && !presentedArrivals?.has(message.id);
  const displayed = useRef({
    count: fresh ? 0 : bubbleTexts.length,
    composing: fresh || composing,
  });
  const firstArrival =
    deliverBubbles && (composing || displayed.current.composing)
      ? displayed.current.count
      : bubbleTexts.length;
  useLayoutEffect(() => {
    if (deliverBubbles && isNew) presentedArrivals?.add(message.id);
    displayed.current = { count: bubbleTexts.length, composing };
  }, [bubbleTexts.length, composing, deliverBubbles, isNew, message.id, presentedArrivals]);
  const showIdentity = bubbleTexts.length > 0 || (agentLive && flights !== null);
  const replyBody = (body: string, streaming: boolean) =>
    message.source === 'voice' ? (
      <Text
        fitLines={bubbled && !streaming}
        style={bubbled ? styles.bubbledVoiceReply : styles.voiceReply}
      >
        {body}
        {streaming ? '▌' : ''}
      </Text>
    ) : (
      <ReplyMarkdown
        size={bubbled ? 'md' : 'lg'}
        content={body}
        toolInvocations={message.toolInvocations}
        researchSources={message.researchProgress?.sources}
        streaming={streaming}
      />
    );

  return (
    <>
      <View style={threadReadingColumn}>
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
            {/* Bloom's reply: its reveal and its own feedback row (like / dislike / copy), then read
              aloud and regenerate. Copy confirms only what the clipboard did. */}
            <TurnMenu
              actions={bubbled && selection ? [] : moreActions}
              label={t('chat.turnActions')}
            >
              <AiChatAssistantMessage
                animate={isNew && !deliverBubbles}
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
                {groupedCards
                  ? null
                  : toolCards.map(({ key, card }) => (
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
                  <View style={showIdentity && !continuesAuthor && styles.replyMessage}>
                    {showIdentity ? replyIdentity : null}
                    {bubbleTexts.length > 0 ? (
                      <MessageBubbleGroup messageId={message.id} count={bubbleTexts.length}>
                        {(index) => {
                          const body = bubbleTexts[index];
                          const last = index === bubbleTexts.length - 1;
                          const key = `${message.id}-bubble-${index}`;
                          const visibleText = [body, last ? cardText : '']
                            .filter(Boolean)
                            .join('\n');
                          const bubble = (
                            <ChatBubble
                              key={key}
                              side="reply"
                              media={last ? messageMedia : undefined}
                              selectionPart={
                                !composing && (visibleText || messageMedia)
                                  ? { messageId: message.id, index, text: visibleText }
                                  : undefined
                              }
                              plainText={deliverBubbles && !richBody ? body : undefined}
                              reactions={last ? reactions : undefined}
                              onReact={last ? onReact : undefined}
                              menu={last ? moreActions : undefined}
                              onReply={
                                quote && visibleText
                                  ? () =>
                                      quote(
                                        {
                                          messageId: message.id,
                                          role: 'assistant',
                                          ...(bubbleTexts.length > 1
                                            ? { segmentIndex: index }
                                            : {}),
                                          ...(author?.name ? { authorName: author.name } : {}),
                                          text: quoteExcerpt(visibleText),
                                        },
                                        visibleText,
                                      )
                                  : undefined
                              }
                              continuesAuthor={index > 0 || continuesAuthor}
                              followsAuthor
                              bubbleRef={targetSegment === index ? targetRef : undefined}
                              highlightTarget={targetSegment === index && highlightTarget}
                            >
                              {body && !addressOnly
                                ? replyBody(body, last && composing && !deliverBubbles)
                                : null}
                              {last ? richBody : null}
                            </ChatBubble>
                          );
                          return deliverBubbles ? (
                            <GemieBubbleArrival
                              key={key}
                              testID={`gemie-bubble-arrival-${message.id}-${index}`}
                              order={index - firstArrival}
                            >
                              {bubble}
                            </GemieBubbleArrival>
                          ) : (
                            bubble
                          );
                        }}
                      </MessageBubbleGroup>
                    ) : null}
                  </View>
                ) : (
                  <>
                    {replyBody(text.replaceAll('\u2029', '\n\n'), message.isStreaming === true)}
                    {richBody}
                  </>
                )}
                {exchanges.length > 0 ? (
                  <MessageBlockBoundary>
                    {exchanges.length === 1 ? (
                      <GemieConversationCard call={exchanges[0]!} />
                    ) : (
                      <GemieConversationGroup calls={exchanges} />
                    )}
                  </MessageBlockBoundary>
                ) : null}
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
      </View>
      {messageRail || groupedCards ? (
        <MessageRail
          part={
            lastBubble !== undefined && !composing
              ? {
                  messageId: message.id,
                  index: bubbleTexts.length - 1,
                  text: lastBubble,
                }
              : undefined
          }
        >
          {messageRail}
          {groupedCards ? (
            <ThreadCarousel
              accessibilityLabel={t('chat.bloom.resultCount', { count: toolCards.length })}
              cardWidth={320}
              slides={toolCards.map(({ key, card }) => ({
                key,
                content: (
                  <MessageBlockBoundary>
                    <ToolResultCard card={card} />
                  </MessageBlockBoundary>
                ),
              }))}
            />
          ) : null}
        </MessageRail>
      ) : null}
    </>
  );
}

const useStyles = createTokenStyles((t) => ({
  question: { width: '100%', flexDirection: 'column', alignItems: 'flex-end' },
  linkPreview: { marginTop: 6 },
  plainQuestion: { marginTop: 8 },
  reply: { width: '100%', flexDirection: 'column' },
  replyMessage: { marginTop: 16 },
  replyIdentity: { alignSelf: 'flex-start' },
  // An outline takes no room, so marking a match moves nothing the reader is looking at.
  highlighted: {
    borderRadius: 16,
    outlineWidth: 2,
    outlineStyle: 'solid',
    outlineColor: t.primary,
    outlineOffset: 4,
  },
  copyOnly: { alignSelf: 'flex-start' },
  canvas: { borderRadius: 16, borderWidth: 1, borderColor: t.border, padding: 16 },
  muted: { fontSize: 14, color: t.mutedForeground, lineHeight: 20 },
  voiceReply: { fontSize: 16, lineHeight: 28, color: t.foreground },
  bubbledVoiceReply: { fontSize: 14, lineHeight: 20, color: t.foreground },
}));
