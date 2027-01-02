import { toast } from '@oxy.so/bloom/toast';
import { useStore, withStore } from '@oxy.so/bloom-data';
import { useCallback, useEffect, useId, useMemo, useRef } from 'react';
import { useGemieActivityStore } from '../lib/activity-store';
import { turnActivityState } from '../lib/turn-state';
import { useLabels } from '../lib/labels';
import { getTextFromContent } from '../lib/content-utils';
import type { GemieAttachment } from '../types';
import { buildMessageContent } from './attachment-utils';
import type { GemieHostTools } from './host-tools';
import { useDocumentUpload } from './oxy-files';
import { useGemieRuntime, useLeadId, useNewChatDraftTarget } from './config';
import { releaseAttachments, useComposerDraftStore } from './composer-draft-store';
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
import { useGemieSession, useInjectedSession } from './session';
import { reportDroppedAttachments, useStartConversation } from './use-start-conversation';
import { createRoomLedger } from './room-events';
import { applyMessageReaction, type MessageReactionSnapshot } from './message-reactions';
import { useConversationStream } from './use-conversation-stream';
import { useRoomEvents } from './use-room-events';
import { useGemieRealtime } from '../realtime/react';
import type { RealtimeData } from '../realtime/contract';
import { normalizeConversationMessages } from './message-history';
import type { Message, SendOptions } from './types';

export interface UseConversationThreadOptions {
  conversationId?: string;
  /** A minimized session keeps its reader but no longer marks incoming messages as read. */
  minimized?: boolean;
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

export function useConversationThread({
  conversationId,
  minimized = false,
  model,
  agentId: asked,
  clientContext,
  hostTools,
}: UseConversationThreadOptions = {}) {
  const store = useStore();
  const labels = useLabels();
  const { host, support } = useGemieRuntime();
  /** One gemie and its conversation: nothing is cleared or deleted on the server. */
  const restricted = Boolean(support);
  const agentId = useLeadId(asked);
  const newChat = useNewChatDraftTarget();
  const injected = useInjectedSession() !== null;
  const { user } = useGemieSession();
  const bindDraftAccount = useComposerDraftStore((state) => state.bindAccount);
  // The drafts are this account's: a different person starts with none. A visitor's session is no
  // account, so it leaves whose drafts they are alone (its own draft has its own name).
  useEffect(() => {
    if (!injected) bindDraftAccount(user?.id ?? null);
  }, [bindDraftAccount, user?.id, injected]);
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

  // A support chat shows only its own gemie's conversations: any other is left, never drawn.
  const foreign =
    restricted && conversation?.agentId !== undefined && conversation.agentId !== support?.agentId;
  useEffect(() => {
    if (foreign) host.closeConversation?.();
  }, [foreign, host]);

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
    usageLimitedRef,
    retryFailedTurn: retry,
    supportLimited,
    clearFailedTurn,
    turnOptionsOf,
  } = useConversationStream({
    conversationId,
    model,
    agentId,
    clientContext,
    hostTools,
    room,
  });
  // A missing row is not a transient loading failure and the URL cannot become
  // useful by staying open. Drop it from the account's store (its record and every
  // list) and return to a valid composer; its read is never retried, so this happens once.
  // What a support visitor is reading stays on screen when their session ends: the next message
  // is what moves them to a new conversation.
  const reading = restricted && (isLoading || messages.length > 0);
  useEffect(() => {
    if (!(conversationQueryError instanceof ConversationNotFoundError) || reading) return;
    withStore(store, () => forgetConversation(conversationQueryError.conversationId));
    host.closeConversation?.();
  }, [conversationQueryError, store, host, reading]);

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
  useEffect(() => {
    if (!conversationId || conversationQueryLoading || foreign) return;

    const incomingMessages = conversation?.messages || [];
    const isNewConversation = lastConversationId.current !== conversationId;
    const isDataUpgrade =
      !isNewConversation && incomingMessages.length > 0 && messages.length === 0;

    if (!isNewConversation && !isDataUpgrade) return;

    if (isNewConversation) {
      lastConversationId.current = conversationId;
      hasSentPendingMessage.current = false;
    }

    const validMessages = incomingMessages
      .filter((msg) => msg?.role && msg?.content !== undefined)
      .map((msg, index) => ({
        ...msg,
        id: msg.id || `db-${conversationId}-${index}`,
      }));
    setMessages(validMessages);
  }, [
    conversationId,
    conversation,
    conversationQueryLoading,
    foreign,
    setMessages,
    messages.length,
  ]);

