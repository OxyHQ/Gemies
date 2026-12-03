import { agentEditRoute, type AgentEditorMode } from '@/shared/routing/agent-address';
import { useUIStore } from '@/features/chat/runtime/ui-store';
import { queryKeys } from '@/shared/api/query-keys';
import type { Agent } from '@/shared/contracts/agents';
import { useIsLargeScreen } from '@/shared/platform/use-is-large-screen';
import { heldMyAgents } from '@/shared/api/account-data';
import { useStore, withStore } from '@oxy.so/bloom-data';
import { useQueryClient } from '@tanstack/react-query';
import { useRouter } from 'expo-router';
import { useCallback } from 'react';

/**
 * Open an agent's editor where the screen has room for it: the right panel beside the
 * conversation (as Bloom's multi-agent chat shows it) from the `md` breakpoint up, and its own
 * screen, `/@handle/edit`, on a phone — a panel there would be a drawer over the chat it edits.
 *
 * The handle is read from what the app already holds of the agent (its page or the person's own
 * list); a gemie with no handle to address it by (one with no Oxy account, or Alia until hers
 * exists) opens at `/agents/edit/<id>` (`agentEditRoute`).
 */
export function useOpenAgentEditor(): (agentId: string, mode?: AgentEditorMode) => void {
  const router = useRouter();
  const isLargeScreen = useIsLargeScreen();
  const queryClient = useQueryClient();
  const store = useStore();
  return useCallback(
    (agentId: string, mode?: AgentEditorMode) => {
      if (isLargeScreen) {
        useUIStore.getState().openAgentEditor(agentId, mode);
        return;
      }
      const known =
        queryClient.getQueryData<Agent>(queryKeys.agents.detail(agentId)) ??
        withStore(store, heldMyAgents)?.find((agent) => agent._id === agentId);
      router.push(agentEditRoute({ _id: agentId, handle: known?.handle ?? null }, mode));
    },
    [isLargeScreen, router, queryClient, store],
  );
}
