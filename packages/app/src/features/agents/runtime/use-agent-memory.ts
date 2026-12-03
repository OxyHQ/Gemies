import apiClient from '@/shared/api/client';
import { errorStatus } from '@/shared/api/error-utils';
import { queryKeys } from '@/shared/api/query-keys';
import { API_ROUTES } from '@/shared/api/routes';
import { useOxy } from '@oxy.so/services/ui/client';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';

/**
 * Memory is per actor: Alia's is Nilo's, and each other agent keeps its own records about the
 * person. These hooks are the agents' half — what one of them remembers, correcting it and
 * forgetting it (in that agent's editor).
 */

export const AGENT_MEMORY_TYPES = [
  'short_term',
  'long_term',
  'preference',
  'fact',
  'situation',
] as const;
export type AgentMemoryType = (typeof AGENT_MEMORY_TYPES)[number];

export const AGENT_MEMORY_SENSITIVITIES = [
  'health',
  'religion',
  'politics',
  'sexuality',
  'ethnicity',
  'trade_union',
  'genetic',
  'biometric',
  'criminal',
] as const;
export type AgentMemorySensitivity = (typeof AGENT_MEMORY_SENSITIVITIES)[number];

/** One thing the agent remembers, as `GET /agents/:id/memory` lists it. */
export interface AgentMemory {
  id: string;
  type: AgentMemoryType;
  content: string;
  importance: number;
  source: 'user_stated' | 'inferred';
  confidence: number;
  sensitivity: AgentMemorySensitivity | null;
  validUntil: string | null;
  followUpAt: string | null;
  lastUsedAt: string | null;
  createdAt: string;
  updatedAt: string;
}

export type AgentMemoryEdit = Partial<
  Pick<AgentMemory, 'content' | 'type' | 'importance' | 'sensitivity' | 'validUntil' | 'followUpAt'>
>;

/** `null` when the agent is not one the caller may address (404). */
export function useAgentMemories(agentId: string) {
  const { isAuthenticated } = useOxy();
  return useQuery({
    queryKey: queryKeys.agents.memory(agentId),
    queryFn: async (): Promise<AgentMemory[] | null> => {
      try {
        const response = await apiClient.get<{ memories: AgentMemory[] }>(
          API_ROUTES.agents.memory(agentId),
        );
        return response.data.memories ?? [];
      } catch (error) {
        const status = errorStatus(error);
        if (status === 403 || status === 404) return null;
        throw error;
      }
    },
    enabled: isAuthenticated && agentId !== '',
    retry: false,
  });
}

/** Correcting one memory, and forgetting one or everything. */
export function useAgentMemoryMutations(agentId: string) {
  const queryClient = useQueryClient();
  // After a failure too: a 404 means the agent replaced it, and the list must catch up.
  const invalidate = () =>
    queryClient.invalidateQueries({ queryKey: queryKeys.agents.memory(agentId) });

  const edit = useMutation({
    mutationFn: async ({ id, changes }: { id: string; changes: AgentMemoryEdit }) => {
      await apiClient.patch(API_ROUTES.agents.memoryRecord(agentId, id), changes);
    },
    onSettled: invalidate,
  });

  const forget = useMutation({
    /** `id` omitted forgets everything this agent remembers about the caller. */
    mutationFn: async (id?: string) => {
      await apiClient.delete(
        id === undefined
          ? API_ROUTES.agents.memory(agentId)
          : API_ROUTES.agents.memoryRecord(agentId, id),
      );
    },
    onSettled: invalidate,
  });

  return { edit, forget };
}
