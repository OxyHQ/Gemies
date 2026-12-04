import { type SidebarSession, useSidebarField, useSidebarSession } from './sidebar-session';
import {
  agentsOutsideSpaces,
  SPACE_ADD_KEY,
  SPACE_KEY,
  type SpacePlan,
} from '@/features/spaces/model/space-rows';
import { FolderRowsSkeleton } from '@/shared/ui/skeletons/folder-rows-skeleton';
import { useSidebarSpaces } from '@/shell/use-sidebar-spaces';
import {
  AliaRowMenu,
  GemieRowMenu,
  type GemieRowPin,
  useGemieRowHandlers,
} from '@/shell/sidebar-gemie-menu';
import { PinnedGemies, type PinnedGemieItem } from '@/shell/pinned-gemies';
import { InviteDialog } from '@/features/onboarding/ui/invite-dialog';
import {
  ProjectEditDialog,
  type ProjectEditValues,
} from '@/features/projects/ui/project-edit-dialog';
import { useAliaSettings } from '@/features/settings/ui/settings-context';
import {
  ConversationMenu,
  FolderMenu,
  FolderNameDialog,
  NewCollectionAction,
  MoreTrigger,
  ProjectMenu,
  RenameConversationDialog,
  StreamingIndicator,
} from '@/shell/sidebar-menus';
import { agentDisplayName, agentIdentityMatches } from '@/features/agents/model/identity';
import {
  agentChatRoute,
  savedChatRoute,
  conversationPath,
  gemieOfThreadPath,
  gemieThreadAddress,
} from '@/shared/routing/agent-address';
import type { Agent } from '@/shared/contracts/agents';
import { formatRelativeTime } from '@/shared/format/relative-time';
import { AliaLightMark, readAgentCharacter } from '@gemies/sdk';
import { ALIA_GEMIE_ID, type Conversation } from '@gemies/sdk/model';
import {
  useConversationStore,
  useConversations,
  useDeleteConversation,
  usePrefetchConversation,
  useRenameConversation,
} from '@gemies/sdk/runtime';
import { defaultGemie } from '@/features/agents/model/default-gemie';
import {
  useDefaultGemiePreference,
  useSetDefaultGemie,
} from '@/features/agents/runtime/use-default-gemie';
import { useMyAgents } from '@/features/agents/runtime/use-my-agents';
import {
  EMPTY_PINNED_GEMIES,
  MAX_PINNED_GEMIES,
  usePinnedGemiesStore,
} from '@/features/agents/runtime/pinned-gemies-store';
import { usePrefetchAgentThread } from '@/features/agents/runtime/use-agent-thread';
import { useTranslation } from '@/shared/i18n/use-translation';
import { conversationDestination } from '@/shared/routing/ConversationDestination.bloom';
import { sidebarSections } from '@/shell/sidebar-history';
import { sidebarConversations } from '@/shell/sidebar-conversations';
import { useUIStore } from '@/features/chat/runtime/ui-store';
import {
  type Folder,
  type Project,
  useAccountCollections,
} from '@/features/projects/runtime/collections';
import { AvatarSelection } from '@oxy.so/bloom/avatar';
import { useFloatingControlMetrics } from '@oxy.so/bloom/bottom-toolbar';
import { sidebarBottomToolbarControls } from './sidebar-bottom-toolbar-controls';
import { AgentAvatarSelection } from '@oxy.so/bloom/agent-avatar';
import { useAiChatShellActions } from '@oxy.so/bloom/ai-chat';
import { useScreenVisible } from '@oxy.so/bloom/screen';
import { AgentRowAvatar, reactAgentRow } from '@/shell/agent-row-avatar';
import { groupRowIdentity } from '@/shell/sidebar-group-avatar';
import { useHoverIntent } from '@/shell/hover-intent';
import { sidebarCreateOptions } from '@/shell/sidebar-create-options';
import {
  sidebarSelectionActions,
  type SidebarSelectionActions,
  type SidebarSelectionDeleteTarget,
  type SidebarSelectionPinTarget,
  useSidebarSelectionBatch,
} from '@/shell/sidebar-selection-actions';
import {
  ConversationSidebar,
  type ConversationSidebarProps,
} from '@oxy.so/bloom/conversation-sidebar';
import { useNewAgentConversation } from '@/features/agents/runtime/use-new-agent-conversation';
import { RiFolderLine } from '@oxy.so/bloom/icons/RiFolderLine';
import { RiFolderOpenLine } from '@oxy.so/bloom/icons/RiFolderOpenLine';
import { RiPushpinLine } from '@oxy.so/bloom/icons/RiPushpinLine';
import { RiCustomerServiceLine } from '@oxy.so/bloom/icons/RiCustomerServiceLine';
import { RiFileTextLine } from '@oxy.so/bloom/icons/RiFileTextLine';
import { RiGiftLine } from '@oxy.so/bloom/icons/RiGiftLine';
import { RiPlugLine } from '@oxy.so/bloom/icons/RiPlugLine';
import { RiSettings4Line } from '@oxy.so/bloom/icons/RiSettings4Line';
import { RiShieldLine } from '@oxy.so/bloom/icons/RiShieldLine';
import { RiSmartphoneLine } from '@oxy.so/bloom/icons/RiSmartphoneLine';
import type {
  SidebarNavItem,
  SidebarProps,
  SidebarTree,
  SidebarTreeItem,
} from '@oxy.so/bloom/sidebar';
import * as Skeleton from '@oxy.so/bloom/skeleton';
import { confirm } from '@oxy.so/bloom/surfaces';
import { toast } from '@oxy.so/bloom/toast';
import { ProfileButton, useAuth, useOxy } from '@oxy.so/services/ui/client';
import { usePathname, useRouter } from 'expo-router';
import { GemiesMark } from '@/shared/ui/gemies-mark';
import React from 'react';
import {
  Linking,
  Pressable,
  Text,
  Platform,
  View,
  type NativeScrollEvent,
  type NativeSyntheticEvent,
} from 'react-native';
import { Badge } from '@oxy.so/bloom/badge';
import { Button } from '@oxy.so/bloom/button';
import { Checkbox } from '@oxy.so/bloom/checkbox';
import { RiCloseLine } from '@oxy.so/bloom/icons/RiCloseLine';
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem } from '@oxy.so/bloom/dropdown-menu';
import { type ActorActivityEntry, useRealtimeActivityStore } from '@gemies/sdk/realtime';

const SUPPORT_URL = 'https://oxy.so/help';
const PRIVACY_URL = 'https://oxy.so/legal/privacy';
const TERMS_URL = 'https://oxy.so/legal/terms';

/** Tree keys of agent rows: `agent:<id>`. Chat rows are keyed by conversation id. */
const AGENT_KEY = 'agent:';
/** Alia's row: the official gemie everybody has (ADR 0034), first among the person's own. */
const ALIA_KEY = 'gemie:alia';

