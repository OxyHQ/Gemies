import type { Agent } from '@/shared/contracts/agents';
import {
  conversationDestination,
  type ConversationAddress,
} from '@/shared/routing/ConversationDestination.bloom';
import { conversationPath, gemieOfThreadPath } from '@/shared/routing/agent-address';

/**
 * The agent whose thread or conversation the path shows, if any: `/@handle` is the agent's
 * permanent thread (`/agents/<id>` for one with no handle), and `/c/:id` is a chat that belongs to
 * an agent. Anything else shows no agent, so the app keeps its own theme there.
 */
export function activeAgentFor({
  pathname,
  agents,
  conversations,
}: {
  pathname: string;
  agents: readonly Agent[];
  conversations: readonly (ConversationAddress & { id: string; agentId?: string | null })[];
}): Agent | undefined {
  const path = conversationPath(pathname);
  if (path.kind !== 'conversation') return gemieOfThreadPath(path, agents);
  const chat = conversations.find(({ id }) => id === path.segment);
  if (!chat?.agentId || conversationDestination(chat) !== 'direct') return undefined;
  return agents.find((agent) => agent._id === chat.agentId);
}
