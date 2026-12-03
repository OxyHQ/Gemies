import { AgentEditorLoading } from '@/features/agents/ui/edit/agent-editor-load-states';
import { lazy, Suspense, type ComponentProps } from 'react';

const AgentContext = lazy(() =>
  import('./agent-context').then((module) => ({ default: module.AgentContext })),
);

export function AgentContextSurface(props: ComponentProps<typeof AgentContext>) {
  return (
    <Suspense fallback={<AgentEditorLoading />}>
      <AgentContext {...props} />
    </Suspense>
  );
}
