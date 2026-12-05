import { ALIA_GEMIE_ID, buildConversationMarkdown, exportFilename } from '@gemies/sdk/model';
import type { GemieChatState } from '@gemies/sdk';
import {
  Conversations,
  deliverMarkdownFile,
  type GemieThreadAddress,
  useDeleteConversation,
  useShareConversation,
} from '@gemies/sdk/runtime';
import { useStore, withStore } from '@oxy.so/bloom-data';
import { confirm } from '@oxy.so/bloom/surfaces';
import { toast } from '@oxy.so/bloom/toast';
import { usePathname, useRouter } from 'expo-router';
import { useCallback, useMemo } from 'react';
import { deliverShareLink } from '@/features/chat/runtime/conversation-share';
import { useOpenAgentEditor } from '@/features/chat/runtime/use-open-agent-editor';
import { useUIStore } from '@/features/chat/runtime/ui-store';
import { ChatTopToolbarActions } from '@/features/chat/ui/chat-top-toolbar-actions';
import { useTranslation } from '@/shared/i18n/use-translation';

interface ConversationActionsProps {
  /** What the chat tells its chrome: the open conversation, its messages, whether it is a thread. */
  chat: GemieChatState;
  /** The agent's name, for the title when the chat has none. */
  agentName?: string;
  /** The agent this chat belongs to, when it does. */
  agentId?: string;
  /** The thread this is, when it is one: by the gemie's handle, or its id. */
  thread?: GemieThreadAddress;
  /** A signed-in person can inspect their context with a participant. */
  contextAvailable?: boolean;
  compact?: boolean;
  /** Open the account's notifications when the bell is folded into the compact menu. */
  onOpenNotifications?: () => void;
  /** Whether the conversation can be shared: a temporary (ghost) chat is never stored, so it cannot. */
  shareable?: boolean;
}

/** Whether Alia answered a request with this status (`GemieApiError.status`). */
const hasStatus = (error: unknown, status: number): boolean =>
  typeof error === 'object' && error !== null && (error as { status?: unknown }).status === status;

/**
 * The conversation's own actions in the breadcrumb row — search, share, export, clear, delete and
 * the agent's terminal — wired to the app: its router, its right panel, where an export goes and
 * how a share link is handed on.
 */
