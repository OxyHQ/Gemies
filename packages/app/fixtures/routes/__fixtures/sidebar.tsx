import { RiSmartphoneLine } from '@oxy.so/bloom/icons/RiSmartphoneLine';
import { Button } from '@oxy.so/bloom/button';
/** Real sidebar presentation and menu content, with fixture-only data and controlled callbacks. */
import { MAX_PINNED_GEMIES } from '@/features/agents/runtime/pinned-gemies-store';
import { AgentListingRow } from '@/features/agents/ui/agent-listing-row';
import { groupMembersOf } from '@/features/agents/model/group-members';
import { ConversationScreen } from '@/features/chat/ui/conversation-screen';
import { GroupPicker } from '@/features/agents/ui/group-picker-dialog';
import { SpaceDialog } from '@/features/spaces/ui/space-dialog';
import type { Agent } from '@/shared/contracts/agents';
import { useTranslation } from '@/shared/i18n/use-translation';
import type { Space } from '@/shared/contracts/spaces';
import { GemiesMark } from '@/shared/ui/gemies-mark';
import { AgentRowAvatar, reactAgentRow } from '@/shell/agent-row-avatar';
import { groupRowIdentity } from '@/shell/sidebar-group-avatar';
import { ALIA_GEMIE_ID, readAgentCharacter } from '@gemies/sdk';
import { AgentAvatarSelection } from '@oxy.so/bloom/agent-avatar';
import { Avatar, AvatarSelection } from '@oxy.so/bloom/avatar';
import { GemieRowMenu, type GemieRowHandlers } from '@/shell/sidebar-gemie-menu';
import { FolderMenu, ProjectMenu } from '@/shell/sidebar-menus';
import type { Folder } from '@/features/projects/runtime/collections';
import { SidebarView } from '@/shell/sidebar';
import { sidebarCreateOptions } from '@/shell/sidebar-create-options';
import { AiChatShell } from '@oxy.so/bloom/ai-chat';
import { DemoConversation, GROUP_LAST_MESSAGE } from '../../demo-conversation';
import { DropdownMenuItem } from '@oxy.so/bloom/dropdown-menu';
import { Dialog } from '@oxy.so/bloom/dialog';
import { RiFolderLine } from '@oxy.so/bloom/icons/RiFolderLine';
import { RiPushpinLine } from '@oxy.so/bloom/icons/RiPushpinLine';
import type { SidebarTreeItem } from '@oxy.so/bloom/sidebar';
import { Stack, useLocalSearchParams, useRouter, type Href } from 'expo-router';
import { KeyboardFrame } from '@/features/chat/ui/chat-workspace';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';

const DATE = '2026-11-16T12:00:00.000Z';
const folder: Folder = {
  id: 'research',
  kind: 'folder',
  name: 'Research',
  description: null,
  icon: null,
  color: null,
  isFavorite: false,
  isExpanded: false,
  conversationIds: [],
  createdAt: DATE,
  updatedAt: DATE,
};
const project: Folder = { ...folder, id: 'launch', kind: 'project', name: 'Launch' };
const portraits = [
  { name: 'Pepe', preset: 'blue_beret', color: 'violet' },
  { name: 'Mira', preset: 'purple_heart', color: 'pink' },
  { name: 'Luna', preset: 'gus', color: 'sky' },
  { name: 'Sol', preset: 'alfred', color: 'amber' },
  { name: 'Noa', preset: 'lime_frog', color: 'sage' },
  { name: 'Kai', preset: 'clippo', color: 'coral' },
] as const;
const FIXTURE_OWNER = 'fixture-owner';
const agents: Agent[] = portraits.map(({ name, preset, color }, index) => ({
  _id: `fixture-${index}`,
  identity: { source: 'local', name, color },
  character: { preset, color },
  ownerOxyAccountId: preset === 'clippo' ? 'fixture-guest' : FIXTURE_OWNER,
  name,
  handle: name.toLowerCase(),
  color,
  tagline: 'Ready to help',
  description: '',
  author: preset === 'clippo' ? 'fixture-guest' : FIXTURE_OWNER,
  authorName: 'Fixture',
  category: 'general',
  tags: [],
  rating: 0,
  reviewCount: 0,
  usageCount: 0,
  hireCount: 0,
  maxConcurrentThreads: 4,
  price: null,
  capabilityGrants: ['computer'],
  skills: [],
  knowledge: [],
  isFeatured: false,
  isTrending: false,
  isPublished: false,
  status: 'active',
  access: 'private',
  createdAt: DATE,
  updatedAt: DATE,
}));
const chats = [
  { key: 'fixture-chat-travel', label: 'Travel plans' },
  { key: 'fixture-chat-recipes', label: 'Recipe ideas' },
  { key: 'fixture-chat-pinned', label: 'Pinned notes' },
];
const spaces: Space[] = [
  {
    id: 'fixture-space',
    name: 'Research',
    instructions: '',
    conversationId: 'fixture-room',
    memberAgentIds: [],
    createdAt: DATE,
    updatedAt: DATE,
  },
];
const productTeam = {
  id: 'fixture-product-team',
  name: 'Producto y diseño',
  members: agents.slice(0, 3),
};
const researchTeam = agents.slice(3);
const CREATE_SPACE = { mode: 'create' } as const;
interface FixtureWindow {
  __aliaFixture?: { sidebar?: { events: () => string[]; open: () => void } };
}

