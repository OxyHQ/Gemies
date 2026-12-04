import { useAgent } from '@/features/agents/runtime/use-agents';
import { AgentContextSurface } from '@/features/agents/ui/edit/agent-context-surface';
import { AgentEditor } from '@/features/agents/ui/edit/agent-editor';
import { LockedGemieEditor } from '@/features/agents/ui/edit/locked-gemie-editor';
import {
  AgentEditorLoadFailed,
  AgentEditorLoading,
} from '@/features/agents/ui/edit/agent-editor-load-states';
import type { AgentEditorMode } from '@/shared/routing/agent-address';

/**
 * Load the agent, then hand it to the editor. Shared by the panel and by the phone's screen
 * (`app/(app)/(own-toolbar)/[username]/edit.tsx`), so neither carries the other's chrome.
 */
export function AgentEditorLoader({
  agentId,
  mode = 'profile',
  onBackToList,
  onClose,
}: {
  agentId: string | undefined;
  mode?: AgentEditorMode;
  onBackToList: () => void;
  /** Closes the panel the editor is in; absent on the phone's screen, whose header has Back. */
  onClose?: () => void;
}) {
  const { data: agent, isError, error, refetch } = useAgent(agentId);
  if (agent !== undefined) {
    if (mode === 'context' && agent.viewer?.mayEdit !== true) {
      return <AgentContextSurface key={agent._id} agent={agent} onClose={onClose} />;
    }
    // Fields that would save nothing are never drawn: a gemie the caller may not change opens with
    // its identity as text and only what they may grant it (their accounts, on Alia), or not at all.
    if (agent.viewer?.mayEdit === false) {
      return agent.viewer.mayGrantAccounts ? (
        <LockedGemieEditor key={agent._id} agent={agent} onClose={onClose} />
      ) : (
        <AgentEditorLoadFailed
          notYours
          onRetry={() => void refetch()}
          onBackToList={onBackToList}
        />
      );
    }
    return <AgentEditor key={agent._id} agent={agent} mode={mode} onClose={onClose} />;
  }
  /**
   * A query that FAILED is not one that is loading: an errored query leaves `data` undefined
   * forever, so a 404 would read as a fetch in flight and never leave "Loading…" (#530).
   */
  if (isError) {
    return (
      <AgentEditorLoadFailed
        error={error}
        onRetry={() => void refetch()}
        onBackToList={onBackToList}
      />
    );
  }
  return <AgentEditorLoading />;
}
