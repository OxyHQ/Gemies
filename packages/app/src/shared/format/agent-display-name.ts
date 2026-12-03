import type { Agent } from '@/shared/contracts/agents';

/**
 * The name to SHOW. Never empty.
 *
 * The handle is tried before the generic word because it is still the agent's
 * own identity — an account Oxy resolved only partially is better rendered as
 * `@researcher` than as "Agent".
 */
export function agentDisplayName(agent: Pick<Agent, 'name' | 'handle'>): string {
  return agent.name?.trim() || agent.handle?.trim() || 'Agent';
}