/**
 * Alia's sidebar is Bloom's `ConversationSidebar`, the one the multi-agent chat
 * draws: search, the agents' catalogue and a "+" menu on top, then ONE flat list
 * — the agents, and the chats that are not filed anywhere, pinned and favourites
 * first, newest after — each row with the avatar of who is in it and a context
 * menu. Projects and folders are a tree of their own under the primary rows, for
 * the chats filed in them; the account is the foot. Only the data is Alia's. The
 * dialogs the menus open sit beside the sidebar.
 */
/** A contact row's picture: Bloom gives a tree row with a description a 36px leading box (`tree.avatar`, size `md`). */
const AGENT_ROW_AVATAR = 36;

export interface AliaSidebarProps {
  session?: SidebarSession;
  /** The drawer copy the shell shows below `lg` (the template's `mobile surface="plain"`). */
  mobile?: boolean;
  /**
   * What the shell resolved for the in-flow sidebar (`collapsed`, `onCollapsedChange`, `variant`...):
   * spread into Bloom's sidebar, so its collapse control resizes the shell's track and the
   * conversation takes the room. Nothing of it is kept here.
   */
  shell?: SidebarProps;
}

export const Sidebar = React.memo(function Sidebar({
  mobile,
  shell,
  session: provided,
}: AliaSidebarProps) {
  const session = useSidebarSession(provided);
  const { props, dialogs } = useSidebarProps(session);
  return (
    <>
      <SidebarView props={props} mobile={mobile} shell={shell} session={session} />
      {dialogs}
    </>
  );
});

type SidebarViewProps = ConversationSidebarProps & {
  pinnedGemies?: Pick<React.ComponentProps<typeof PinnedGemies>, 'items' | 'onOpen'>;
  sectionMenus?: ReadonlyMap<string, React.ReactNode>;
  onSelectionActions?: SidebarSelectionActions;
};

/** The app's sidebar presentation, shared by its live data and isolated visual fixtures. */
export function SidebarView({
  props: { pinnedGemies, sectionMenus, onSelectionActions, ...props },
  mobile,
  shell,
  session: provided,
}: AliaSidebarProps & { props: SidebarViewProps }) {
  const { t } = useTranslation();
  const session = useSidebarSession(provided);
  const selectedKeys = useSidebarField(session, 'selectedKeys');
  const { setSelectedKeys } = session.getState();
  const selecting = selectedKeys.size > 0;
  const setChecked = React.useCallback(
    (key: string, checked: boolean) => {
      setSelectedKeys((current) => {
        if (current.has(key) === checked) return current;
        const next = new Set(current);
        if (checked) next.add(key);
        else next.delete(key);
        return next;
      });
    },
    [setSelectedKeys],
  );
  const clearSelection = React.useCallback(() => setSelectedKeys(new Set()), [setSelectedKeys]);
  const selection = React.useMemo(() => {
    const sections = props.tree ? ('label' in props.tree ? [props.tree] : props.tree) : [];
    const selectable = new Map<string, { label: string; menu: React.ReactNode }>();
    const decorateRows = (
      items: readonly SidebarTreeItem[] | undefined,
      compactChats: boolean,
    ): readonly SidebarTreeItem[] | undefined =>
      items?.map((item) => {
        const children = item.items && { items: decorateRows(item.items, compactChats) };
        if (item.disabled || (!item.contextMenu && !item.renderSelectionIndicator)) {
          return children ? { ...item, ...children } : item;
        }
        selectable.set(item.key, { label: item.label, menu: item.contextMenu });
        const onCheckedChange = (checked: boolean) => setChecked(item.key, checked);
        const titleOnly = compactChats || (!item.leading && !item.description && !item.expandable);
        return {
          ...item,
          ...children,
          onLongPress: () => onCheckedChange(true),
          ...(selecting || !titleOnly
            ? { checked: selectedKeys.has(item.key), selecting, onCheckedChange }
            : {}),
          ...(!selecting && {
            contextMenu: (
              <>
                <DropdownMenuItem onPress={() => onCheckedChange(true)}>
                  {t(compactChats ? 'sidebar.selectChat' : 'sidebar.selectItem')}
                </DropdownMenuItem>
                {item.contextMenu}
              </>
            ),
          }),
        };
      });
    const tree = sections.map((section) => {
      const key = section.key ?? section.label;
      const menu = sectionMenus?.get(key);
      const onCheckedChange = (checked: boolean) => setChecked(key, checked);
      if (menu) selectable.set(key, { label: section.label, menu });
      return {
        ...section,
        items: decorateRows(section.items, key === 'chats'),
        folders: section.folders?.map((folder) => ({
          ...folder,
          items: decorateRows(folder.items, false) ?? [],
        })),
        ...(menu && {
          actions: (
            <>
              {selecting ? (
                <Checkbox
                  accessibilityLabel={section.label}
                  checked={selectedKeys.has(key)}
                  onCheckedChange={onCheckedChange}
                />
              ) : null}
              <DropdownMenu>
                <MoreTrigger label={t('spaces.options', { name: section.label })} />
                <DropdownMenuContent minWidth={190}>
                  {!selecting ? (
                    <DropdownMenuItem onPress={() => onCheckedChange(true)}>
                      {t('sidebar.selectItem')}
                    </DropdownMenuItem>
                  ) : null}
                  {menu}
                </DropdownMenuContent>
              </DropdownMenu>
            </>
          ),
        }),
      };
    });
    return { tree, selectable };
  }, [props.tree, sectionMenus, selectedKeys, selecting, setChecked, t]);

  const selected = [...selectedKeys].flatMap((key) => {
    const item = selection.selectable.get(key);
    return item ? [{ key, ...item }] : [];
  });
  const batch = useSidebarSelectionBatch(session, selected, onSelectionActions, (completed) =>
    setSelectedKeys((current) => new Set([...current].filter((key) => !completed.has(key)))),
  );
  React.useEffect(() => {
    // Optimistic mutations can hide a selected row until the server accepts it or rolls it back.
    if (batch.pending || ![...selectedKeys].some((key) => !selection.selectable.has(key))) return;
    setSelectedKeys(
      (current) => new Set([...current].filter((key) => selection.selectable.has(key))),
    );
  }, [batch.pending, selection.selectable, selectedKeys, setSelectedKeys]);

  const single = selected.length === 1 ? selected[0] : undefined;
  const searching = Boolean(props.query?.trim());
  const shortcuts =
    !searching && pinnedGemies && pinnedGemies.items.length > 0 ? (
      <PinnedGemies
        {...pinnedGemies}
        label={t('sidebar.pinnedGemies')}
        selection={{ selectable: selection.selectable, selectedKeys, setChecked }}
      />
    ) : undefined;
  const beforeTree = !searching ? (props.beforeTree ?? shortcuts) : undefined;
  const selectionMenu =
    selected.length > 1 ? (
      <DropdownMenu>
        <MoreTrigger size="sm" appearance="subtle" label={t('sidebar.selection.options')} />
        <DropdownMenuContent>
          {batch.canPin ? (
            <DropdownMenuItem disabled={batch.pending} onPress={() => void batch.setPinned()}>
              {t(batch.pin ? 'sidebar.selection.pinChats' : 'sidebar.selection.unpinChats')}
            </DropdownMenuItem>
          ) : null}
          {batch.deleteCount > 0 ? (
            <DropdownMenuItem
              tone="danger"
              disabled={batch.pending}
              onPress={() => void batch.askDelete()}
            >
              {batch.deleteCount === selected.length
                ? t('sidebar.selection.delete')
                : t('sidebar.selection.deleteItems', { count: batch.deleteCount })}
            </DropdownMenuItem>
          ) : null}
          <DropdownMenuItem disabled={batch.pending} onPress={clearSelection}>
            {t('sidebar.selection.clear')}
          </DropdownMenuItem>
        </DropdownMenuContent>
      </DropdownMenu>
    ) : single?.menu && !batch.pending ? (
      <DropdownMenu>
        <MoreTrigger
          size="sm"
          appearance="subtle"
          label={t('agents.options', { name: single.label })}
        />
        <DropdownMenuContent>{single.menu}</DropdownMenuContent>
      </DropdownMenu>
    ) : undefined;
  return (
    <ConversationSidebar
      {...props}
      {...(mobile ? { mobile: true, surface: 'plain' as const } : shell)}
      renderBottomToolbarControls={sidebarBottomToolbarControls}
      labels={{ ...props.labels, newItem: t('sidebar.newItem') }}
      tree={selection.tree}
      onQueryChange={(query) => {
        clearSelection();
        props.onQueryChange?.(query);
      }}
      contextualTopToolbar={
        selected.length > 0
          ? {
              title: single?.label ?? t('sidebar.selectionCount', { count: selected.length }),
              leading: (
                <Button
                  icon={RiCloseLine}
                  iconOnly
                  size="sm"
                  tone="neutral"
                  appearance="subtle"
                  accessibilityLabel={t('common.cancel')}
                  disabled={batch.pending}
                  onPress={clearSelection}
                />
              ),
              actions: selectionMenu,
            }
          : undefined
      }
      beforeTree={beforeTree}
    />
  );
}