export function ConversationActions({
  chat,
  agentName,
  agentId,
  thread,
  contextAvailable = false,
  compact = false,
  onOpenNotifications,
  shareable = true,
}: ConversationActionsProps) {
  const { t } = useTranslation();
  const store = useStore();
  const router = useRouter();
  const pathname = usePathname();
  const { conversationId, getMessages, clearMessages, openSearch, openFind, openTurns } = chat;

  /**
   * Export the conversation as a Markdown document. The title is read from the account's store at
   * the moment of the export: the `alia.title` frame writes the generated title into the same
   * record, so this sees it without a subscription of its own.
   */
  const handleExport = useCallback(() => {
    if (conversationId === undefined) return;
    const held = withStore(store, () => Conversations.get(conversationId));
    const title = held?.title?.trim() || agentName || t('chat.newChat');
    const exportedAt = new Date();
    const markdown = buildConversationMarkdown({
      title,
      messages: getMessages(),
      exportedAt,
      assistantName: agentName,
      userLabel: t('chat.searchThreadYou'),
    });
    deliverMarkdownFile(exportFilename(title, exportedAt), markdown, title).catch(() => {
      toast.error(t('chat.exportFailed'));
    });
  }, [store, conversationId, getMessages, agentName, t]);

  /**
   * Share the conversation: mint its read-only link (`POST /v1/conversations/:id/share`, 24 hours)
   * and hand `share.url` — Alia's one shared page, the same link every app's sheet mints — to the
   * platform's share sheet or the clipboard. Sharing again replaces the link, so an older one stops
   * working. What a reader sees is text, images and who said them, never a tool's output
   * (`docs/agent-embedding.md` §6).
   */
  const { share, revoke } = useShareConversation();
  const handleShare = useCallback(async () => {
    if (conversationId === undefined) return;
    let url: string;
    try {
      ({ url } = await share(conversationId));
    } catch {
      toast.error(t('chat.shareFailed'));
      return;
    }
    const held = withStore(store, () => Conversations.get(conversationId));
    const title = held?.title?.trim() || agentName || t('chat.newChat');
    try {
      const outcome = await deliverShareLink(url, title, t('chatTopToolbar.shareText'));
      if (outcome === 'copied') {
        toast.success(t('chatTopToolbar.shareCopied'), {
          description: t('chatTopToolbar.shareCopiedDescription'),
        });
      }
    } catch {
      toast.error(t('chatTopToolbar.shareDeliverFailed'));
    }
  }, [share, conversationId, store, agentName, t]);

  /** End the conversation's link: whoever holds it can no longer read the conversation. */
  const handleStopSharing = useCallback(async () => {
    if (conversationId === undefined) return;
    try {
      await revoke(conversationId);
      toast.success(t('chatTopToolbar.sharingStopped'), {
        description: t('chatTopToolbar.sharingStoppedDescription'),
      });
    } catch (error: unknown) {
      if (hasStatus(error, 404)) toast(t('chatTopToolbar.notShared'));
      else toast.error(t('chatTopToolbar.stopSharingFailed'));
    }
  }, [revoke, conversationId, t]);

  /**
   * Delete this conversation, once the person has confirmed it, and go home.
   *
   * Only on `/c/:id`: an agent's thread is a view over several conversations, and deleting the one
   * on screen would quietly put the previous stretch in its place rather than remove "the chat".
   * A refusal is already reported by the mutation's own toast.
   */
  const deleteConversation = useDeleteConversation();
  const handleDelete = useCallback(async () => {
    if (conversationId === undefined) return;
    const ok = await confirm({
      title: t('chat.deleteConversationTitle'),
      description: t('chat.deleteConversationDescription'),
      confirmLabel: t('chat.deleteConversationConfirm'),
      cancelLabel: t('common.cancel'),
      destructive: true,
    });
    if (!ok) return;
    try {
      await deleteConversation.run(conversationId);
      router.replace('/');
    } catch {
      // Reported by `useDeleteConversation`'s own error toast.
    }
  }, [t, deleteConversation, conversationId, router]);

  /**
   * The agent whose terminal this chat can show: the thread's own agent, or the one a turn of THIS
   * conversation put to work. The panel keeps it for the route it was opened on, so another chat
   * never shows it.
   */
  const workingAgentId = useUIStore((s) =>
    s.activeAgentConversationId === conversationId ? s.activeAgentId : null,
  );
  const terminalAgentId = agentId ?? workingAgentId ?? undefined;
  const handleOpenTerminal = useCallback(() => {
    if (terminalAgentId !== undefined)
      useUIStore.getState().openAgentTerminal(terminalAgentId, pathname);
  }, [terminalAgentId, pathname]);

  const openAgentEditor = useOpenAgentEditor();
  const openAgentContext = useCallback(
    (id: string) => openAgentEditor(id, 'context'),
    [openAgentEditor],
  );
  const startGroup = useCallback(() => useUIStore.getState().setGroupPickerOpen(true), []);
  // The agents taking part, as the top toolbar shows them, each opening its editor from the menu. Alia's
  // opens on her gemie's id (her identity locked, her accounts the person's own: ADR 0035).
  const { lead, joined, leadPending } = chat.participants;
  const agents = useMemo(
    () =>
      leadPending
        ? []
        : [{ ...lead, id: lead.isAlia ? ALIA_GEMIE_ID : lead.id }, ...joined].map(
            ({ id, name, character }) => ({ id, name, character }),
          ),
    [lead, joined, leadPending],
  );

  // What needs a stored conversation is offered once there is one.
  const stored = conversationId !== undefined;
  return (
    <ChatTopToolbarActions
      compact={compact}
      onOpenNotifications={onOpenNotifications}
      onSearch={stored ? openSearch : undefined}
      // On screen is enough: a temporary chat's words can be found too.
      onFind={openFind}
      onJumpToTurn={openTurns}
      agents={agents}
      onEditAgent={openAgentEditor}
      onOpenAgentContext={contextAvailable ? openAgentContext : undefined}
      onStartGroup={startGroup}
      onShare={stored && shareable ? handleShare : undefined}
      onStopSharing={stored && shareable ? handleStopSharing : undefined}
      onExport={stored ? handleExport : undefined}
      onClear={stored ? clearMessages : undefined}
      onOpenTerminal={terminalAgentId === undefined ? undefined : handleOpenTerminal}
      onDelete={stored && thread === undefined ? handleDelete : undefined}
    />
  );
}
