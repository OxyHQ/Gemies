import { toElement } from '@oxy.so/bloom-language/core';
import * as Skeleton from '@oxy.so/bloom/skeleton';
import { useOxy } from '@oxy.so/services/ui/client';
import { useRouter } from 'expo-router';
import { useMemo } from 'react';
import { defaultGemie } from '@/features/agents/model/default-gemie';
import { useDefaultGemiePreference } from '@/features/agents/runtime/use-default-gemie';
import { useMyAgents } from '@/features/agents/runtime/use-my-agents';
import { GemieCatalogueAction } from '@/features/agents/ui/GemieCatalogueAction.bloom';
import { AgentCatalogueScreen } from '@/features/agents/ui/agent-catalogue-screen';
import { AgentThreadScreen } from '@/features/agents/ui/agent-thread-screen';
import { ChatWorkspace } from '@/features/chat/ui/chat-workspace';
import { useTranslation } from '@/shared/i18n/use-translation';
import { gemieThreadAddress } from '@/shared/routing/agent-address';
import { EmptyState } from '@/shared/ui/empty-state';
import { ShellTopToolbar } from '@/shared/ui/page-chrome';

export default function PersonalGemiePage() {
  const { t } = useTranslation();
  const router = useRouter();
  const { user, isAuthResolved, isPrivateApiPending } = useOxy();
  const mine = useMyAgents();
  const preference = useDefaultGemiePreference();
  const agent = defaultGemie(mine.value, preference.value);
  const catalogue = useMemo(
    () =>
      toElement(
        GemieCatalogueAction({
          label: t('agents.exploreCatalogue'),
          onOpen: () => router.push('/agents'),
        }),
      ),
    [router, t],
  );
  const topToolbar = <ShellTopToolbar title="Gemies" actions={catalogue} />;
  if (
    !isAuthResolved ||
    (user &&
      (isPrivateApiPending ||
        mine.isLoading ||
        ((mine.value?.length ?? 0) > 1 && preference.isLoading)))
  ) {
    return (
      <ChatWorkspace topToolbar={topToolbar}>
        <Skeleton.Region>
          <Skeleton.Text style={{ width: '60%' }} />
          <Skeleton.Text style={{ width: '40%' }} />
        </Skeleton.Region>
      </ChatWorkspace>
    );
  }
  if (user && !mine.value && mine.status === 'error') {
    return (
      <ChatWorkspace topToolbar={topToolbar}>
        <EmptyState
          title={t('agents.loadFailed')}
          action={{ label: t('agents.retry'), onPress: mine.refresh }}
        />
      </ChatWorkspace>
    );
  }
  return user && agent ? (
    <AgentThreadScreen
      key={agent._id}
      thread={gemieThreadAddress(agent)}
      toolbarAction={catalogue}
    />
  ) : (
    <AgentCatalogueScreen />
  );
}
