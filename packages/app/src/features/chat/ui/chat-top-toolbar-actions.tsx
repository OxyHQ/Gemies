import { Button } from '@oxy.so/bloom/button';
import { useTranslation } from '@/shared/i18n/use-translation';
import { useUIStore } from '@/features/chat/runtime/ui-store';
import { workspacePanelKind } from '@/features/chat/model/workspace-panel-kind';
import { AgentAvatar, type AvatarCharacter } from '@oxy.so/bloom/agent-avatar';

import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuSeparator,
  DropdownMenuSub,
  DropdownMenuSubContent,
  DropdownMenuSubTrigger,
  DropdownMenuTrigger,
} from '@oxy.so/bloom/dropdown-menu';
import { RiChat3Line } from '@oxy.so/bloom/icons/RiChat3Line';
import { RiDeleteBinLine } from '@oxy.so/bloom/icons/RiDeleteBinLine';
import { RiBookOpenLine } from '@oxy.so/bloom/icons/RiBookOpenLine';
import { RiGroupLine } from '@oxy.so/bloom/icons/RiGroupLine';
import { RiDownloadLine } from '@oxy.so/bloom/icons/RiDownloadLine';
import { RiMoreFill } from '@oxy.so/bloom/icons/RiMoreFill';
import { RiNotification3Line } from '@oxy.so/bloom/icons/RiNotification3Line';
import { RiSearchLine } from '@oxy.so/bloom/icons/RiSearchLine';
import { RiListUnordered } from '@oxy.so/bloom/icons/RiListUnordered';
import { RiEyeOffLine } from '@oxy.so/bloom/icons/RiEyeOffLine';
import { RiShare2Line } from '@oxy.so/bloom/icons/RiShare2Line';
import { RiSideBarLine } from '@oxy.so/bloom/icons/RiSideBarLine';
import { RiDashboardLine } from '@oxy.so/bloom/icons/RiDashboardLine';
import { RiDeleteBin6Line } from '@oxy.so/bloom/icons/RiDeleteBin6Line';
import { RiTerminalBoxLine } from '@oxy.so/bloom/icons/RiTerminalBoxLine';
import { confirm } from '@oxy.so/bloom/surfaces';
import React, { useRef } from 'react';

export interface ChatTopToolbarActionsProps {
  /** Keep one control visible and move secondary actions into its menu. */
  compact?: boolean;
  onOpenNotifications?: () => void;
  /** Search what was said in this thread. Absent where there is no thread. */
  onSearch?: () => void;
  /** Find words in the conversation on screen. Absent while there is nothing to find. */
  onFind?: () => void;
  /** List the conversation's turns, to jump to one. Absent while there is none. */
  onJumpToTurn?: () => void;
  /** Share a read-only link to the conversation. Absent where it cannot be shared. */
  onShare?: () => Promise<unknown>;
  /** End the conversation's share link. Offered wherever sharing is. */
  onStopSharing?: () => Promise<unknown>;
  /** Export the conversation as a Markdown document. Absent where there is no thread yet. */
  onExport?: () => void;
  /** Delete the conversation (the caller confirms). Absent where it cannot be. */
  onDelete?: () => void;
  /**
   * Empty the thread, on the server and on screen. Confirmed HERE, because
   * the dialog's promise ("cannot be undone") is this menu's; awaited, so a
   * second press while the first clear is in flight sends nothing.
   */
  onClear?: () => Promise<unknown>;
  /** Show the agent's terminal in the panel. Absent where no agent works in this chat. */
  onOpenTerminal?: () => void;
  /** The agents taking part in this conversation (not Alia), each one editable from the menu. */
  agents?: readonly ChatTopToolbarAgent[];
  /** Open one participant's editor. */
  onEditAgent?: (agentId: string) => void;
  /** Open this participant's context beside the chat, or on its own screen. */
  onOpenAgentContext?: (agentId: string) => void;
  /** Open the group picker. Absent where the screen cannot start one. */
  onStartGroup?: () => void;
}

/** A participant the menu offers to edit. */
interface ChatTopToolbarAgent {
  id: string;
  name: string;
  character: AvatarCharacter;
}

