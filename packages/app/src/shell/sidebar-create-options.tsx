import type { Agent } from '@/shared/contracts/agents';
import type { useTranslation } from '@/shared/i18n/use-translation';
import { SidebarGroupAvatar } from '@/shell/sidebar-group-avatar';
import { GemieAvatar } from '@gemies/sdk';
import { AgentAvatar } from '@oxy.so/bloom/agent-avatar';
import type { ConversationSidebarCreateOption } from '@oxy.so/bloom/conversation-sidebar';
import { RiFolderLine } from '@oxy.so/bloom/icons/RiFolderLine';

type Choice = 'chat' | 'agent' | 'group' | 'space';

export function sidebarCreateOptions(
  t: ReturnType<typeof useTranslation>['t'],
  agents: readonly Agent[],
  actions: Record<Choice, () => void>,
): ConversationSidebarCreateOption[] {
  return [
    {
      key: 'chat',
      label: t('sidebar.create.chat'),
      description: t('sidebar.create.chatHint'),
      leading: <GemieAvatar size={32} portrait />,
      onPress: actions.chat,
    },
    {
      key: 'agent',
      label: t('sidebar.create.agent'),
      description: t('sidebar.create.agentHint'),
      leading: (
        <AgentAvatar character={{ preset: 'blue_beret', color: 'violet' }} size={32} portrait />
      ),
      onPress: actions.agent,
    },
    {
      key: 'group',
      label: t('sidebar.create.group'),
      description: t('sidebar.create.groupHint'),
      leading: <SidebarGroupAvatar members={agents} size={32} />,
      onPress: actions.group,
    },
    {
      key: 'space',
      label: t('sidebar.create.space'),
      description: t('sidebar.create.spaceHint'),
      leading: <RiFolderLine size="xl" />,
      onPress: actions.space,
    },
  ];
}
