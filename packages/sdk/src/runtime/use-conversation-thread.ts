import { toast } from '@oxy.so/bloom/toast';
import { useOxy } from '@oxy.so/services/ui/client';
import { useStore, withStore } from '@oxy.so/bloom-data';
import { useCallback, useEffect, useId, useLayoutEffect, useMemo, useRef } from 'react';
import { useGemieActivityStore } from '../lib/activity-store';
import { turnActivityState } from '../lib/turn-state';
import { useLabels } from '../lib/labels';
import { isChatMessageMedia, pollDefinition } from './message-media';
import type { ChatMessageMedia } from './types';
import { getTextFromContent } from '../lib/content-utils';
import type { GemieAttachment } from '../types';
import { buildMessageContent } from './attachment-utils';
import type { GemieHostTools } from './host-tools';
import { useDocumentUpload } from './oxy-files';
import { useGemieRuntime } from './config';
import { type DraftEdit, releaseAttachments, useComposerDraftStore } from './composer-draft-store';
import { useConversationStore } from './conversation-store';
import { splitTurnText } from './thread/diff-comments';
import {
  useClearConversation,
  useConversation,
  useCreateConversation,
  useDeleteConversation,
  useMarkConversationRead,
} from './conversations';
import {
  bumpConversation,
  ConversationNotFoundError,
  forgetConversation,
  mergeMessages,
} from './data/conversations';
import { reportDroppedAttachments, useStartConversation } from './use-start-conversation';
import { createRoomLedger } from './room-events';
import { applyMessageReaction, type MessageReactionSnapshot } from './message-reactions';
import { useConversationStream } from './use-conversation-stream';
import { useRoomEvents } from './use-room-events';
import { useGemieRealtime } from '../realtime/react';
import type { RealtimeData } from '../realtime/contract';
import { normalizeConversationMessages } from './message-history';
import type { Message, SendOptions } from './types';
import {
  claimOutgoing,
  clearOutgoing,
  enqueueOutgoing,
  moveOutgoing,
  NO_OUTGOING,
  outgoingAddress,
  removeOutgoing,
  updateOutgoing,
  useGemieOutbox,
  useOutgoingTimeline,
} from './gemie-outbox';

export interface UseConversationThreadOptions {
  conversationId?: string;
  replyLayout?: 'bubbles';
  /** Messaging conversations accept follow-up turns while a reply is streaming. */
  queueMessages?: boolean;
  ephemeral?: boolean;
  groupIds?: readonly string[];
  /** The power level (or device model) every turn is sent with. */
  model?: string;
  agentId?: string;
  /** What the host app is; see `useConversationStream`. */
  clientContext?: string;
  /** The UI effects the host performs; see `useConversationStream`. */
  hostTools?: GemieHostTools;
}

type MessageContent = Message['content'];

/**
 * What an edit sends in place of the original user turn.
 *
 * A STRING is the composer's edit: it replaces the text of the turn and keeps
 * every non-text part (`image_url`, files) the turn already carried, because
 * the composer only ever shows the text for editing and a person rewording a
 * question about a picture has not asked for the picture to go. A full parts
 * ARRAY is sent verbatim — that is how regenerate replays a turn unchanged, and
 * how a caller that has deliberately removed an attachment says so.
 */
export type EditedContent = string | MessageContent;

/**
 * Merge an edit into the original turn's content, per the `EditedContent` rule.
 * The replacement text lands where the original's first text part was, so a
 * turn built as `[text, image]` stays `[text, image]` rather than reordering
 * the picture ahead of the question; an original with no text part (image-only)
 * gets the new text appended after its attachments.
 */
export function mergeEditedContent(
  original: MessageContent | undefined,
  edit: EditedContent,
): MessageContent {
  if (typeof edit !== 'string') return edit;
  if (!Array.isArray(original)) return edit;
  const attachments = original.filter((part) => part.type !== 'text');
  if (attachments.length === 0) return edit;
  if (!edit.trim()) return attachments;
  const textPart = { type: 'text', text: edit };
  const firstTextIndex = original.findIndex((part) => part.type === 'text');
  if (firstTextIndex < 0) return [...attachments, textPart];
  const before = original.slice(0, firstTextIndex).filter((part) => part.type !== 'text');
  const after = original.slice(firstTextIndex + 1).filter((part) => part.type !== 'text');
  return [...before, textPart, ...after];
}