function useSidebarProps(session: SidebarSession) {
  const router = useRouter();
  const pathname = usePathname();
  const path = React.useMemo(() => conversationPath(pathname), [pathname]);
  const currentPath = React.useRef(path);
  currentPath.current = path;
  const closeNav = useAiChatShellActions()?.closeNav;
  const sidebarVisible = useScreenVisible();
  const settings = useAliaSettings();
  const prefetchConversation = usePrefetchConversation();
  const prefetchAgentThread = usePrefetchAgentThread();
  const onHoverIntent = useHoverIntent();
  const { t } = useTranslation();
  const streamingChatId = useConversationStore((state) => state.streamingConversationId);
  // Who is doing what, live, on every row ("Pepe is typing…"): the account's realtime activity.
  const activity = useSidebarActivity();
  const {
    conversations: listed,
    list: heldList,
    more: fetchNextPage,
    hasMore: hasNextPage,
    isFetching,
    isLoading,
    status,
    refresh: refetch,
  } = useConversations();
  // A page read (or a refresh behind a list that is already drawn), as the SDK's own lists say it.
  const isFetchingNextPage = isFetching && heldList !== undefined;
  const isError = status === 'error';
  const {
    value: myAgents,
    isLoading: agentsPending,
    status: agentsStatus,
    refresh: retryAgents,
  } = useMyAgents();
  const agentsById = React.useMemo(
    () => new Map((myAgents ?? []).map((agent) => [agent._id, agent])),
    [myAgents],
  );
  const agentsError = agentsStatus === 'error';
  const { isAuthenticated, user } = useOxy();
  const { value: preferredGemie } = useDefaultGemiePreference();
  const selectedDefault = React.useMemo(
    () => defaultGemie(myAgents, preferredGemie)?._id,
    [myAgents, preferredGemie],
  );
  const setDefaultGemie = useSetDefaultGemie(() => toast.error(t('sidebar.defaultGemieFailed')));
  const gemiePins = usePinnedGemiesStore();
  const canManagePins = isAuthenticated && gemiePins.ready && gemiePins.accountId === user?.id;
  const pinnedGemieIds = canManagePins ? gemiePins.pinnedIds : EMPTY_PINNED_GEMIES;
  const { setGemiePinned, prunePinnedGemies } = gemiePins;

  React.useEffect(() => {
    if (!canManagePins || agentsStatus !== 'success' || !myAgents || pinnedGemieIds.length === 0) {
      return;
    }
    const available = { has: (id: string) => id === ALIA_GEMIE_ID || agentsById.has(id) };
    if (pinnedGemieIds.some((id) => !available.has(id))) void prunePinnedGemies(available);
  }, [agentsById, agentsStatus, canManagePins, myAgents, pinnedGemieIds, prunePinnedGemies]);

  const pinMenuFor = React.useCallback(
    (agentId: string): GemieRowPin | undefined => {
      if (!canManagePins) return undefined;
      return {
        pinned: pinnedGemieIds.includes(agentId),
        full: pinnedGemieIds.length >= MAX_PINNED_GEMIES,
        onChange: (pinned) => {
          void setGemiePinned(agentId, pinned).then((result) => {
            if (result === 'full')
              toast.error(t('sidebar.gemiePinLimit', { count: MAX_PINNED_GEMIES }));
            if (result === 'failed') toast.error(t('sidebar.gemiePinFailed'));
          });
        },
      };
    },
    [canManagePins, pinnedGemieIds, setGemiePinned, t],
  );
  const spacesUi = useSidebarSpaces({ enabled: isAuthenticated, agents: myAgents });
  const gemieHandlers = useGemieRowHandlers(spacesUi.move);
  const { signIn } = useAuth();
  // Folders, projects, pins and favourites: the account's, the same on every device.
  const {
    projects,
    toggleProject,
    createProject,
    updateProject,
    deleteProject,
    addConversationToProject,
    removeConversationFromProject,
    folders,
    createFolder,
    updateFolder,
    deleteFolder,
    toggleFolder,
    addConversationToFolder,
    removeConversationFromFolder,
    deleteCollection,
    pinnedIds,
    setPinned,
    togglePin,
    favoriteIds,
    toggleFavorite,
  } = useAccountCollections();
  // `run` is stable across renders; the action's view is not, and the
  // tree's rows (and their memoised menus) depend on this.
  const { run: deleteConversation } = useDeleteConversation();
  const { run: deleteServerConversation } = useDeleteConversation({
    remoteOnly: true,
    reportFailure: false,
  });
  const renameConversation = useRenameConversation();
  const [renaming, setRenaming] = React.useState<Conversation | null>(null);
  const [projectDialogOpen, setProjectDialogOpen] = React.useState(false);
  const [editingProject, setEditingProject] = React.useState<Project | null>(null);
  const [folderDialog, setFolderDialog] = React.useState<{ folder?: Folder } | null>(null);
  const [inviteOpen, setInviteOpen] = React.useState(false);
  const searchQuery = useSidebarField(session, 'query');
  const searchOpen = useSidebarField(session, 'searchOpen');
  const { setQuery, setSearchOpen } = session.getState();

  const go = React.useCallback(
    (href: Parameters<typeof router.push>[0]) => {
      closeNav?.();
      router.push(href);
    },
    [router, closeNav],
  );

  const {
    chats: chatConversations,
    groups: groupConversations,
    rooms: spaceRooms,
  } = React.useMemo(() => sidebarConversations(listed, spacesUi.spaces), [listed, spacesUi.spaces]);

  const leaveDeletedConversation = React.useCallback(
    (id: string) => {
      const current = currentPath.current;
      if (current.kind === 'conversation' && current.segment === id) router.replace('/(app)');
    },
    [router],
  );
  const removeBatchConversation = React.useCallback(
    async (id: string) => {
      await deleteServerConversation(id);
      leaveDeletedConversation(id);
    },
    [deleteServerConversation, leaveDeletedConversation],
  );
  const deleteGemie = gemieHandlers.deleteGemie;
  const deleteSpace = spacesUi.deleteSidebarSpace;
  const onSelectionActions = React.useMemo(
    () =>
      sidebarSelectionActions(() => {
        const targets = new Map<
          string,
          SidebarSelectionDeleteTarget & { pin?: SidebarSelectionPinTarget }
        >();
        if (!isAuthenticated || !user?.id) return targets;
        for (const conversation of groupConversations) {
          targets.set(conversation.id, {
            key: conversation.id,
            label: conversation.title,
            kind: 'chat',
            run: () => removeBatchConversation(conversation.id),
          });
        }
        const pinnedChats = new Set(pinnedIds);
        for (const conversation of chatConversations) {
          targets.set(conversation.id, {
            key: conversation.id,
            label: conversation.title,
            kind: 'chat',
            run: () => removeBatchConversation(conversation.id),
            pin: {
              key: conversation.id,
              pinned: pinnedChats.has(conversation.id),
              run: (pinned) => setPinned(conversation.id, pinned),
            },
          });
        }
        for (const agent of myAgents ?? []) {
          // Third-party Gemies belong to their creator. External Gemies are removed by revoking
          // their computer's link, which is a separate operation.
          if (agent._id === ALIA_GEMIE_ID || agent.author !== user.id || agent.external) continue;
          const key = `${AGENT_KEY}${agent._id}`;
          targets.set(key, {
            key,
            label: agentDisplayName(agent),
            kind: 'gemie',
            run: () => deleteGemie(agent),
          });
        }
        for (const space of spacesUi.spaces) {
          const key = `${SPACE_KEY}${space.id}`;
          targets.set(key, {
            key,
            label: space.name,
            kind: 'space',
            run: () => deleteSpace(space),
          });
        }
        for (const collection of [...projects, ...folders]) {
          const key = `${collection.kind}:${collection.id}`;
          targets.set(key, {
            key,
            label: collection.name,
            kind: collection.kind,
            run: () => deleteCollection(collection.id),
          });
        }
        return targets;
      }),
    [
      isAuthenticated,
      user?.id,
      chatConversations,
      groupConversations,
      myAgents,
      spacesUi.spaces,
      projects,
      folders,
      removeBatchConversation,
      deleteGemie,
      deleteSpace,
      deleteCollection,
      pinnedIds,
      setPinned,
    ],
  );
  const openConversation = React.useCallback(
    (id: string) => {
      // The chat renders at once from the row the list holds (the SDK's conversation shows a held
      // row without messages while it is read).
      onHoverIntent(() => prefetchConversation(id), 'select');
      closeNav?.();
      router.replace(savedChatRoute(id));
    },
    [router, onHoverIntent, prefetchConversation, closeNav],
  );

  /**
   * File a chat in one project or one folder, or in neither. A chat is filed in
   * one place at most: out of every other project and folder, then into this.
   */
  const fileConversation = React.useCallback(
    async (conversationId: string, target: { project?: string; folder?: string }) => {
      for (const project of projects) {
        if (project.id !== target.project && project.conversationIds.includes(conversationId)) {
          await removeConversationFromProject(project.id, conversationId);
        }
      }
      for (const folder of folders) {
        if (folder.id !== target.folder && folder.conversationIds.includes(conversationId)) {
          await removeConversationFromFolder(folder.id, conversationId);
        }
      }
      if (target.project) await addConversationToProject(target.project, conversationId);
      if (target.folder) await addConversationToFolder(target.folder, conversationId);
    },
    [
      projects,
      folders,
      addConversationToProject,
      removeConversationFromProject,
      addConversationToFolder,
      removeConversationFromFolder,
    ],
  );
  const moveConversation = React.useCallback(
    (conversationId: string, projectId: string | null) =>
      fileConversation(conversationId, { project: projectId ?? undefined }),
    [fileConversation],
  );
  const moveConversationToFolder = React.useCallback(
    (conversationId: string, folderId: string | null) =>
      fileConversation(conversationId, { folder: folderId ?? undefined }),
    [fileConversation],
  );

  const askDeleteConversation = React.useCallback(
    async (conv: Conversation) => {
      const ok = await confirm({
        title: t('sidebar.deleteChatTitle'),
        description: t('sidebar.deleteChatDescription', {
          title: conv.title || t('sidebar.newConversation'),
        }),
        confirmLabel: t('common.delete'),
        destructive: true,
      });
      if (!ok) return;
      // A failed delete has already said so (the mutation's toast); the chat stays.
      const deleted = await deleteConversation(conv.id).then(
        () => true,
        () => false,
      );
      // Its pin, favourite and folder go with it on the server, which says so to every device.
      if (!deleted) return;
      // Deleting the open chat leaves nothing to show; start a new one.
      leaveDeletedConversation(conv.id);
    },
    [t, deleteConversation, leaveDeletedConversation],
  );

  const askDeleteProject = React.useCallback(
    async (project: Project) => {
      const ok = await confirm({
        title: t('sidebar.deleteProjectTitle'),
        description: t('sidebar.deleteProjectDescription', { name: project.name }),
        confirmLabel: t('common.delete'),
        destructive: true,
      });
      if (ok) await deleteProject(project.id);
    },
    [t, deleteProject],
  );

  const askDeleteFolder = React.useCallback(
    async (folder: Folder) => {
      const ok = await confirm({
        title: t('sidebar.deleteFolderTitle'),
        description: t('sidebar.deleteFolderDescription', { name: folder.name }),
        confirmLabel: t('common.delete'),
        destructive: true,
      });
      if (ok) await deleteFolder(folder.id);
    },
    [t, deleteFolder],
  );

  const renameFolder = React.useCallback((folder: Folder) => setFolderDialog({ folder }), []);

  const saveFolder = React.useCallback(
    (name: string, folder: Folder | undefined) => {
      if (folder) void updateFolder(folder.id, { name });
      else void createFolder(name);
    },
    [createFolder, updateFolder],
  );

  const openAlia = React.useCallback(() => {
    closeNav?.();
    router.replace('/(app)');
  }, [closeNav, router]);

  const openAgent = React.useCallback(
    (agent: NonNullable<typeof myAgents>[number]) => {
      onHoverIntent(
        () => prefetchAgentThread(gemieThreadAddress(agent), Boolean(agent.lastMessage?.trim())),
        'select',
      );
      closeNav?.();
      router.push(agentChatRoute(agent));
    },
    [router, closeNav, onHoverIntent, prefetchAgentThread],
  );

  const openProjectDialog = React.useCallback((project: Project | null) => {
    setEditingProject(project);
    setProjectDialogOpen(true);
  }, []);

  const saveProject = React.useCallback(
    async (values: ProjectEditValues) => {
      setProjectDialogOpen(false);
      if (editingProject) {
        await updateProject(editingProject.id, values);
      } else {
        await createProject(values.name, values.description, undefined, values.color);
      }
    },
    [editingProject, updateProject, createProject],
  );

  const pinnedChats = React.useMemo(() => new Set(pinnedIds), [pinnedIds]);
  const favoriteChats = React.useMemo(() => new Set(favoriteIds), [favoriteIds]);
  const row = React.useCallback(
    (conv: Conversation): SidebarTreeItem => {
      const streaming = streamingChatId === conv.id || activity.inConversation(conv.id) !== null;
      const unread = conv.unreadCount ?? 0;
      const menu = isAuthenticated ? (
        <ConversationMenu
          conversation={conv}
          projects={projects}
          folders={folders}
          pinned={pinnedChats.has(conv.id)}
          favorite={favoriteChats.has(conv.id)}
          onRename={setRenaming}
          onTogglePin={togglePin}
          onToggleFavorite={toggleFavorite}
          onMove={moveConversation}
          onMoveToFolder={moveConversationToFolder}
          onDelete={askDeleteConversation}
        />
      ) : null;
      return {
        key: conv.id,
        label: conv.title || t('sidebar.newConversation'),
        // A pinned chat says so with its glyph; the rest are title-only.
        icon: pinnedChats.has(conv.id) ? RiPushpinLine : undefined,
        meta: shortTime(new Date(conv.updatedAt)),
        onPrefetch: () => onHoverIntent(() => prefetchConversation(conv.id)),
        contextMenu: menu ?? undefined,
        actions:
          streaming || unread > 0 ? (
            <View style={{ flexDirection: 'row', alignItems: 'center' }}>
              {streaming ? <StreamingIndicator /> : null}
              {unread > 0 ? <UnreadBadge count={unread} /> : null}
            </View>
          ) : undefined,
      };
    },
    [
      prefetchConversation,
      onHoverIntent,
      t,
      isAuthenticated,
      streamingChatId,
      activity,
      projects,
      folders,
      pinnedChats,
      favoriteChats,
      togglePin,
      toggleFavorite,
      moveConversation,
      moveConversationToFolder,
      askDeleteConversation,
    ],
  );

  const sections = React.useMemo(
    () =>
      sidebarSections({
        conversations: chatConversations,
        projects,
        folders,
        pinnedIds,
        favoriteIds,
      }),
    [chatConversations, projects, folders, pinnedIds, favoriteIds],
  );

  /** One agent as a contact row: the flat list and every space folder draw it the same way. */
  const agentRow = React.useCallback(
    (agent: Agent): SidebarTreeItem => {
      const character = readAgentCharacter(agent.character, agent.color);
      return {
        // Handles may be unresolved or missing; the database id is stable and unique.
        key: `${AGENT_KEY}${agent._id}`,
        label: agentDisplayName(agent),
        // The agent's own character, alive: it idles, follows the pointer and reacts when its row
        // is pressed.
        leading: (
          <AgentRowAvatar agentId={agent._id} character={character} size={AGENT_ROW_AVATAR} />
        ),
        renderSelectionIndicator: (selection) => (
          <AgentAvatarSelection character={character} size={AGENT_ROW_AVATAR} {...selection} />
        ),
        // The last line of the thread, under the name; before anything was said, the invitation.
        description:
          activity.ofAgent(agent._id, agentDisplayName(agent)) ??
          (agent.external && !agent.external.online
            ? t('sidebar.externalOffline')
            : agent.lastMessage?.trim() || t('sidebar.noAgentMessages')),
        // Ahead of the press: its thread and conversation, when there is a conversation to read.
        onPrefetch: () =>
          onHoverIntent(() =>
            prefetchAgentThread(gemieThreadAddress(agent), Boolean(agent.lastMessage?.trim())),
          ),
        // Its page, edit, computer, share, move to a space, pause and delete (`sidebar-gemie-menu.tsx`).
        contextMenu: isAuthenticated ? (
          <GemieRowMenu
            agent={agent}
            isOwner={user?.id === agent.author}
            spaces={spacesUi.spaces}
            handlers={gemieHandlers}
            pin={pinMenuFor(agent._id)}
            defaultGemie={selectedDefault === agent._id}
            onSetDefault={setDefaultGemie}
          />
        ) : undefined,
        actions:
          (agent.unreadCount ?? 0) > 0 ? <UnreadBadge count={agent.unreadCount ?? 0} /> : undefined,
      };
    },
    [
      t,
      activity,
      onHoverIntent,
      prefetchAgentThread,
      isAuthenticated,
      user?.id,
      spacesUi.spaces,
      gemieHandlers,
      selectedDefault,
      setDefaultGemie,
      pinMenuFor,
    ],
  );

  /** A space's room ("General"): its members' avatars together and the last thing said there. */
  const roomRow = React.useCallback(
    ({ space, members, room }: SpacePlan): SidebarTreeItem => ({
      key: space.conversationId,
      label: t('spaces.general'),
      ...groupRowIdentity(members),
      description:
        activity.inConversation(space.conversationId) ??
        (room?.lastMessage?.trim() || t('sidebar.noAgentMessages')),
      onPrefetch: () => onHoverIntent(() => prefetchConversation(space.conversationId)),
      ...((room?.unreadCount ?? 0) > 0
        ? { actions: <UnreadBadge count={room?.unreadCount ?? 0} /> }
        : {}),
    }),
    [t, onHoverIntent, prefetchConversation, activity],
  );

  // Spaces (ADR 0028): one section per space — its room and its agents, drawn like the Agents list.
  const spaceSections = React.useMemo(
    () =>
      isAuthenticated
        ? spacesUi.buildSections({
            conversations: spaceRooms,
            query: searchQuery,
            agentRow,
            roomRow,
          })
        : [],
    [isAuthenticated, spacesUi.buildSections, spaceRooms, searchQuery, agentRow, roomRow],
  );

  // Agents are contacts, each with its own thread: a section of their own, one row per agent with its
  // avatar and the time of the last thing said there. Their threads are not in the history. The group
  // chats the person has with several of them are contacts too, and stand first, as one row each: the
  // members' avatars together, the group's name and the last thing said.
  const agentSection = React.useMemo<SidebarTree | undefined>(() => {
    if (!isAuthenticated) return undefined;
    const query = searchQuery.trim();
    const groupRows = groupConversations.flatMap((conv) => {
      const members = (conv.memberAgentIds ?? []).flatMap((id) => {
        const agent = agentsById.get(id);
        return agent === undefined ? [] : [agent];
      });
      const names = members.map(agentDisplayName);
      const label = conv.title?.trim() || names.join(', ');
      if (query && !`${label} ${names.join(' ')}`.toLowerCase().includes(query.toLowerCase()))
        return [];
      return [
        {
          ...row(conv),
          label: label || t('sidebar.newConversation'),
          // Not a chat of Alia's: no pin glyph, no time chip; the avatars and the last line say it.
          icon: undefined,
          meta: undefined,
          ...groupRowIdentity(members),
          description:
            activity.inConversation(conv.id) ??
            (conv.lastMessage?.trim() || t('sidebar.noAgentMessages')),
        },
      ];
    });
    // An agent in a space is listed under its space, not here.
    const agentRows = agentsOutsideSpaces(myAgents ?? [])
      .filter((agent) => !query || agentIdentityMatches(agent, query))
      .map(agentRow);
    // Alia is nobody's own gemie, so `/agents/me` never lists her; she is everybody's, always first.
    const aliaRow: SidebarTreeItem[] =
      !query || 'alia'.includes(query)
        ? [
            {
              key: ALIA_KEY,
              label: 'Alia',
              leading: <AliaLightMark size={AGENT_ROW_AVATAR} />,
              renderSelectionIndicator: (selection) => (
                <AvatarSelection shape="circle" size={AGENT_ROW_AVATAR} {...selection} />
              ),
              description: t('gemies.aliaTagline'),
              // Her editor: identity locked, the person's own accounts on her (`sidebar-gemie-menu.tsx`).
              contextMenu: isAuthenticated ? (
                <AliaRowMenu pin={pinMenuFor(ALIA_GEMIE_ID)} />
              ) : undefined,
            },
          ]
        : [];
    const rows = [...aliaRow, ...groupRows, ...agentRows];
    return rows.length ? { key: 'agents', label: t('sidebar.yourGemies'), items: rows } : undefined;
  }, [
    isAuthenticated,
    myAgents,
    agentsById,
    groupConversations,
    row,
    agentRow,
    activity,
    searchQuery,
    t,
    pinMenuFor,
  ]);

  // Alia's own chats: a section of title-only rows, the ones filed nowhere, pinned and favourites first.
  const chatSection = React.useMemo<SidebarTree | undefined>(() => {
    const query = searchQuery.trim().toLowerCase();
    const rows = sections.flat
      .filter((conv) => !query || (conv.title || '').toLowerCase().includes(query))
      .map(row);
    return rows.length ? { key: 'chats', label: t('sidebar.chats'), items: rows } : undefined;
  }, [sections.flat, searchQuery, row, t]);

  // Projects and folders, for the chats filed in them, and the chats section above them.
  const tree = React.useMemo<SidebarTree[] | undefined>(() => {
    const treeFolders: SidebarTreeItem[] = [
      ...sections.projects.map(({ project, conversations: rows }) => ({
        key: `project:${project.id}`,
        label: project.name,
        icon: project.isExpanded ? RiFolderOpenLine : RiFolderLine,
        expandable: true,
        open: project.isExpanded,
        onPress: () => toggleProject(project.id),
        onOpenChange: () => toggleProject(project.id),
        contextMenu: (
          <ProjectMenu project={project} onEdit={openProjectDialog} onDelete={askDeleteProject} />
        ),
        items: rows.map(row),
      })),
      ...sections.folders.map(({ folder, conversations: rows }) => ({
        key: `folder:${folder.id}`,
        label: folder.name,
        icon: folder.isExpanded ? RiFolderOpenLine : RiFolderLine,
        expandable: true,
        open: folder.isExpanded,
        onPress: () => toggleFolder(folder.id),
        onOpenChange: () => toggleFolder(folder.id),
        contextMenu: (
          <FolderMenu folder={folder} onRename={renameFolder} onDelete={askDeleteFolder} />
        ),
        items: rows.map(row),
      })),
    ];
    // Signed in, the tree stands even while empty: it holds "new project/folder".
    const sectionsAbove = [agentSection, ...spaceSections, chatSection].filter(
      (s): s is SidebarTree => s !== undefined,
    );
    if (!treeFolders.length && !isAuthenticated)
      return sectionsAbove.length ? sectionsAbove : undefined;
    const projectsTree: SidebarTree = {
      key: 'projects',
      label: t('sidebar.projects'),
      items: treeFolders,
      actions: isAuthenticated ? (
        <NewCollectionAction
          onNewProject={() => openProjectDialog(null)}
          onNewFolder={() => setFolderDialog({})}
        />
      ) : undefined,
    };
    return [...sectionsAbove, projectsTree];
  }, [
    sections,
    agentSection,
    spaceSections,
    chatSection,
    toggleProject,
    toggleFolder,
    row,
    t,
    isAuthenticated,
    openProjectDialog,
    askDeleteProject,
    renameFolder,
    askDeleteFolder,
  ]);

  // New chat and Agents are the toolbar's "+" and store button, not rows.
  const items: SidebarNavItem[] = [
    {
      key: 'connectors',
      label: t('sidebar.connectors'),
      icon: RiPlugLine,
      onPress: () => go('/(app)/connectors'),
    },
  ];

  /**
   * The links under the history. Signed in they live in the account menu at the
   * foot, so on a short screen the history keeps the room; a visitor has no
   * history and no account menu, so they stay here as rows. Settings is a row
   * either way.
   *
   * `accountIcon` is the same link's glyph in the Oxy account menu, which takes
   * a MaterialCommunityIcons name rather than a component — and only a name
   * from the subset its own icon font ships; without one it draws "…" beside
   * the row, and with a name outside the subset a "?". `inAccountMenu: false` marks what that menu already
   * has: its bottom toolbar carries Oxy's Privacy Policy and Terms of Service, and a
   * second pair of rows above it showed the same two documents twice (Pixel 8a,
   * `docs/native-validation.mdx`).
   */
  const links: Array<{
    key: string;
    label: string;
    icon: SidebarNavItem['icon'];
    accountIcon?: string;
    inAccountMenu?: false;
    onPress: () => void;
  }> = [
    ...(isAuthenticated
      ? [
          {
            key: 'invite',
            label: t('sidebar.inviteFriends'),
            icon: RiGiftLine,
            accountIcon: 'gift-outline',
            onPress: () => setInviteOpen(true),
          },
        ]
      : []),
    ...(Platform.OS === 'web'
      ? [
          {
            key: 'download',
            label: t('sidebar.getTheApp'),
            icon: RiSmartphoneLine,
            accountIcon: 'download-outline',
            onPress: () => go('/(biglayout)/download'),
          },
        ]
      : []),
    {
      key: 'support',
      label: t('sidebar.support'),
      icon: RiCustomerServiceLine,
      // `headset` left the account menu's icon subset with @oxy.so/services 8.
      accountIcon: 'help-circle-outline',
      onPress: () => {
        void Linking.openURL(SUPPORT_URL);
      },
    },
    {
      key: 'privacy',
      label: t('sidebar.privacyPolicy'),
      icon: RiShieldLine,
      inAccountMenu: false,
      onPress: () => {
        void Linking.openURL(PRIVACY_URL);
      },
    },
    {
      key: 'terms',
      label: t('sidebar.termsOfService'),
      icon: RiFileTextLine,
      inAccountMenu: false,
      onPress: () => {
        void Linking.openURL(TERMS_URL);
      },
    },
  ];

  const secondaryItems: SidebarNavItem[] = [
    ...(isAuthenticated ? [] : links),
    {
      key: 'settings',
      label: t('nav.settings'),
      icon: RiSettings4Line,
      onPress: () => {
        closeNav?.();
        settings.open();
      },
    },
  ];

  // The foot of the sidebar is Oxy's own account control: the avatar and the
  // shared account menu signed in, sign-in signed out. It takes the place of
  // the template's plan card; upgrading lives in its menu.
  const { height: floatingControlHeight } = useFloatingControlMetrics();
  const bottomToolbar = ({ collapsed }: { collapsed: boolean }) => (
    <ProfileButton
      expanded={!collapsed}
      {...(collapsed
        ? {
            avatarSize: floatingControlHeight - 12,
            style: {
              width: floatingControlHeight,
              height: floatingControlHeight,
              paddingLeft: 6,
              paddingRight: 6,
            },
          }
        : {})}
      placement="up"
      onAddAccount={() => {
        signIn().catch(() => {});
      }}
      menuItems={
        isAuthenticated
          ? [
              {
                key: 'upgrade',
                label: t('sidebar.upgradeToPro'),
                icon: 'star',
                onPress: () => go('/(biglayout)/subscribe'),
              },
              ...links
                .filter((link) => link.inAccountMenu !== false)
                .map(({ key, label, accountIcon, onPress }) => ({
                  key,
                  label,
                  icon: accountIcon,
                  onPress,
                })),
            ]
          : undefined
      }
    />
  );

  const onScroll = React.useCallback(
    (event: NativeSyntheticEvent<NativeScrollEvent>) => {
      const { layoutMeasurement, contentOffset, contentSize } = event.nativeEvent;
      if (layoutMeasurement.height + contentOffset.y >= contentSize.height - 100) {
        void fetchNextPage();
      }
    },
    [fetchNextPage],
  );

  // Quick search filters the rows the sidebar holds, and history arrives a page
  // at a time: keep loading while a query is typed, so an older match is found
  // rather than silently missing.
  React.useEffect(() => {
    if (sidebarVisible && searchQuery.trim() && hasNextPage && !isFetchingNextPage && !isError) {
      void fetchNextPage();
    }
  }, [sidebarVisible, searchQuery, hasNextPage, isFetchingNextPage, isError, fetchNextPage]);

  /** While the first page loads, ghost rows; while a later one does, two more at the foot. */
  const content =
    isAuthenticated && !heldList && isLoading ? (
      <HistorySkeleton />
    ) : isFetchingNextPage ? (
      <HistorySkeleton rows={2} />
    ) : undefined;
  // The spaces' first read has the shape of the folders it will bring, not a spinner.
  const loadError = isError || agentsError || spacesUi.isError;
  const retryLists = () => {
    void refetch();
    void retryAgents();
    void spacesUi.retry();
  };
  const after = (
    <>
      {loadError ? (
        <Pressable accessibilityRole="button" onPress={retryLists}>
          <Text>{t('sidebar.loadError')}</Text>
          <Text>{t('common.tryAgain')}</Text>
        </Pressable>
      ) : null}
      {isAuthenticated && !myAgents && agentsPending ? <HistorySkeleton rows={2} /> : null}
      {spacesUi.isLoading ? (
        <>
          <FolderRowsSkeleton />
          {content}
        </>
      ) : (
        content
      )}
    </>
  );

  const selectedTreeItem = React.useMemo(() => {
    if (pathname === '/gemies') return selectedDefault ? AGENT_KEY + selectedDefault : undefined;
    if (path.kind === 'home') return ALIA_KEY;
    if (path.kind === 'conversation') {
      const chat = listed.find(({ id }) => id === path.segment);
      const destination = conversationDestination(chat);
      if (destination === 'exchange') return undefined;
      if (chat && destination === 'direct') {
        if (chat.agentId) return AGENT_KEY + chat.agentId;
        if (chat.threadId) return ALIA_KEY;
      }
      return path.segment;
    }
    const agent = gemieOfThreadPath(path, myAgents);
    return agent ? AGENT_KEY + agent._id : undefined;
  }, [path, pathname, selectedDefault, myAgents, listed]);
  const pinnedGemies = React.useMemo<PinnedGemieItem[]>(() => {
    if (pinnedGemieIds.length === 0) return [];
    return pinnedGemieIds.flatMap((id): PinnedGemieItem[] => {
      if (id === ALIA_GEMIE_ID) {
        return [
          {
            id,
            name: 'Alia',
            isAlia: true,
            selectionKey: ALIA_KEY,
            selected: selectedTreeItem === ALIA_KEY,
          },
        ];
      }
      const agent = agentsById.get(id);
      return agent
        ? [
            {
              id,
              name: agentDisplayName(agent),
              character: readAgentCharacter(agent.character, agent.color),
              selectionKey: `${AGENT_KEY}${id}`,
              selected: selectedTreeItem === `${AGENT_KEY}${id}`,
            },
          ]
        : [];
    });
  }, [agentsById, pinnedGemieIds, selectedTreeItem]);
  const openPinnedGemie = React.useCallback(
    (id: string) => {
      if (id === ALIA_GEMIE_ID) return openAlia();
      const agent = agentsById.get(id);
      if (agent) openAgent(agent);
    },
    [agentsById, openAgent, openAlia],
  );

  const newAgent = useNewAgentConversation();
  const createOptions = React.useMemo(
    () =>
      sidebarCreateOptions(t, myAgents ?? [], {
        chat: openAlia,
        agent: () => {
          closeNav?.();
          newAgent();
        },
        group: () => {
          closeNav?.();
          useUIStore.getState().setGroupPickerOpen(true);
        },
        space: spacesUi.openCreate,
      }),
    [t, closeNav, openAlia, newAgent, myAgents, spacesUi.openCreate],
  );

  const props = {
    // The panel's own top toolbar stays above the tools: the mark and name (home), and the collapse control.
    logo: {
      // The Gemies mark (a placeholder until the brand exists); home is the person's gemies.
      icon: <GemiesMark size={26} />,
      wordmark: 'Gemies',
      onPress: () => {
        closeNav?.();
        router.replace('/(app)');
      },
    },
    // The agents and Alia's chats are both titled tree sections; the flat list holds nothing.
    conversations: [],
    activeId: undefined,
    onSelect: () => undefined,
    query: searchQuery,
    onQueryChange: setQuery,
    searchOpen,
    onSearchOpenChange: setSearchOpen,
    // The store button is the agents' catalogue.
    onMarketplace: () => go('/agents'),
    labels: {
      marketplace: t('sidebar.agents'),
      search: t('sidebar.searchChats'),
      searchPlaceholder: t('sidebar.searchChatsPlaceholder'),
      // A visitor has no chats to find: say "no results" only for a search that found none.
      empty: searchQuery.trim() ? t('common.noResults') : '',
    },
    // The "+" opens Bloom's create menu, as the multi-agent chat does: a chat with Alia, a new
    // agent (made by talking to her), and a group chat of the person's agents.
    createOptions,
    onCreate: openAlia,
    after,
    items,
    secondaryItems,
    selected: path.primaryItem,
    pinnedGemies: { items: pinnedGemies, onOpen: openPinnedGemie },
    sectionMenus: spacesUi.sectionMenus,
    onSelectionActions,
    tree,
    selectedTreeItem,
    onTreeItemPress: (item: { key: string }) => {
      // The muted row of an empty space opens the picker itself; a folder is not a destination.
      if (
        item.key.startsWith(SPACE_ADD_KEY) ||
        item.key.startsWith(SPACE_KEY) ||
        item.key.startsWith('project:') ||
        item.key.startsWith('folder:')
      )
        return;
      if (item.key === ALIA_KEY) return openAlia();
      if (!item.key.startsWith(AGENT_KEY)) return openConversation(item.key);
      const agent = agentsById.get(item.key.slice(AGENT_KEY.length));
      if (agent) {
        reactAgentRow(agent._id);
        openAgent(agent);
      }
    },
    bottomToolbar,
    onScroll: hasNextPage && !isFetchingNextPage ? onScroll : undefined,
    onClose: closeNav,
  } satisfies SidebarViewProps;

  const dialogs = (
    <>
      <RenameConversationDialog
        conversation={renaming}
        onClose={() => setRenaming(null)}
        onRename={(conv, title) => void renameConversation.run(conv.id, title).catch(() => {})}
      />
      <FolderNameDialog
        state={folderDialog}
        onClose={() => setFolderDialog(null)}
        onSubmit={saveFolder}
      />
      <ProjectEditDialog
        open={projectDialogOpen}
        onOpenChange={setProjectDialogOpen}
        project={editingProject}
        onSave={saveProject}
      />
      <InviteDialog open={inviteOpen} onOpenChange={setInviteOpen} />
      {spacesUi.dialogs}
    </>
  );

  return { props, dialogs };
}

