import { toast } from '@oxy.so/bloom/toast';
import { useCallback } from 'react';
import { type GemieChatLabels, useLabels } from '../lib/labels';
import type { GemieAttachment } from '../types';
import { buildMessageContent, type DroppedAttachment } from './attachment-utils';
import { useDocumentUpload } from './oxy-files';
import { useComposerDraftStore, type DraftTarget } from './composer-draft-store';
import { useGemieRuntime, useLeadId, useNewChatDraftTarget } from './config';
import { useConversationStore } from './conversation-store';
import { useCreateConversation } from './conversations';
import { splitTurnText } from './thread/diff-comments';
import type { SendOptions } from './types';

/**
 * Say which attachments the turn went without.
 *
 * `buildMessageContent` used to drop them in silence: a document was filtered
 * out by `a.type === 'image'`, and an image whose bytes would not read was a
 * bare `continue`. The composer had already shown both as attached, so the
 * turn left with the person believing the file went with it — the visible
 * state and the real capability disagreeing, which is the failure #608 §1.6
 * names.
 *
 * A toast rather than a blocked send: the message itself is fine and worth
 * sending, and refusing the whole turn over a file the format cannot carry
 * would be a worse trade. What matters is that nobody finds out by noticing
 * the answer ignored their PDF.
 */
export function reportDroppedAttachments(
  dropped: DroppedAttachment[] | undefined,
  labels: Pick<GemieChatLabels, 'attachmentNotSent' | 'attachmentUnreadable'>,
): void {
  if (dropped === undefined || dropped.length === 0) return;

  for (const attachment of dropped) {
    toast.error(
      attachment.reason === 'unsupported'
        ? labels.attachmentNotSent(attachment.name)
        : labels.attachmentUnreadable(attachment.name),
    );
  }
}

export interface StartConversationOptions {
  attachments?: GemieAttachment[];
  options?: SendOptions;
  /**
   * The composer whose draft the message came from, to hand it back if the conversation cannot
   * be made. The default is the new-chat screen's own; a screen that asks outside a chat names
   * its own (`surface:automations`).
   */
  draft?: DraftTarget;
  /** The words come from a conversation whose support session ended (`PendingInitialMessage.moved`). */
  moved?: boolean;
}

/**
 * Start a conversation with a first message.
 *
 * The conversation is created, the message is queued for THAT conversation, and the host is told
 * to show it (`openConversation`): the thread that opens sends the message, so the person lands
 * on the conversation being answered. If the conversation cannot be made the composer gets its
 * draft back. This is the one path for a new-chat screen, the sheet's first turn and a screen
 * that starts a chat from elsewhere (a scheduled task described in words).
 */
export function useStartConversation({ agentId: asked }: { agentId?: string } = {}) {
  const labels = useLabels();
  const agentId = useLeadId(asked);
  const newChat = useNewChatDraftTarget();
  const { host } = useGemieRuntime();
  const { run: createConversation } = useCreateConversation();
  const upload = useDocumentUpload();

  return useCallback(
    async (
      text: string,
      { attachments = [], options, draft: target = newChat, moved }: StartConversationOptions = {},
    ): Promise<boolean> => {
      if (!text.trim() && attachments.length === 0) return false;
      const draft = useComposerDraftStore.getState().address(target);

      // Attachments become multi-part content. The raw text and attachments ride along so a
      // failed send can restore them.
      const built =
        attachments.length > 0 ? await buildMessageContent(text, attachments, upload) : null;
      reportDroppedAttachments(built?.dropped, labels);
      // A refusal was already told (useCreateConversation's toast): the draft comes back.
      const conversation = await createConversation({ agentId }).catch(() => undefined);
      if (conversation === undefined) {
        useComposerDraftStore.getState().restore(draft, {
          ...splitTurnText(text),
          attachments,
          mcpServerId: options?.mcpServerId ?? null,
          skillNames: options?.skillNames ?? [],
        });
        return false;
      }
      useConversationStore.getState().setPendingInitialMessage({
        conversationId: conversation.id,
        content: built ? built.content : text,
        text,
        attachments,
        mcpServerId: options?.mcpServerId ?? null,
        skillNames: options?.skillNames ?? [],
        ...(moved ? { moved } : {}),
      });
      host.openConversation?.(conversation.id);
      return true;
    },
    [labels, host, createConversation, agentId, upload, newChat],
  );
}
