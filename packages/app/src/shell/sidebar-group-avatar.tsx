import { agentDisplayName } from '@/features/agents/model/identity';
import type { Agent } from '@/shared/contracts/agents';
import { readAgentCharacter } from '@gemies/sdk';
import { AvatarSelection } from '@oxy.so/bloom/avatar';
import { AvatarGroup } from '@oxy.so/bloom/avatar-group';
import type { SidebarTreeItem } from '@oxy.so/bloom/sidebar';

type Members = readonly Pick<Agent, '_id' | 'name' | 'handle' | 'character' | 'color'>[];
const ROW_SIZE = 36;

/** The same group portrait for a chat in Your Gemies and a room in a space. */
export function SidebarGroupAvatar({
  members,
  size = ROW_SIZE,
}: {
  members: Members;
  size?: number;
}) {
  return (
    <AvatarGroup
      layout="conversation"
      motion="always"
      size={size}
      items={members.slice(0, 3).map((agent) => ({
        id: agent._id,
        name: agentDisplayName(agent),
        kind: 'bot',
        character: readAgentCharacter(agent.character, agent.color),
      }))}
    />
  );
}

/** A group occupies one avatar slot, including when its row is selected. */
export function groupRowIdentity(
  members: Members,
): Pick<SidebarTreeItem, 'leading' | 'renderSelectionIndicator'> {
  return {
    leading: <SidebarGroupAvatar members={members} />,
    renderSelectionIndicator: (selection) => (
      <AvatarSelection size={ROW_SIZE} shape="circle" {...selection} />
    ),
  };
}