/** Ghost rows while the first page of history loads; uneven, so they read as titles. */
function HistorySkeleton({ rows = 6 }: { rows?: number }) {
  return (
    <Skeleton.Region style={{ gap: 12, paddingHorizontal: 8, paddingVertical: 4 }}>
      {Array.from({ length: rows }, (_, i) => (
        <Skeleton.Box key={i} height={14} borderRadius={4} width={`${60 + (i % 3) * 15}%`} />
      ))}
    </Skeleton.Region>
  );
}

/** The template's time chip: `now`, `34m`, `2h`, `1d`, `3w`. */
function shortTime(date: Date): string {
  const minutes = Math.floor((Date.now() - date.getTime()) / 60000);
  if (minutes < 1) return 'now';
  if (minutes < 60) return `${minutes}m`;
  const hours = Math.floor(minutes / 60);
  if (hours < 24) return `${hours}h`;
  const days = Math.floor(hours / 24);
  if (days < 7) return `${days}d`;
  const weeks = Math.floor(days / 7);
  if (weeks < 52) return `${weeks}w`;
  return formatRelativeTime(date.toISOString());
}

/** A conversation's or a gemie's unread count, at the row's end (WhatsApp's green dot with a number). */
function UnreadBadge({ count }: { count: number }) {
  const { t } = useTranslation();
  return (
    <View accessibilityLabel={t('sidebar.unread', { count })}>
      <Badge content={count > 99 ? '99+' : count} size="md" />
    </View>
  );
}