/**
 * The chat's own actions, in the container's breadcrumb row: Bloom's
 * `DropdownMenu` behind the row's "more" glyph.
 *
 * Share mints the conversation's read-only link (`POST /conversations/:id/share`,
 * `docs/agent-embedding.md` §6) and hands it on; "Stop sharing" ends it. Both are
 * offered only where the screen can honour them — never on a temporary chat. Bloom's
 * `AgentChatActions` always draws a share button, which is why this is a menu of
 * Alia's real actions instead.
 *
 * It also shows and hides the right panel, which otherwise opens only when the
 * agent starts working. Shown from here, it is the workspace: the files Alia
 * wrote in this chat, or the gallery when the newest is an image.
 *
 * Memoised with stable callbacks: the screen that owns it re-renders on every
 * streamed token.
 */
export const ChatTopToolbarActions = React.memo(function ChatTopToolbarActions({
  compact = false,
  onOpenNotifications,
  onSearch,
  onFind,
  onJumpToTurn,
  onShare,
  onStopSharing,
  onExport,
  onDelete,
  onClear,
  onOpenTerminal,
  agents,
  onEditAgent,
  onOpenAgentContext,
  onStartGroup,
}: ChatTopToolbarActionsProps) {
  const { t } = useTranslation();
  /** Held while a clear is in flight, so the item cannot start a second one. */
  const clearing = useRef(false);
  /** Held while a share or a revoke is in flight, so a second press mints nothing. */
  const sharing = useRef(false);
  const once = (run: (() => Promise<unknown>) | undefined) => async () => {
    if (run === undefined || sharing.current) return;
    sharing.current = true;
    try {
      await run();
    } finally {
      sharing.current = false;
    }
  };
  const handleClear = async () => {
    if (onClear === undefined || clearing.current) return;
    clearing.current = true;
    try {
      const ok = await confirm({
        title: t('chatTopToolbar.clearConfirmTitle'),
        description: t('chatTopToolbar.clearConfirmDescription'),
        confirmLabel: t('chatTopToolbar.clear'),
        cancelLabel: t('common.cancel'),
        destructive: true,
      });
      // Cancelling changes nothing: no request, no local reset. A refusal is
      // reported by the owner of the thread.
      if (ok) await onClear();
    } finally {
      clearing.current = false;
    }
  };
  const panelOpen = useUIStore((s) => s.rightPanel !== null);
  const togglePanel = () => {
    const { setRightPanel, canvasArtifacts } = useUIStore.getState();
    if (panelOpen) setRightPanel(null);
    else
      setRightPanel(workspacePanelKind(null, canvasArtifacts) === 'gallery' ? 'gallery' : 'canvas');
  };
  const onlyAgent = agents?.length === 1 ? agents[0] : undefined;
  return (
    <Button.Group accessibilityLabel={t('chatTopToolbar.chatActions')}>
      {!compact && onlyAgent && onOpenAgentContext ? (
        <Button
          iconOnly
          leadingIcon={RiBookOpenLine}
          title={t('agents.context.title')}
          accessibilityLabel={t('chatTopToolbar.contextNamed', { name: onlyAgent.name })}
          onPress={() => onOpenAgentContext(onlyAgent.id)}
        />
      ) : null}
      {compact || onShare === undefined ? null : (
        <Button
          iconOnly
          leadingIcon={RiShare2Line}
          accessibilityLabel={t('chatTopToolbar.share')}
          onPress={() => void once(onShare)()}
        />
      )}
      <DropdownMenu>
        <DropdownMenuTrigger asChild label={t('chatTopToolbar.moreOptions')}>
          <Button
            iconOnly
            leadingIcon={RiMoreFill}
            accessibilityLabel={t('chatTopToolbar.moreOptions')}
          />
        </DropdownMenuTrigger>
        <DropdownMenuContent align="end">
          {agents === undefined || agents.length === 0 || onEditAgent === undefined ? null : (
            <>
              <DropdownMenuLabel>{t('chatTopToolbar.inThisConversation')}</DropdownMenuLabel>
              {agents.map((agent) => (
                <DropdownMenuItem
                  key={agent.id}
                  onPress={() => onEditAgent(agent.id)}
                  leading={<AgentAvatar character={agent.character} size={20} />}
                >
                  {t('chatTopToolbar.editNamed', { name: agent.name })}
                </DropdownMenuItem>
              ))}
            </>
          )}
          {(compact || onlyAgent === undefined) && onOpenAgentContext !== undefined
            ? agents?.map((agent) => (
                <DropdownMenuItem
                  key={`context-${agent.id}`}
                  onPress={() => onOpenAgentContext(agent.id)}
                  leading={<AgentAvatar character={agent.character} size={20} />}
                >
                  {t('chatTopToolbar.contextNamed', { name: agent.name })}
                </DropdownMenuItem>
              ))
            : null}
          {onOpenNotifications ? (
            <DropdownMenuItem
              onPress={onOpenNotifications}
              leading={<RiNotification3Line size="sm" />}
            >
              {t('sidebar.notifications')}
            </DropdownMenuItem>
          ) : null}
          {onStartGroup === undefined ? null : (
            <DropdownMenuItem onPress={onStartGroup} leading={<RiGroupLine size="sm" />}>
              {t('chatTopToolbar.startGroup')}
            </DropdownMenuItem>
          )}
          <DropdownMenuSub>
            <DropdownMenuSubTrigger leading={<RiChat3Line size="sm" />}>
              {t('chatTopToolbar.conversationMenu')}
            </DropdownMenuSubTrigger>
            <DropdownMenuSubContent label={t('chatTopToolbar.conversationMenu')}>
              {onSearch === undefined ? null : (
                <DropdownMenuItem onPress={onSearch} leading={<RiSearchLine size="sm" />}>
                  {t('chatTopToolbar.searchThread')}
                </DropdownMenuItem>
              )}
              {onFind === undefined ? null : (
                <DropdownMenuItem onPress={onFind} leading={<RiSearchLine size="sm" />}>
                  {t('chatTopToolbar.findInConversation')}
                </DropdownMenuItem>
              )}
              {onJumpToTurn === undefined ? null : (
                <DropdownMenuItem onPress={onJumpToTurn} leading={<RiListUnordered size="sm" />}>
                  {t('chatTopToolbar.jumpToTurn')}
                </DropdownMenuItem>
              )}
              <DropdownMenuItem onPress={togglePanel} leading={<RiSideBarLine size="sm" />}>
                {panelOpen ? t('chatTopToolbar.hidePanel') : t('chatTopToolbar.showPanel')}
              </DropdownMenuItem>
              {onOpenTerminal === undefined ? null : (
                <DropdownMenuItem
                  onPress={onOpenTerminal}
                  leading={<RiTerminalBoxLine size="sm" />}
                >
                  {t('chatTopToolbar.agentTerminal')}
                </DropdownMenuItem>
              )}
              <DropdownMenuItem
                onPress={() => useUIStore.getState().setRightPanel('credits')}
                leading={<RiDashboardLine size="sm" />}
              >
                {t('chatTopToolbar.usage')}
              </DropdownMenuItem>
            </DropdownMenuSubContent>
          </DropdownMenuSub>
          {onShare || onStopSharing || onExport ? (
            <DropdownMenuSub>
              <DropdownMenuSubTrigger leading={<RiShare2Line size="sm" />}>
                {t('chatTopToolbar.sharingMenu')}
              </DropdownMenuSubTrigger>
              <DropdownMenuSubContent label={t('chatTopToolbar.sharingMenu')}>
                {onShare ? (
                  <DropdownMenuItem
                    onPress={() => void once(onShare)()}
                    leading={<RiShare2Line size="sm" />}
                  >
                    {t('chatTopToolbar.share')}
                  </DropdownMenuItem>
                ) : null}
                {onStopSharing === undefined ? null : (
                  <DropdownMenuItem
                    onPress={() => void once(onStopSharing)()}
                    leading={<RiEyeOffLine size="sm" />}
                  >
                    {t('chatTopToolbar.stopSharing')}
                  </DropdownMenuItem>
                )}
                {onExport === undefined ? null : (
                  <DropdownMenuItem onPress={onExport} leading={<RiDownloadLine size="sm" />}>
                    {t('chat.exportMarkdown')}
                  </DropdownMenuItem>
                )}
              </DropdownMenuSubContent>
            </DropdownMenuSub>
          ) : null}
          {onClear === undefined && onDelete === undefined ? null : <DropdownMenuSeparator />}
          {onClear === undefined ? null : (
            <DropdownMenuItem
              tone="danger"
              onPress={() => void handleClear()}
              leading={<RiDeleteBin6Line size="sm" />}
            >
              {t('chatTopToolbar.clearConversation')}
            </DropdownMenuItem>
          )}
          {onDelete === undefined ? null : (
            <DropdownMenuItem
              tone="danger"
              onPress={onDelete}
              leading={<RiDeleteBinLine size="sm" />}
            >
              {t('chat.deleteConversation')}
            </DropdownMenuItem>
          )}
        </DropdownMenuContent>
      </DropdownMenu>
    </Button.Group>
  );
});