  // What this conversation gained elsewhere — a gemie writing on its own, a group member, another
  // device — arrives as the `conversation` event: merged by id, so the copy this device drew under
  // the same id is replaced, never doubled.
  const realtime = useGemieRealtime();
  const markRead = useMarkConversationRead();
  // Opening a conversation with something unread reads it.
  const openUnread = (conversation?.unreadCount ?? 0) > 0;
  useEffect(() => {
    if (!minimized && conversationId && openUnread) markRead(conversationId);
  }, [conversationId, openUnread, markRead, minimized]);
  loadingRef.current = isLoading;
  useEffect(() => {
    if (!conversationId || !realtime) return;
    return realtime.on('conversation', (frame) => {
      const data = frame.data as RealtimeData['conversation'];
      if (data.conversation.id !== conversationId) return;
      // Open and in front of the person: what arrived is read (every surface's badge clears).
      if (!minimized && data.conversation.unreadCount > 0 && inFront()) markRead(conversationId);
      if (data.appended?.length) {
        const incoming = normalizeConversationMessages(data.appended);
        setMessages((prev) => mergeMessages(prev, incoming));
      }
    });
  }, [conversationId, realtime, setMessages, markRead, minimized]);

  const startConversation = useStartConversation({ agentId });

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
    const newChatDraft = useComposerDraftStore.getState().address(newChat);
    hasSentPendingMessage.current = true;
    host.onTurnStart?.();
    useConversationStore.getState().clearPendingInitialMessage();