/**
 * What every row may say live: who is doing what in a conversation, and what a gemie is doing
 * anywhere ("Pepe is typing…"), from the account's realtime activity (`@gemies/sdk/realtime`).
 * Stable between changes, so the rows rebuild only when someone starts or stops.
 */
function useSidebarActivity() {
  const { t } = useTranslation();
  const entries = useRealtimeActivityStore((s) => s.entries);
  return React.useMemo(() => {
    const say = (entry: ActorActivityEntry, name: string | null) => {
      const who = name ?? entry.name ?? 'Alia';
      return entry.state === 'writing'
        ? t('sidebar.activityWriting', { name: who })
        : entry.state === 'tool'
          ? t('sidebar.activityTool', { name: who })
          : t('sidebar.activityThinking', { name: who });
    };
    const conversations = new Map<string, ActorActivityEntry>();
    const agents = new Map<string, ActorActivityEntry>();
    for (const entry of Object.values(entries)) {
      if (entry.conversationId && !conversations.has(entry.conversationId))
        conversations.set(entry.conversationId, entry);
      if (entry.agentId && !agents.has(entry.agentId)) agents.set(entry.agentId, entry);
    }
    return {
      inConversation: (conversationId: string): string | null => {
        const entry = conversations.get(conversationId);
        return entry ? say(entry, null) : null;
      },
      ofAgent: (agentId: string, name: string): string | null => {
        const entry = agents.get(agentId);
        return entry ? say(entry, name) : null;
      },
    };
  }, [entries, t]);
}