/** True when there is nothing to send: no text and no attachment part. */
function isEmptyContent(content: MessageContent | undefined): boolean {
  if (content === undefined || content === null) return true;
  if (typeof content === 'string') return !content.trim();
  return content.length === 0;
}

/** Whether the screen is in front of the person: a hidden browser tab is not; a mounted native screen is. */
function inFront(): boolean {
  return typeof document === 'undefined' || document.visibilityState !== 'hidden';
}

// Read synchronously so two quick taps cannot both get ahead of the stream's loading render.
const hasPendingCard = (key: string) =>
  useGemieOutbox
    .getState()
    .lanes.get(key)
    ?.some((turn) => turn.state !== 'failed') === true;

const EMPTY_TRANSCRIPT: Message[] = [];

export function useConversationThread({
  conversationId,
  replyLayout,
  queueMessages = false,
  ephemeral = false,
  groupIds,
  model,
  agentId,
  clientContext,
  hostTools,
}: UseConversationThreadOptions = {}) {
  const store = useStore();
  const labels = useLabels();
  const { host } = useGemieRuntime();
  const { user } = useOxy();
  const bindDraftAccount = useComposerDraftStore((state) => state.bindAccount);
  // The drafts are this account's: a different person starts with none.
  useEffect(() => bindDraftAccount(user?.id ?? null), [bindDraftAccount, user?.id]);
  const hasSentPendingMessage = useRef(false);
  const lastConversationId = useRef<string | null>(null);
  const wasLoadingRef = useRef(false);

  const pendingInitialMessage = useConversationStore((state) => state.pendingInitialMessage);
  // A rewritten thread (an edit or a regenerate on another device) is read again and replaces
  // the screen's, unless a turn of this device is writing it now.
  const loadingRef = useRef(false);
  const {
    value: conversation,
    error: conversationQueryError,
    isLoading: conversationQueryLoading,
    isFetching: conversationFetching,
  } = useConversation(conversationId || undefined, {
    onReload: (fresh) => {
      if (!loadingRef.current) setMessages(fresh.messages ?? []);
    },
  });
  const { run: createConversation } = useCreateConversation();
  const { run: deleteConversation } = useDeleteConversation();
  const { run: clearMessages } = useClearConversation();

  // A missing row is not a transient loading failure and the URL cannot become
  // useful by staying open. Drop it from the account's store (its record and every
  // list) and return to a valid composer; its read is never retried, so this happens once.
  useEffect(() => {
    if (!(conversationQueryError instanceof ConversationNotFoundError)) return;
    withStore(store, () => forgetConversation(conversationQueryError.conversationId));
    host.closeConversation?.();
  }, [conversationQueryError, store, host]);

  // One per open conversation: which speaking turn each message draws (the request's and the room's).
  // biome-ignore lint/correctness/useExhaustiveDependencies: a new conversation is a new ledger
  const room = useMemo(() => createRoomLedger(), [conversationId]);

  /**
   * Turns go to `/v1/chat/completions`, the Gemies product API: the same handler `/alia/chat` mounts,
   * on the one surface that answers a browser from any Oxy app's origin (see `routes.ts`).
   */
  const {
    messages,
    append,
    isLoading,
    composerPhase,
    error,
    clearError,
    setMessages,
    stop,
    detach,
    suggestedNewConversation,
    dismissSuggestedNewConversation,
    agentRun,
    approvals,
    settleApproval,
    failedTurn,
    retryFailedTurn: retry,
    clearFailedTurn,
    turnOptionsOf,
  } = useConversationStream({
    conversationId,
    replyLayout,
    model,
    agentId,
    clientContext,
    hostTools,
    room,
  });
  // A group's members keep talking after the request: their room's events join the thread.
  useRoomEvents(conversationId, room, setMessages, () => {
    // While HTTP owns the turn its typed failure supplies the error card. Later
    // selector failures have no agent bubble or matching client message ID.
    if (!isLoading && failedTurn === null) toast.error(labels.sendFailed);
  });
  const applyReaction = useCallback(
    (update: MessageReactionSnapshot) => {
      if (update.conversationId === conversationId) {
        setMessages((previous) => applyMessageReaction(previous, update));
      }
    },
    [conversationId, setMessages],
  );
  const upload = useDocumentUpload();

  const localThread = useId();
  const provisionalDestination = useRef<string | null>(null);
  const recipient = groupIds?.length ? JSON.stringify([...groupIds].sort()) : agentId;
  const outboxKey = outgoingAddress(
    user?.id ?? null,
    conversationId,
    recipient,
    ephemeral && !conversationId ? localThread : undefined,
  );
  // A card uses the same reliable delivery lane in either conversation. Only messaging
  // conversations accept another turn before its predecessor has finished.
  const outgoing = useGemieOutbox((state) => state.lanes.get(outboxKey) ?? NO_OUTGOING);
  const head = outgoing[0];
  const owner = useRef<string | null>(null);
  const stoppedOutgoing = useRef<string | undefined>(undefined);
  useLayoutEffect(() => {
    owner.current = outboxKey;
    return () => {
      owner.current = null;
      provisionalDestination.current = null;
      if (ephemeral && !conversationId) clearOutgoing(outboxKey);
    };
  }, [outboxKey, conversationId, ephemeral]);

  // Pending messages are projected into the visible timeline. They stay out of the active
  // request's private history and its token buffer until the previous turn has finished.
  // A route can reuse a mounted conversation. Read only the destination's cached rows
  // until its stream adopts them, so the first commit already has the right transcript.
  const openingConversation = !!conversationId && lastConversationId.current !== conversationId;
  const heldMessages = conversation?.messages;
  const adoptHistory = openingConversation || (messages.length === 0 && !!heldMessages?.length);
  const openingHistory = useMemo(() => {
    if (!conversationId || !adoptHistory || !heldMessages) return undefined;
    if (heldMessages.every((row) => row?.role && row.content !== undefined && row.id)) {
      return heldMessages;
    }
    return heldMessages
      .filter((row) => row?.role && row.content !== undefined)
      .map((row, index) => (row.id ? row : { ...row, id: `db-${conversationId}-${index}` }));
  }, [adoptHistory, conversationId, heldMessages]);
  const transcriptMessages =
    openingHistory ??
    (openingConversation && lastConversationId.current !== null ? EMPTY_TRANSCRIPT : messages);
  const visibleMessages = useOutgoingTimeline(outboxKey, transcriptMessages, outgoing);

  // The turn's lifecycle, published for every "Ask Alia" button (`useGemieActivity`).
  const activitySource = useId();
  const activity = turnActivityState(messages, isLoading);
  useEffect(() => {
    const { setLocal } = useGemieActivityStore.getState();
    setLocal(activitySource, activity);
    return () => setLocal(activitySource, 'idle');
  }, [activitySource, activity]);

  // Expose streaming state globally so sidebar can show a spinner
  const setStreamingConversationId = useConversationStore((s) => s.setStreamingConversationId);
  useEffect(() => {
    setStreamingConversationId(isLoading && conversationId ? conversationId : null);
    return () => {
      if (useConversationStore.getState().streamingConversationId === conversationId) {
        setStreamingConversationId(null);
      }
    };
  }, [isLoading, conversationId, setStreamingConversationId]);

  // The sidebar row moves as soon as the person sends — WhatsApp's own row jumps on send — and
  // the server's `conversation` event replaces this guess with what it stored. No refetch: the
  // turn's saved row, its title and the other devices' copies all arrive as events.
  const lastUserText = useMemo(() => {
    for (let i = messages.length - 1; i >= 0; i--) {
      const message = messages[i];
      // The sidebar row reads the person's words, not the blocks of their diff comments.
      if (message?.role === 'user') {
        return splitTurnText(getTextFromContent(message.content)).text;
      }
    }
    return '';
  }, [messages]);
  useEffect(() => {
    if (wasLoadingRef.current === isLoading) return;
    wasLoadingRef.current = isLoading;
    if (isLoading && conversationId) {
      withStore(store, () => bumpConversation(conversationId, lastUserText));
    }
  }, [isLoading, conversationId, store, lastUserText]);

  // Sync chatId and load messages when conversation changes or when
  // seeded cache data upgrades to full data (messages go from empty to populated).
  useLayoutEffect(() => {
    if (!conversationId) return;
    const isNewConversation = lastConversationId.current !== conversationId;
    // A reused screen must retire the previous conversation before painting,
    // even when the new one's first history read is still pending.
    if (
      conversationQueryLoading &&
      !openingHistory &&
      (!isNewConversation || lastConversationId.current === null)
    )
      return;
    if (!isNewConversation && !openingHistory?.length) return;

    if (isNewConversation) {
      lastConversationId.current = conversationId;
      hasSentPendingMessage.current = false;
    }
    setMessages(openingHistory ?? []);
  }, [conversationId, conversationQueryLoading, openingHistory, setMessages]);

  // What this conversation gained elsewhere — a gemie writing on its own, a group member, another
  // device — arrives as the `conversation` event: merged by id, so the copy this device drew under
  // the same id is replaced, never doubled.
  const realtime = useGemieRealtime();
  const markRead = useMarkConversationRead();
  // Opening a conversation with something unread reads it.
  const openUnread = (conversation?.unreadCount ?? 0) > 0;
  useEffect(() => {
    if (conversationId && openUnread) markRead(conversationId);
  }, [conversationId, openUnread, markRead]);
  loadingRef.current = isLoading;
  useEffect(() => {
    if (!conversationId || !realtime) return;
    return realtime.on('conversation', (frame) => {
      const data = frame.data as RealtimeData['conversation'];
      if (data.conversation.id !== conversationId) return;
      // Open and in front of the person: what arrived is read (every surface's badge clears).
      if (data.conversation.unreadCount > 0 && inFront()) markRead(conversationId);
      if (data.appended?.length) {
        const incoming = normalizeConversationMessages(data.appended);
        setMessages((prev) => mergeMessages(prev, incoming));
      }
    });
  }, [conversationId, realtime, setMessages, markRead]);

  // Send pending initial message for new conversations
  useEffect(() => {
    if (!conversationId || !pendingInitialMessage || isLoading) return;
    // Addressed to the conversation it was made for: a second open thread must not take it.
    if (pendingInitialMessage.conversationId !== conversationId) return;
    if (hasSentPendingMessage.current) return;
    if (messages.length > 0) return; // Only send if no messages yet

    const pending = pendingInitialMessage;
    // Taken now: a failure is handed back to the account that sent it, never
    // to one signed in while the request was out.
    const newChatDraft = useComposerDraftStore.getState().address(null);
    hasSentPendingMessage.current = true;
    host.onTurnStart?.();
    useConversationStore.getState().clearPendingInitialMessage();

    void append(
      { role: 'user', content: pending.content },
      {
        mcpServerId: pending.mcpServerId,
        skillNames: pending.skillNames,
        replyTo: pending.replyTo,
      },
    ).then(async (outcome) => {
      // The request carries the bytes inline now; the temporary URLs behind
      // the tiles have nothing left to show.
      if (outcome !== 'failed') {
        releaseAttachments(pending.attachments);
        return;
      }

      // The conversation was created by POST /conversations/new before the model
      // was ever reached, and this guard ran on messages.length === 0, so the row
      // is provably empty. Undo it rather than leave a blank chat in the sidebar.
      // A failed delete still leaves the user whole — it only leaves the row.
      if (useGemieOutbox.getState().lanes.get(outboxKey)?.length) {
        // Follow-ups were addressed to this conversation while its first request was out.
        // Keep its home and restore only the failed first turn to its own composer.
        useComposerDraftStore.getState().restoreFailed(
          { ...newChatDraft, target: conversationId },
          {
            ...splitTurnText(pending.text),
            attachments: pending.attachments,
            mcpServerId: pending.mcpServerId,
            skillNames: pending.skillNames,
            replyTo: pending.replyTo,
          },
        );
        toast.error(labels.sendFailed);
        return;
      }
      await deleteConversation(conversationId).catch(() => {});
      useComposerDraftStore.getState().restoreFailed(newChatDraft, {
        ...splitTurnText(pending.text),
        attachments: pending.attachments,
        mcpServerId: pending.mcpServerId,
        skillNames: pending.skillNames,
        ...(pending.replyTo && { replyTo: pending.replyTo }),
      });
      host.closeConversation?.();
      toast.error(labels.sendFailed);
    });
  }, [
    conversationId,
    pendingInitialMessage,
    outboxKey,
    isLoading,
    messages.length,
    append,
    deleteConversation,
    host,
    labels,
  ]);

  useEffect(() => {
    if (
      !head ||
      isLoading ||
      conversationQueryLoading ||
      conversationQueryError ||
      (conversationFetching && !conversation?.messages?.length) ||
      (pendingInitialMessage && pendingInitialMessage.conversationId === conversationId)
    )
      return;
    const id = head.message.id;
    if (head.state === 'sending') return;
    // A second mounted view may hear that the prior request ended before it receives its history.
    // Only a reader with that turn in its transcript can build the next request.
    if (head.afterMessageId && !messages.some((message) => message.id === head.afterMessageId))
      return;
    // The stream may have finished while its screen was off. A persisted row with our id
    // acknowledges delivery, without starting a second inference.
    if (
      messages.some((message) => message.id === id && !message.unsaved) ||
      conversation?.messages?.some((message) => message.id === id && !message.unsaved)
    ) {
      removeOutgoing(outboxKey, id);
      return;
    }
    if (head.state === 'failed') {
      // This server refusal cannot be retried; the next explicitly sent message may proceed.
      if (failedTurn?.userMessageId === id && !failedTurn.retryable && outgoing.length > 1)
        removeOutgoing(outboxKey, id, false);
      return;
    }
    if (!claimOutgoing(outboxKey, head)) return;
    void (async () => {
      try {
        if (head.needsConversation) {
          const created = await createConversation(
            groupIds?.length ? { agentIds: groupIds } : { agentId },
          );
          if (!created) {
            updateOutgoing(outboxKey, id, { state: 'failed' });
            return;
          }
          const currentHead = useGemieOutbox.getState().lanes.get(outboxKey)?.[0];
          if (currentHead?.message.id !== id) return;
          const destination = outgoingAddress(user?.id ?? null, created.id, recipient);
          moveOutgoing(outboxKey, destination);
          if (owner.current === outboxKey) {
            provisionalDestination.current = destination;
            host.openConversation?.(created.id);
          }
          return;
        }
        let content = head.prepared;
        if (content === undefined) {
          const built = head.attachments.length
            ? await buildMessageContent(head.text, head.attachments, upload)
            : undefined;
          content = built?.content ?? head.text;
          reportDroppedAttachments(built?.dropped, labels);
          updateOutgoing(outboxKey, id, { prepared: content });
        }
        if (
          owner.current !== outboxKey ||
          useGemieOutbox.getState().lanes.get(outboxKey)?.[0]?.message.id !== id
        ) {
          updateOutgoing(outboxKey, id, { state: 'waiting' });
          return;
        }
        if (isEmptyContent(content)) {
          updateOutgoing(outboxKey, id, { prepared: undefined, state: 'failed' });
          return;
        }
        host.onTurnStart?.();
        const outcome =
          failedTurn?.userMessageId === id
            ? await retry()
            : await append({ ...head.message, content }, head.options);
        if (outcome === 'sent' || (outcome === 'aborted' && stoppedOutgoing.current === id)) {
          // Stop keeps the partial transcript. A cancelled turn needs no retry or delivery receipt.
          removeOutgoing(outboxKey, id, outcome === 'sent');
        } else updateOutgoing(outboxKey, id, { state: 'failed' });
        if (stoppedOutgoing.current === id) stoppedOutgoing.current = undefined;
      } catch {
        updateOutgoing(outboxKey, id, { state: 'failed' });
        if (owner.current === outboxKey) toast.error(labels.sendFailed);
      }
    })();
  }, [
    head,
    createConversation,
    groupIds,
    recipient,
    agentId,
    user?.id,
    outgoing.length,
    isLoading,
    conversationFetching,
    conversation,
    conversationQueryLoading,
    conversationQueryError,
    pendingInitialMessage,
    conversationId,
    outboxKey,
    messages,
    failedTurn,
    upload,
    labels,
    host,
    append,
    retry,
  ]);

  // Actions
  const sendMessage = useCallback(
    async (
      content: string,
      attachments?: GemieAttachment[],
      options?: SendOptions,
    ): Promise<boolean> => {
      if (!content.trim() && !attachments?.length) return false;
      if (queueMessages) {
        return enqueueOutgoing(outboxKey, content, attachments, options);
      }
      if (isLoading || hasPendingCard(outboxKey)) return false;
      const draft = useComposerDraftStore.getState().address(conversationId ?? null);

      host.onTurnStart?.();

      const built = attachments?.length
        ? await buildMessageContent(content, attachments, upload)
        : null;
      const messageContent = built ? built.content : content;
      reportDroppedAttachments(built?.dropped, labels);

      const outcome = await append({ role: 'user', content: messageContent }, options);

      // Nothing was persisted server-side (a turn without an assistant response is
      // never saved), so returning the composer to its pre-send state is the whole
      // rollback. Only the usage-limit errors end here now; every other failure
      // is `errored` — the turn stays in the thread with its error and a retry,
      // and the composer stays clear because the text is already on screen.
      if (outcome === 'failed') {
        useComposerDraftStore.getState().restoreFailed(draft, {
          ...splitTurnText(content),
          attachments: attachments ?? [],
          mcpServerId: options?.mcpServerId ?? null,
          skillNames: options?.skillNames ?? [],
          ...(options?.replyTo && { replyTo: options.replyTo }),
        });
        toast.error(labels.sendFailed);
        return false;
      }
      // A retry re-sends the built content, whose bytes are inline.
      releaseAttachments(attachments ?? []);
      return true;
    },
    [queueMessages, outboxKey, isLoading, append, conversationId, host, labels, upload],
  );

  const sendRichMessage = useCallback(
    (media: ChatMessageMedia, options?: SendOptions) => {
      if (!isChatMessageMedia(media)) return false;
      const destination = provisionalDestination.current;
      if (!queueMessages && (isLoading || hasPendingCard(destination ?? outboxKey))) return false;
      return enqueueOutgoing(
        destination ?? outboxKey,
        '',
        [],
        options,
        !conversationId && !ephemeral && destination === null,
        media.type === 'poll' ? pollDefinition(media) : media,
      );
    },
    [queueMessages, isLoading, outboxKey, conversationId, ephemeral],
  );

  const startConversation = useStartConversation({ agentId });
  const createNewConversation = useCallback(
    (text: string, attachments?: GemieAttachment[], options?: SendOptions) => {
      if (!queueMessages) {
        if (hasPendingCard(provisionalDestination.current ?? outboxKey))
          return Promise.resolve(false);
        return startConversation(text, { attachments, options });
      }
      if (!text.trim() && !attachments?.length) return Promise.resolve(false);
      const destination = provisionalDestination.current;
      return Promise.resolve(
        enqueueOutgoing(destination ?? outboxKey, text, attachments, options, destination === null),
      );
    },
    [queueMessages, outboxKey, startConversation],
  );

  /**
   * The conversation a voice call lives in: the open one, or — on a new-chat
   * screen — a new one, created now and shown, so the transcript has a home
   * the moment the call starts. `undefined` when it could not be created.
   */
  const ensureConversation = useCallback(
    async (beforeOpen?: (id: string) => boolean): Promise<string | undefined> => {
      if (conversationId) return conversationId;
      // A refusal was already told (useCreateConversation's toast).
      const created = await createConversation({ agentId }).catch(() => undefined);
      if (created && (beforeOpen?.(created.id) ?? true)) host.openConversation?.(created.id);
      return created?.id;
    },
    [conversationId, createConversation, agentId, host],
  );

  /** Leave this thread for an empty one. Nothing is deleted: the conversation stays in the list. */
  const startOver = useCallback(() => {
    if (!conversationId) {
      const drafts = useComposerDraftStore.getState();
      drafts.discardMessageTargets(drafts.address(null));
    }
    void stop();
    setMessages([]);
    clearFailedTurn();
    host.closeConversation?.();
  }, [conversationId, stop, setMessages, clearFailedTurn, host]);

  /**
   * Rewrite a user turn: cut the thread back to it and send the new version.
   *
   * `attachments` are the ones added in the composer while editing. They go
   * AFTER whatever the turn already carried — a string edit keeps those, see
   * `EditedContent` — so rewording a question and adding a second picture is
   * one edit, not a lost picture.
   */
  const editMessage = useCallback(
    async (
      messageId: string,
      newContent: EditedContent,
      options?: SendOptions,
      attachments?: GemieAttachment[],
      editing?: DraftEdit,
    ): Promise<boolean> => {
      // Truncate to messages before the edited one, then re-send.
      // setMessages eagerly syncs messagesRef so append reads truncated history.
      const beforeEdit = messages;
      const draft = useComposerDraftStore.getState().address(conversationId ?? null);
      const original = messages.find((msg) => msg.id === messageId);
      if (original === undefined) return false;
      // Like a send: while a reply streams, truncating the thread under it would let the old
      // stream keep writing into the new turn. The composer gets the words back.
      if (isLoading) return false;
      // A string edit keeps the original turn's attachments; only a full parts
      // array replaces them. See `EditedContent`.
      let content = mergeEditedContent(original.content, newContent);
      if (attachments?.length && typeof newContent === 'string') {
        const built = await buildMessageContent(newContent, attachments, upload);
        reportDroppedAttachments(built.dropped, labels);
        const added =
          typeof built.content === 'string'
            ? []
            : built.content.filter((part) => part.type !== 'text');
        if (added.length > 0) {
          content = [
            ...(typeof content === 'string' ? [{ type: 'text', text: content }] : content),
            ...added,
          ];
        }
      }
      if (isEmptyContent(content)) return false;

      // An edit sends a new turn (so does a regenerate, through here).
      host.onTurnStart?.();

      setMessages((prev) => {
        const idx = prev.findIndex((msg) => msg.id === messageId);
        return idx < 0 ? prev : prev.slice(0, idx);
      });

      const originalOptions =
        options?.replyTo === original.replyTo ? options : { ...options, replyTo: original.replyTo };
      const outcome = await append({ role: 'user', content }, originalOptions);

      // append rolls back to the truncated list; only this scope still knows what
      // was cut, so it restores the rest and returns the edit to the composer.
      // The original turn — attachments included — comes back with the rest, so
      // nothing the person attached is orphaned by a send that never happened;
      // the composer gets the text, and the attachments added while editing.
      if (outcome === 'failed') {
        setMessages(beforeEdit);
        useComposerDraftStore.getState().restoreFailed(draft, {
          ...splitTurnText(
            typeof newContent === 'string' ? newContent : getTextFromContent(content),
          ),
          attachments: attachments ?? [],
          mcpServerId: options?.mcpServerId ?? null,
          skillNames: options?.skillNames ?? [],
          ...(original.replyTo && { replyTo: original.replyTo }),
          ...(editing && { editing }),
        });
        toast.error(labels.sendFailed);
        return false;
      }
      releaseAttachments(attachments ?? []);
      return true;
    },
    [setMessages, append, messages, conversationId, host, labels, upload, isLoading],
  );

  /** The user turn a reply answers: the nearest one before it, or `undefined`. */
  const promptOf = useCallback(
    (assistantMessageId: string): Message | undefined => {
      const idx = messages.findIndex((msg) => msg.id === assistantMessageId);
      for (let i = idx - 1; i >= 0; i--) {
        const earlier = messages[i];
        if (earlier?.role === 'user') return earlier;
      }
      return undefined;
    },
    [messages],
  );

  /**
   * Ask for this reply again, with the options its prompt was sent with.
   *
   * `fallback` is for a prompt this screen did not send (the conversation was
   * reloaded since): nothing records what it carried, so the caller's current
   * choice — the composer's — is the best there is.
   */
  const regenerateMessage = useCallback(
    async (assistantMessageId: string, fallback?: SendOptions): Promise<boolean> => {
      // Regenerating IS re-sending the prompt that produced this answer. Walk back
      // to the user turn before it and replay that — editMessage already truncates
      // the history and re-appends, so there is no second path to keep in step.
      //
      // The turn goes through WHOLE: a string stays a string and a parts array
      // keeps its `image_url`/file parts. Reducing it to its text first is what
      // used to regenerate "what is in this picture" without the picture, and
      // refuse outright on a prompt that was only a picture.
      const prompt = promptOf(assistantMessageId);
      if (prompt === undefined || isEmptyContent(prompt.content)) return false;
      return editMessage(prompt.id, prompt.content, turnOptionsOf(prompt.id) ?? fallback);
    },
    [promptOf, editMessage, turnOptionsOf],
  );

  const stopGeneration = useCallback(() => {
    const id = useGemieOutbox.getState().lanes.get(outboxKey)?.[0]?.message.id;
    stoppedOutgoing.current = id;
    void stop().then((accepted) => {
      if (!accepted && stoppedOutgoing.current === id) stoppedOutgoing.current = undefined;
    });
  }, [outboxKey, stop]);

  /**
   * Send the failed turn again. Guarded on `isLoading` like `sendMessage`:
   * the card is gone the moment a send starts, but a double tap can land
   * before that render.
   */
  const retryFailedTurn = useCallback(async (): Promise<boolean> => {
    if (isLoading) return false;
    if (head?.state === 'failed') {
      updateOutgoing(outboxKey, head.message.id, { state: 'waiting' });
      return true;
    }
    host.onTurnStart?.();
    const outcome = await retry();
    return outcome !== 'failed';
  }, [isLoading, retry, host, head, outboxKey]);

  /**
   * Empty the thread — on the server first, then on screen.
   *
   * The order is the fix for #553. `setMessages([])` alone cleared the screen
   * and nothing else, and the sync effect above, seeing a cached history and
   * no messages, read that as a data upgrade and hydrated it straight back
   * under a dialog that had just promised the action could not be undone.
   * `useClearConversation` empties the conversation's record, settled by the
   * time `run` resolves, so the local reset that follows has nothing left to be
   * undone by.
   *
   * A turn still streaming is stopped first rather than refused: the person
   * has just confirmed they want the thread empty, and an answer that kept
   * arriving into it would be the next thing to clear. The clear WAITS for
   * that turn to end, not just for Stop to be sent: the server stores a turn
   * (its question and its answer) as it finishes, so a clear sent while it was
   * still finishing was undone by that late save. Once `stop()` settles the
   * turn is over — cancelled, so the server never stores it, or already
   * finished and stored, so the clear removes it — and the clear that follows
   * is of a thread nothing is writing to.
   *
   * A refusal keeps everything: the screen is not reset, the record is put
   * back as it was, and the error is surfaced — a cleared view whose history returns
   * on the next fetch is exactly the state this exists to end. A turn that
   * could not be stopped is such a refusal.
   *
   * With no conversation id there is nothing persisted to clear, so the
   * screen's own list is all there is and the local reset is the whole job.
   */
  const clearConversation = useCallback(async (): Promise<boolean> => {
    const draft = useComposerDraftStore.getState().address(conversationId ?? null);
    if (isLoading && !(await stop())) {
      toast.error(labels.conversationClearFailed);
      return false;
    }

    if (conversationId) {
      try {
        await clearMessages(conversationId);
      } catch {
        toast.error(labels.conversationClearFailed);
        return false;
      }
    }

    clearOutgoing(outboxKey);
    useComposerDraftStore.getState().discardMessageTargets(draft);
    setMessages([]);
    // The message the error hung under is gone with the rest.
    clearFailedTurn();
    return true;
  }, [
    isLoading,
    stop,
    conversationId,
    clearMessages,
    setMessages,
    clearFailedTurn,
    labels,
    outboxKey,
  ]);

  // A row preview alone cannot tell an empty conversation from a history still being fetched.
  const conversationLoading =
    visibleMessages.length === 0 &&
    (conversationQueryLoading ||
      (conversationFetching &&
        (conversation?.messages === undefined || !!conversation.lastMessage)) ||
      (conversation?.messages?.some((message) => message?.role && message.content !== undefined) ??
        false));

  return {
    // State
    conversationId,
    conversation,
    messages: visibleMessages,
    transcriptMessages,
    queueMessages,
    isLoading,
    composerPhase,
    conversationLoading,
    error,

    // Actions
    sendMessage,
    sendRichMessage,
    createNewConversation,
    ensureConversation,
    startOver,
    editMessage,
    regenerateMessage,
    promptOf,
    turnOptionsOf,
    stopGeneration,
    detachGeneration: detach,
    clearConversation,
    clearError,
    setMessages,
    applyReaction,
    suggestedNewConversation,
    dismissSuggestedNewConversation,
    agentRun,
    approvals,
    settleApproval,
    failedTurn:
      failedTurn ??
      (head?.state === 'failed'
        ? {
            userMessageId: head.message.id,
            anchorMessageId: head.message.id,
            retryable: true,
            partial: false,
          }
        : null),
    retryFailedTurn,
  };
}

/** What `useConversationThread` hands back: the open conversation and everything that can be done to it. */
export type ConversationThread = ReturnType<typeof useConversationThread>;
