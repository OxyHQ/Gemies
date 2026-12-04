import { useStore as useDataStore, withStore } from '@oxy.so/bloom-data';
import { useQueryClient } from '@tanstack/react-query';
import type { GemieRuntimeHost, GemieUsageFrame } from '@gemies/sdk/runtime';
import { resolveFaviconUrl } from '@clarity.surf/sdk';
import { useHaptics } from '@oxy.so/bloom/hooks';
import { useGlobalSearchParams, usePathname, useRouter } from 'expo-router';
import { useMemo, useRef } from 'react';
import { Platform } from 'react-native';
import { useCreditsFallbackStore } from '@/features/billing/runtime/credits-fallback-store';
import type { CreditsInfo } from '@/features/billing/runtime/use-credits';
import { parseContextUsage } from '@/features/chat/model/context-usage';
import {
  decideApproval,
  listApprovalGrants,
  revokeApprovalGrant,
} from '@/features/chat/runtime/decide-approval';
import {
  listTurnCheckpoints,
  revertTurnCheckpoint,
} from '@/features/chat/runtime/turn-checkpoints';
import { useStore } from '@/features/chat/runtime/global-store';
import { useModelStore } from '@/features/chat/runtime/model-store';
import { heldMyAgents, refreshMyAgents } from '@/shared/api/account-data';
import { useAgentRowPreview } from '@/features/chat/runtime/use-agent-row-preview';
import type { UsageWarning } from '@/features/chat/runtime/use-credit-warnings';
import { useUIStore } from '@/features/chat/runtime/ui-store';
import { USER_MEMORY_QUERY_KEY } from '@/features/memory/runtime/use-user-data';
import { queryKeys } from '@/shared/api/query-keys';
import { agentChatRoute, savedChatRoute } from '@/shared/routing/agent-address';
import { collectDeviceInfo } from '@/shared/platform/device-info';

/** Server tools that mutate the user's memory document (see packages/api `lib/tools/user-memory.ts`). */
const MEMORY_WRITING_TOOLS = new Set([
  'saveUserMemory',
  'updateUserMemory',
  'forgetUserMemory',
  'updateUserPreferences',
  'updateUserContext',
]);

/** Server tools that create or change the person's agents (`lib/tools/agent-create.ts`, `agent-manage.ts`). */
const AGENT_WRITING_TOOLS = new Set(['createAgent', 'updateAgent']);

/**
 * What the Alia app tells the SDK's conversation runtime about itself.
 *
 * The runtime — transport, cache, streaming, drafts, failed turns — is the SDK's, the same one the
 * bottom sheet runs. This is only what belongs to the app around it: its routes, its credits and
 * memory, its right panel and its sidebar's agent rows.
 */
export function useAliaHost(): GemieRuntimeHost {
  const router = useRouter();
  const pathname = usePathname();
  const { threadId } = useGlobalSearchParams<{ threadId?: string }>();
  const queryClient = useQueryClient();
  const store = useDataStore();
  const previewAgentRow = useAgentRowPreview();
  const haptic = useHaptics();

  // Read when a conversation is opened, not when the host is built: a pathname that changed
  // would otherwise rebuild the host (and re-subscribe every thread) on every navigation.
  const routeRef = useRef({ pathname, threadId });
  routeRef.current = { pathname, threadId };

  return useMemo<GemieRuntimeHost>(
    () => ({
      deviceInfo: collectDeviceInfo,
      turnRequest: () => ({
        pairedPhones: true,
        deepResearch: useStore.getState().deepResearchMode,
      }),
      onTurnStart: () => useStore.getState().setBottomChatHeightHandler(true),
      onOutput: () => haptic(),
      onCreditsFallback: () => useCreditsFallbackStore.getState().setActive(true),
      onUsage: (usage: GemieUsageFrame) => {
        // A turn's usage frame is the last word on how it was served: one without the fallback
        // ends the notice.
        useCreditsFallbackStore.getState().setActive(usage.fallback !== undefined);
        queryClient.setQueriesData<CreditsInfo>({ queryKey: queryKeys.credits.info }, (old) =>
          old ? { ...old, credits: usage.credits_remaining ?? old.credits } : old,
        );
        // The balance is set from the frame; the rest (the usage window) is refetched.
        void queryClient.invalidateQueries({ queryKey: queryKeys.credits.info });
        // The person's own spending, as the server measured it — shown before a turn
        // fails, by `useCreditWarnings`.
        const warning = usage.credit_warning;
        if (warning && (warning.level === 'warning' || warning.level === 'critical')) {
          queryClient.setQueryData<UsageWarning>(queryKeys.credits.usageWarning, {
            level: warning.level,
            daysRemaining: Number(warning.daysRemaining),
            todaySpend: Number(warning.todaySpend),
            avgDailySpend: Number(warning.avgDailySpend),
            currentModelMultiplier:
              typeof warning.currentModelMultiplier === 'number'
                ? warning.currentModelMultiplier
                : undefined,
          });
        }
      },
      // The assistant just rewrote the memory document, or made or changed one of the person's
      // agents, so any screen showing them (the sidebar's agent rows) is out of date.
      onToolResult: ({ name }) => {
        if (name && MEMORY_WRITING_TOOLS.has(name)) {
          void queryClient.invalidateQueries({ queryKey: USER_MEMORY_QUERY_KEY });
        }
        if (name && AGENT_WRITING_TOOLS.has(name)) {
          withStore(store, refreshMyAgents);
        }
      },
      onArtifact: (artifact) => {
        const ui = useUIStore.getState();
        ui.addCanvasArtifact(artifact as Parameters<typeof ui.addCanvasArtifact>[0]);
        ui.setRightPanel('canvas');
      },
      onContext: (conversationId, payload) => {
        const usage = parseContextUsage(payload);
        if (usage) useUIStore.getState().setContextUsage(conversationId, usage);
      },
      onAgentTurn: ({ turnId, agentId, conversationId }) =>
        useUIStore.getState().openAgentPanel(turnId, agentId, conversationId),
      // A coding CLI asked its user for permission mid-turn; the answer goes to Gemies.
      onApprovalDecision: decideApproval,
      listApprovalGrants,
      revokeApprovalGrant,
      // What a coding CLI's turns changed on their computer, and going back to before one.
      listTurnCheckpoints,
      revertTurnCheckpoint,
      onTurnPreview: previewAgentRow,
      // The work of a turn is read in the right panel. A running turn's first tool opens it only
      // while nothing else is open: a reader who has the canvas up keeps it.
      showThought: (opening) => {
        const ui = useUIStore.getState();
        if (opening === 'automatic' && ui.rightPanel !== null) return false;
        ui.setRightPanel('thought');
        return true;
      },
      faviconUrl: resolveFaviconUrl,
      openDirectChat: ({ id, handle }) => {
        const known = withStore(store, heldMyAgents)?.find((agent) => agent._id === id);
        const target = agentChatRoute({ _id: id, handle: known?.handle ?? handle ?? null });
        const route = routeRef.current;
        if (route.pathname !== target || route.threadId !== undefined) router.push(target);
      },
      // Web replaces the empty chat's history entry. On mobile the home belongs to the
      // retained tab navigator, so the saved conversation opens in the detail stack above it.
      openConversation: (id) => {
        const target = savedChatRoute(id);
        if (Platform.OS === 'web' && routeRef.current.pathname === '/') router.replace(target);
        else router.push(target);
      },
      closeConversation: () => {
        if (Platform.OS === 'web') router.replace('/(app)');
        else router.dismissTo('/');
      },
    }),
    [queryClient, store, previewAgentRow, router, haptic],
  );
}