    void append(
      { role: 'user', content: pending.content },
      { mcpServerId: pending.mcpServerId, skillNames: pending.skillNames },
    ).then(async (outcome) => {
      if (outcome === 'ended' && !pending.moved) {
        await startConversation(pending.text, { moved: true });
        return;
      }
      // The request carries the bytes inline now; the temporary URLs behind
      // the tiles have nothing left to show.
      if (outcome !== 'failed' && outcome !== 'ended') {
        releaseAttachments(pending.attachments);
        return;
      }

      // A usage limit is not a broken send: the limit card explains it and offers the way out, so
      // the conversation stays open under it and the person's words wait in ITS composer. Closing
      // it would take the card down with it and leave only "couldn't be sent" behind a toast.
      if (usageLimitedRef.current) {
        useComposerDraftStore
          .getState()
          .restore(useComposerDraftStore.getState().address(conversationId), {
            ...splitTurnText(pending.text),
            attachments: pending.attachments,
            mcpServerId: pending.mcpServerId,
            skillNames: pending.skillNames,
          });
        return;
      }

      // The conversation was created by POST /conversations/new before the model
      // was ever reached, and this guard ran on messages.length === 0, so the row
      // is provably empty. Undo it rather than leave a blank chat in the sidebar.
      // A failed delete still leaves the user whole — it only leaves the row.
      // A support chat cannot delete: its next opening lists the blank one.
      if (!restricted) await deleteConversation(conversationId).catch(() => {});
      useComposerDraftStore.getState().restore(newChatDraft, {
        ...splitTurnText(pending.text),
        attachments: pending.attachments,
        mcpServerId: pending.mcpServerId,
        skillNames: pending.skillNames,
      });
      host.closeConversation?.();
      toast.error(labels.sendFailed);
    });
  }, [
    conversationId,
    pendingInitialMessage,
    isLoading,
    messages.length,
    append,
    deleteConversation,
    host,
    labels,
    newChat,
    restricted,
    startConversation,
  ]);

  /**
   * The cut an edit or a regenerate asked for (`truncateFrom`) that no stored turn has made yet: the
   * server removes the replaced messages only when it stores the turn, and a turn that was stopped or
   * failed stores nothing, while this thread already shows the cut. The next turn of the thread
   * carries it until one is stored. `keptBefore` is how many messages stood before the cut, to tell
   * whether a later edit starts earlier than it.
   */
  const pendingCut = useRef<{
    conversationId: string | undefined;
    messageId: string;
    keptBefore: number;
  } | null>(null);
  const withPendingCut = useCallback(
    (options?: SendOptions): SendOptions | undefined => {
      const cut = pendingCut.current;
      if (cut === null || cut.conversationId !== conversationId) return options;
      return { ...options, truncateFrom: cut.messageId };
    },
    [conversationId],
  );

  // Actions
  const sendMessage = useCallback(
    async (
      content: string,
      attachments?: GemieAttachment[],
      options?: SendOptions,
    ): Promise<boolean> => {
      if ((!content.trim() && !attachments?.length) || isLoading || foreign) return false;
      const draft = useComposerDraftStore.getState().address(conversationId ?? newChat);

      host.onTurnStart?.();

      const built = attachments?.length
        ? await buildMessageContent(content, attachments, upload)
        : null;
      const messageContent = built ? built.content : content;
      reportDroppedAttachments(built?.dropped, labels);

      const outcome = await append(
        { role: 'user', content: messageContent },
        withPendingCut(options),
      );
      if (outcome === 'sent') pendingCut.current = null;
      // The session this conversation belonged to is over: the words begin the new visitor's.
      if (outcome === 'ended') {
        return startConversation(content, { draft: conversationId ?? newChat, moved: true });
      }

      // Nothing was persisted server-side (a turn without an assistant response is
      // never saved), so returning the composer to its pre-send state is the whole
      // rollback. Only the usage-limit errors end here now; every other failure
      // is `errored` — the turn stays in the thread with its error and a retry,
      // and the composer stays clear because the text is already on screen.
      if (outcome === 'failed') {
        useComposerDraftStore.getState().restore(draft, {
          ...splitTurnText(content),
          attachments: attachments ?? [],
          mcpServerId: options?.mcpServerId ?? null,
          skillNames: options?.skillNames ?? [],
        });
        if (!usageLimitedRef.current) toast.error(labels.sendFailed);
        return false;
      }
      // A retry re-sends the built content, whose bytes are inline.
      releaseAttachments(attachments ?? []);
      return true;
    },
    [
      isLoading,
      append,
      conversationId,
      host,
      labels,
      upload,
      withPendingCut,
      foreign,
      newChat,
      startConversation,
    ],
  );

  const createNewConversation = useCallback(
    (text: string, attachments?: GemieAttachment[], options?: SendOptions) =>
      startConversation(text, { attachments, options }),
    [startConversation],
  );

  /**
   * The conversation a voice call lives in: the open one, or — on a new-chat
   * screen — a new one, created now and shown, so the transcript has a home
   * the moment the call starts. `undefined` when it could not be created.
   */
  const ensureConversation = useCallback(async (): Promise<string | undefined> => {
    if (conversationId) return conversationId;
    // A refusal was already told (useCreateConversation's toast).
    const created = await createConversation({ agentId }).catch(() => undefined);
    if (created) host.openConversation?.(created.id);
    return created?.id;
  }, [conversationId, createConversation, agentId, host]);

  /** Leave this thread for an empty one. Nothing is deleted: the conversation stays in the list. */
  const startOver = useCallback(() => {
    void stop();
    setMessages([]);
    clearFailedTurn();
    host.closeConversation?.();
  }, [stop, setMessages, clearFailedTurn, host]);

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
    ): Promise<boolean> => {
      // Truncate to messages before the edited one, then re-send.
      // setMessages eagerly syncs messagesRef so append reads truncated history.
      const beforeEdit = messages;
      const draft = useComposerDraftStore.getState().address(conversationId ?? newChat);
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

      // The server cuts the stored thread back from the same question (only an explicit cut removes
      // messages), or from an earlier one a turn that was not stored still owes it.
      const owed = pendingCut.current;
      const editedAt = beforeEdit.findIndex((msg) => msg.id === messageId);
      const keepsOwed =
        owed !== null && owed.conversationId === conversationId && owed.keptBefore <= editedAt;
      const cut = keepsOwed
        ? owed
        : { conversationId, messageId, keptBefore: Math.max(editedAt, 0) };
      pendingCut.current = cut;
      const outcome = await append(
        { role: 'user', content },
        { ...options, truncateFrom: cut.messageId },
      );
      // Stored: the cut is made. Refused before anything was stored: the thread comes back whole
      // below, and only what was owed before this edit is still owed.
      if (outcome === 'sent') pendingCut.current = null;
      if (outcome === 'failed') pendingCut.current = keepsOwed ? owed : null;

      // append rolls back to the truncated list; only this scope still knows what
      // was cut, so it restores the rest and returns the edit to the composer.
      // The original turn — attachments included — comes back with the rest, so
      // nothing the person attached is orphaned by a send that never happened;
      // the composer gets the text, and the attachments added while editing.
      if (outcome === 'failed') {
        setMessages(beforeEdit);
        useComposerDraftStore.getState().restore(draft, {
          ...splitTurnText(
            typeof newContent === 'string' ? newContent : getTextFromContent(content),
          ),
          attachments: attachments ?? [],
          mcpServerId: options?.mcpServerId ?? null,
          skillNames: options?.skillNames ?? [],
        });
        if (!usageLimitedRef.current) toast.error(labels.sendFailed);
        return false;
      }
      releaseAttachments(attachments ?? []);
      return true;
    },
    [setMessages, append, messages, conversationId, host, labels, upload, isLoading, newChat],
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
    void stop();
  }, [stop]);

  /**
   * Send the failed turn again. Guarded on `isLoading` like `sendMessage`:
   * the card is gone the moment a send starts, but a double tap can land
   * before that render.
   */
  const retryFailedTurn = useCallback(async (): Promise<boolean> => {
    if (isLoading) return false;
    host.onTurnStart?.();
    const words = messages.find((message) => message.id === failedTurn?.userMessageId)?.content;
    const outcome = await retry();
    if (outcome === 'ended') {
      return startConversation(getTextFromContent(words ?? ''), {
        draft: conversationId ?? newChat,
        moved: true,
      });
    }
    // The retry carries the turn's own options, an edit's cut included: stored, nothing is owed.
    if (outcome === 'sent') pendingCut.current = null;
    return outcome !== 'failed';
  }, [isLoading, retry, host, messages, failedTurn, startConversation, conversationId, newChat]);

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
    // A support chat cannot empty a stored conversation: clearing it is leaving it for a new one.
    if (restricted) {
      startOver();
      return true;
    }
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

    setMessages([]);
    // The message the error hung under is gone with the rest.
    clearFailedTurn();
    return true;
  }, [
    restricted,
    startOver,
    isLoading,
    stop,
    conversationId,
    clearMessages,
    setMessages,
    clearFailedTurn,
    labels,
  ]);

  // True while loading conversation messages (initial fetch or seeded→full upgrade)
  const conversationLoading =
    conversationQueryLoading ||
    (conversationFetching && (!conversation?.messages || conversation.messages.length === 0));

  return {
    // State
    conversationId,
    conversation,
    messages,
    isLoading,
    composerPhase,
    conversationLoading,
    error,

    // Actions
    sendMessage,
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
    failedTurn,
    supportLimited,
    retryFailedTurn,
  };
}

/** What `useConversationThread` hands back: the open conversation and everything that can be done to it. */
export type ConversationThread = ReturnType<typeof useConversationThread>;
