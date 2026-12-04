import { isGemieCall } from '@gemies/sdk/model';
import type { Agent } from '@/shared/contracts/agents';

/** The first Gemie the account created stays its default as the sidebar reorders by activity. */
export function defaultGemie<T extends Pick<Agent, '_id' | 'createdAt'>>(
  agents: readonly T[] | undefined,
  preference: string | null | undefined,
): T | undefined {
  let first: T | undefined;
  for (const agent of agents ?? []) {
    if (!isGemieCall(agent._id)) continue;
    if (agent._id === preference) return agent;
    if (
      !first ||
      agent.createdAt < first.createdAt ||
      (agent.createdAt === first.createdAt && agent._id < first._id)
    )
      first = agent;
  }
  return first;
}