type SelectionActions = NonNullable<
  React.ComponentProps<typeof SidebarView>['props']['onSelectionActions']
>;

export default function SidebarFixture() {
  const { t } = useTranslation();
  const router = useRouter();
  const { chat, item, empty } = useLocalSearchParams<{
    empty?: string;
    chat?: string;
    item?: string;
  }>();
  const [query, setQuery] = useState('');
  const active =
    item ?? (chat === 'group' ? productTeam.id : chat === 'alia' ? ALIA_GEMIE_ID : 'fixture-0');
  const [navOpen, setNavOpen] = useState(false);
  const [pins, setPins] = useState(() => agents.slice(0, 4).map((agent) => agent._id));
  const [pinnedChats, setPinnedChats] = useState<ReadonlySet<string>>(
    () => new Set(['fixture-chat-pinned']),
  );
  const [folderOpen, setFolderOpen] = useState(false);
  const [projectOpen, setProjectOpen] = useState(false);
  const [tool, setTool] = useState<'marketplace' | 'group' | 'space' | null>(null);
  const [createdGroups, setCreatedGroups] = useState<(typeof productTeam)[]>([]);
  const [createdSpaces, setCreatedSpaces] = useState<Space[]>([]);
  const [removedRows, setRemovedRows] = useState<ReadonlySet<string>>(() => new Set());
  const events = useRef<string[]>([]);
  const record = useCallback((event: string) => {
    events.current.push(event);
  }, []);
  const openFixtureItem = (id: string) => {
    if (id.startsWith('folder:') || id.startsWith('project:')) return;
    reactAgentRow(id);
    router.setParams({ item: id });
    record(`navigate:${id}`);
    setNavOpen(false);
  };
  const openTool = (next: 'marketplace' | 'group' | 'space') => {
    record(`toolbar:${next}`);
    setNavOpen(false);
    setTool(next);
  };
  const startChat = (createGemie = false) => {
    record(createGemie ? 'toolbar:new-gemie' : 'toolbar:new-chat');
    setNavOpen(false);
    router.push(
      (createGemie ? '/__fixtures/new-chat?intent=agent' : '/__fixtures/new-chat') as Href,
    );
  };
  const closeTool = () => setTool(null);
  const openCatalogueAgent = (id: string) => {
    closeTool();
    openFixtureItem(id);
  };
  const setPinned = useCallback((id: string, pinned: boolean) => {
    setPins((current) => {
      if (!pinned) return current.filter((candidate) => candidate !== id);
      if (current.includes(id) || current.length >= MAX_PINNED_GEMIES) return current;
      return [...current, id];
    });
  }, []);
  const removeRow = useCallback(
    async (key: string) => {
      setRemovedRows((current) => new Set([...current, key]));
      setPins((current) => (current.includes(key) ? current.filter((id) => id !== key) : current));
      setPinnedChats((current) =>
        current.has(key) ? new Set([...current].filter((id) => id !== key)) : current,
      );
      record(`delete:${key}`);
    },
    [record],
  );
  const setChatPinned = useCallback(
    async (key: string, pinned: boolean) => {
      setPinnedChats((current) => {
        if (current.has(key) === pinned) return current;
        const next = new Set(current);
        if (pinned) next.add(key);
        else next.delete(key);
        return next;
      });
      record(`pin-chat:${key}:${pinned}`);
    },
    [record],
  );
  const availableAgents = useMemo(
    () => agents.filter((agent) => !removedRows.has(agent._id)),
    [removedRows],
  );
  const availableChats = useMemo(
    () =>
      chats
        .filter((chat) => !removedRows.has(chat.key))
        .sort((a, b) => Number(pinnedChats.has(b.key)) - Number(pinnedChats.has(a.key))),
    [removedRows, pinnedChats],
  );
  const availableGroups = useMemo(
    () => [productTeam, ...createdGroups].filter((group) => !removedRows.has(group.id)),
    [createdGroups, removedRows],
  );
  const activeId = removedRows.has(active) ? (availableAgents[0]?._id ?? '') : active;
  const openDirectChat = useCallback(
    ({ id }: { id: string }) => {
      if (activeId === id) return;
      router.push(`/__fixtures/sidebar?item=${encodeURIComponent(id)}` as Href);
    },
    [activeId, router],
  );
  const onSelectionActions: SelectionActions = useCallback(
    (keys) => {
      const targets = [
        ...availableAgents
          .filter((agent) => agent.author === FIXTURE_OWNER)
          .map((agent) => ({
            key: agent._id,
            label: agent.name ?? agent._id,
            kind: 'gemie' as const,
          })),
        ...availableChats.map((chat) => ({ ...chat, kind: 'chat' as const })),
        ...availableGroups.map((group) => ({
          key: group.id,
          label: group.name,
          kind: 'chat' as const,
        })),
      ];
      return {
        delete: keys.flatMap((key) => {
          const target = targets.find((candidate) => candidate.key === key);
          return target ? [{ ...target, run: () => removeRow(key) }] : [];
        }),
        pin: availableChats
          .filter(({ key }) => keys.includes(key))
          .map(({ key }) => ({
            key,
            pinned: pinnedChats.has(key),
            run: (pinned: boolean) => setChatPinned(key, pinned),
          })),
      };
    },
    [availableAgents, availableChats, availableGroups, pinnedChats, removeRow, setChatPinned],
  );
  useEffect(() => {
    const fixtureWindow = window as unknown as FixtureWindow;
    fixtureWindow.__aliaFixture = {
      ...fixtureWindow.__aliaFixture,
      sidebar: { events: () => [...events.current], open: () => setNavOpen(true) },
    };
    return () => {
      delete fixtureWindow.__aliaFixture?.sidebar;
    };
  }, []);
  const handlers = useMemo<GemieRowHandlers>(
    () => ({
      openProfile: (agent) => record(`profile:${agent._id}`),
      edit: (agent) => record(`edit:${agent._id}`),
      openComputer: (agent) => record(`computer:${agent._id}`),
      share: (agent) => record(`share:${agent._id}`),
      setPaused: (agent, paused) => record(`paused:${agent._id}:${paused}`),
      askDelete: (agent) => record(`delete:${agent._id}`),
      move: (agent, space) => record(`move:${agent._id}:${space}`),
    }),
    [record],
  );
  const rows = useMemo<SidebarTreeItem[]>(
    () =>
      availableAgents.map((agent) => {
        const character = readAgentCharacter(agent.character, agent.color);
        return {
          key: agent._id,
          label: agent.name ?? agent._id,
          description: agent.tagline,
          leading: <AgentRowAvatar agentId={agent._id} character={character} size={36} />,
          renderSelectionIndicator: (selection) => (
            <AgentAvatarSelection character={character} size={36} {...selection} />
          ),
          onPrefetch: () => record(`prefetch:${agent._id}`),
          contextMenu: (
            <GemieRowMenu
              agent={agent}
              isOwner={agent.author === FIXTURE_OWNER}
              spaces={spaces}
              handlers={handlers}
              pin={{
                pinned: pins.includes(agent._id),
                full: pins.length >= MAX_PINNED_GEMIES,
                onChange: (pinned) => setPinned(agent._id, pinned),
              }}
            />
          ),
        };
      }),
    [availableAgents, handlers, pins, record, setPinned],
  );
  const props = {
    logo: {
      icon: <GemiesMark size={26} />,
      wordmark: 'Gemies',
      onPress: () => {
        const first = availableAgents[0];
        if (first) openFixtureItem(first._id);
      },
    },
    conversations: [],
    footer: ({ collapsed }: { collapsed: boolean }) => (
      <Button
        appearance="plain"
        leadingIcon={RiSmartphoneLine}
        iconOnly={collapsed}
        accessibilityLabel={t('settings.devices.title')}
        onPress={() => router.push('/__fixtures/devices' as Href)}
      >
        {t('settings.devices.title')}
      </Button>
    ),
    labels: {
      marketplace: t('sidebar.agents'),
      search: t('sidebar.searchChats'),
      searchPlaceholder: t('sidebar.searchChatsPlaceholder'),
      empty: query.trim() ? t('common.noResults') : '',
    },
    onSelect: (id) => record(`select:${id}`),
    query,
    onQueryChange: setQuery,
    onMarketplace: () => openTool('marketplace'),
    createOptions: sidebarCreateOptions(t, availableAgents, {
      chat: () => startChat(),
      agent: () => startChat(true),
      group: () => openTool('group'),
      space: () => openTool('space'),
    }),
    pinnedGemies: {
      onOpen: openFixtureItem,
      items: pins.flatMap((id) => {
        const agent = availableAgents.find((candidate) => candidate._id === id);
        if (!agent) return [];
        return [
          {
            id,
            name: agent.name ?? id,
            character: readAgentCharacter(agent.character, agent.color),
            selected: activeId === id,
          },
        ];
      }),
    },
    selectedTreeItem: activeId,
    onTreeItemPress: (item) => openFixtureItem(item.key),
    onSelectionActions,
    tree: [
      {
        key: 'agents',
        label: t('sidebar.yourGemies'),
        items: [
          ...availableGroups
            .filter(({ name, members }) =>
              [name, ...members.map((agent) => agent.name)]
                .join(' ')
                .toLowerCase()
                .includes(query.trim().toLowerCase()),
            )
            .map(({ id, name, members }) => ({
              key: id,
              label: name,
              description: GROUP_LAST_MESSAGE,
              ...groupRowIdentity(members),
              contextMenu: (
                <DropdownMenuItem onPress={() => openFixtureItem(id)}>
                  {t('sidebar.openConversation')}
                </DropdownMenuItem>
              ),
            })),
          ...rows.filter((row) => row.label.toLowerCase().includes(query.trim().toLowerCase())),
        ],
      },
      {
        key: 'chats',
        label: t('sidebar.chats'),
        items: availableChats
          .filter(({ label }) => label.toLowerCase().includes(query.toLowerCase()))
          .map(({ key, label }) => ({
            key,
            label,
            meta: '2h',
            icon: pinnedChats.has(key) ? RiPushpinLine : undefined,
            contextMenu: (
              <>
                <DropdownMenuItem onPress={() => record(`rename:${label}`)}>
                  Rename
                </DropdownMenuItem>
                <DropdownMenuItem onPress={() => void setChatPinned(key, !pinnedChats.has(key))}>
                  {t(pinnedChats.has(key) ? 'sidebar.unpin' : 'sidebar.pin')}
                </DropdownMenuItem>
              </>
            ),
          })),
      },
      {
        key: 'people',
        label: 'Contacts',
        items: [
          {
            key: 'fixture-person-alex',
            label: 'Alex',
            description: 'Contact',
            leading: <Avatar name="Alex" shape="circle" size={36} />,
            renderSelectionIndicator: (selection) => (
              <AvatarSelection shape="circle" size={36} {...selection} />
            ),
            contextMenu: (
              <DropdownMenuItem onPress={() => record('contact:alex')}>Details</DropdownMenuItem>
            ),
          },
        ],
      },
      {
        key: 'spaces',
        label: 'Spaces',
        items: [
          {
            key: 'folder:research',
            label: 'Research',
            icon: RiFolderLine,
            expandable: true,
            open: folderOpen,
            onOpenChange: setFolderOpen,
            onPress: () => setFolderOpen((open) => !open),
            contextMenu: (
              <FolderMenu
                folder={folder}
                onRename={() => record('rename:research')}
                onDelete={() => record('delete:research')}
              />
            ),
            items: [
              {
                key: 'group',
                label: 'Working together',
                description: researchTeam.map((agent) => agent.name).join(', '),
                ...groupRowIdentity(researchTeam),
              },
            ],
          },
          {
            key: 'project:launch',
            label: 'Launch',
            icon: RiFolderLine,
            expandable: true,
            open: projectOpen,
            onOpenChange: setProjectOpen,
            onPress: () => setProjectOpen((open) => !open),
            contextMenu: (
              <ProjectMenu
                project={project}
                onEdit={() => record('edit:launch')}
                onDelete={() => record('delete:launch')}
              />
            ),
            items: [],
          },
          ...createdSpaces.map((space) => ({
            key: `folder:${space.id}`,
            label: space.name,
            icon: RiFolderLine,
            expandable: true,
            items: rows.filter((row) => space.memberAgentIds.includes(row.key)),
          })),
        ],
      },
    ],
  } satisfies React.ComponentProps<typeof SidebarView>['props'];
  const activeGroup = [
    ...availableGroups,
    { id: 'group', name: 'Working together', members: researchTeam },
  ].find((group) => group.id === activeId);
  return (
    <AiChatShell
      sidebar={(shell) => <SidebarView props={props} shell={shell} />}
      mobileSidebar={<SidebarView props={props} mobile />}
      navOpen={navOpen}
      onNavOpenChange={setNavOpen}
    >
      <Stack.Screen options={{ headerShown: false }} />
      {empty === '1' && activeGroup ? (
        <ConversationScreen
          group={groupMembersOf(
            activeGroup.members.map((agent) => agent._id),
            activeGroup.members,
          )}
        />
      ) : (
        <KeyboardFrame>
          <DemoConversation
            agents={agents}
            activeId={activeId}
            group={activeGroup?.members}
            onOpenDirectChat={openDirectChat}
            groupTitle={activeGroup?.name}
            onOpenProfile={(name) =>
              router.push(`/__fixtures/agent-context?name=${encodeURIComponent(name)}` as Href)
            }
            onOpenNavigation={() => setNavOpen(true)}
          />
        </KeyboardFrame>
      )}
      <Dialog
        open={tool === 'marketplace'}
        title={t('sidebar.agents')}
        onClose={closeTool}
        placement={{ base: 'bottom', md: 'center' }}
      >
        {availableAgents.map((agent) => (
          <AgentListingRow
            key={agent._id}
            agent={agent}
            onPress={openCatalogueAgent}
            onChat={openCatalogueAgent}
          />
        ))}
      </Dialog>
      <GroupPicker
        open={tool === 'group'}
        agents={availableAgents}
        onClose={closeTool}
        onStart={async (ids) => {
          const members = availableAgents.filter((agent) => ids.includes(agent._id));
          const id = `fixture-created-group-${createdGroups.length}`;
          setCreatedGroups((current) => [
            ...current,
            { id, name: members.map((agent) => agent.name).join(', '), members },
          ]);
          openFixtureItem(id);
        }}
      />
      <SpaceDialog
        state={tool === 'space' ? CREATE_SPACE : null}
        candidates={availableAgents.filter(
          (agent) => !createdSpaces.some((space) => space.memberAgentIds.includes(agent._id)),
        )}
        onClose={closeTool}
        onSubmit={async (_, { name, instructions, agentIds }) => {
          if (!name) return;
          setCreatedSpaces((current) => [
            ...current,
            {
              id: `fixture-space-${current.length}`,
              conversationId: `fixture-room-${current.length}`,
              name,
              instructions: instructions ?? '',
              memberAgentIds: agentIds ?? [],
              createdAt: DATE,
              updatedAt: DATE,
            },
          ]);
        }}
      />
    </AiChatShell>
  );
}
