import { useMyAgents } from '@/features/agents/runtime/use-my-agents';
import { EditorSelect } from './editor-select';
import apiClient from '@/shared/api/client';
import { errorStatus } from '@/shared/api/error-utils';
import { queryKeys } from '@/shared/api/query-keys';
import { API_ROUTES } from '@/shared/api/routes';
import { useTranslation } from '@/shared/i18n/use-translation';
import { SettingsSkeletonRows } from '@/shared/ui/skeletons';
import { AgentCreatorField, AgentCreatorSection } from '@oxy.so/bloom/agent-creator';
import { Button } from '@oxy.so/bloom/button';
import { confirm } from '@oxy.so/bloom/surfaces';
import { toast } from '@oxy.so/bloom/toast';
import { Text } from '@oxy.so/bloom/typography';
import { useOxy } from '@oxy.so/services/ui/client';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import * as Clipboard from 'expo-clipboard';

const K = 'agents.editor.channelBindings';
const platforms = { discord: 'Discord', slack: 'Slack', whatsapp: 'WhatsApp' } as const;

interface Binding {
  id: string;
  platform: keyof typeof platforms;
  scope: 'channel' | 'server' | 'dm';
  targetId: string;
}

export function AgentChannelBindingsSection({ agentId }: { agentId: string }) {
  const { t } = useTranslation();
  const { isAuthenticated, user, canUsePrivateApi } = useOxy();
  const owned = useMyAgents();
  const client = useQueryClient();
  const defaultsPath = API_ROUTES.agents.sharedBotDefault;
  const defaultKey = queryKeys.agents.sharedBotDefault(user?.id ?? '');
  const defaults = useQuery({
    queryKey: defaultKey,
    queryFn: async () => (await apiClient.get<{ agentIds: (string | null)[] }>(defaultsPath)).data,
    enabled: canUsePrivateApi && !!user,
  });
  const saveDefault = useMutation({
    mutationFn: async (id: string) =>
      (
        await apiClient.put<{ agentIds: (string | null)[] }>(defaultsPath, {
          agentId: id === 'alia' ? null : id,
        })
      ).data,
    onSuccess: (saved) => client.setQueryData(defaultKey, saved),
    onError: () => toast.error(t(`${K}.defaultFailed`)),
  });
  const agentIds = defaults.data?.agentIds ?? [];
  const options = [
    { value: 'alia', label: t(`${K}.aliaDefault`) },
    ...(owned.value ?? [])
      .filter((agent) => agent.ownerOxyAccountId === user?.id && agent.status === 'active')
      .map((agent) => ({ value: agent._id, label: agent.name || agent.handle || agent.tagline })),
  ];
  const selected = agentIds.length === 1 ? (agentIds[0] ?? 'alia') : '';
  const path = API_ROUTES.agents.channelBindings(agentId);
  const bindings = useQuery({
    queryKey: queryKeys.agents.channelBindings(agentId),
    queryFn: async () => {
      const { data } = await apiClient.get<{ bindings: Binding[] }>(path);
      return data.bindings;
    },
    enabled: canUsePrivateApi,
    retry: (count, err) => errorStatus(err) !== 404 && count < 2,
  });
  const generate = useMutation({
    mutationFn: async () => {
      const { data } = await apiClient.post<{ code: string; expiresAt: string }>(`${path}/code`);
      return data;
    },
    onError: () => toast.error(t(`${K}.actionFailed`)),
  });
  const remove = useMutation({
    mutationFn: async (id: string) => apiClient.delete(`${path}/${id}`),
    onSuccess: () => void bindings.refetch(),
    onError: () => toast.error(t(`${K}.actionFailed`)),
  });
  if (!isAuthenticated || errorStatus(bindings.error) === 404) return null;

  const link = generate.data;
  const copyCode = async () => {
    if (!link || Date.parse(link.expiresAt) <= Date.now()) {
      toast.error(t(`${K}.expired`));
      return;
    }
    await Clipboard.setStringAsync(link.code);
    toast.success(t(`${K}.copied`));
  };

  return (
    <AgentCreatorSection title={t(`${K}.title`)}>
      {bindings.isPending ? (
        <SettingsSkeletonRows rows={2} control="none" />
      ) : (
        <>
          <AgentCreatorField label={t(`${K}.default`)} multiline>
            {defaults.isPending ? (
              <SettingsSkeletonRows rows={1} control="none" />
            ) : defaults.isError ? (
              <Button appearance="outline" size="sm" onPress={() => void defaults.refetch()}>
                {t(`${K}.loadDefaultFailed`)}
              </Button>
            ) : agentIds.length ? (
              <EditorSelect
                label={t(`${K}.default`)}
                value={selected}
                items={options}
                onChange={(id) => saveDefault.mutate(id)}
                disabled={saveDefault.isPending}
              />
            ) : (
              <Text variant="body-2-regular">{t(`${K}.linkForDefault`)}</Text>
            )}
          </AgentCreatorField>
          <AgentCreatorField label={t(`${K}.link`)} multiline>
            <Text variant="body-2-regular">{t(`${K}.howTo`)}</Text>
            <Button
              appearance="outline"
              size="sm"
              disabled={generate.isPending}
              onPress={() => generate.mutate()}
            >
              {t(`${K}.generate`)}
            </Button>
          </AgentCreatorField>
          {link ? (
            <AgentCreatorField label={t(`${K}.code`)} multiline>
              <Text selectable>{link.code}</Text>
              <Text variant="body-2-regular">{t(`${K}.expires`)}</Text>
              <Button
                appearance="outline"
                size="sm"
                onPress={() => void copyCode().catch(() => toast.error(t(`${K}.actionFailed`)))}
              >
                {t(`${K}.copy`)}
              </Button>
            </AgentCreatorField>
          ) : null}
          {(bindings.data ?? []).map((binding) => (
            <AgentCreatorField
              key={binding.id}
              label={`${platforms[binding.platform]} · ${t(`${K}.${binding.scope}`)}`}
              multiline
            >
              <Text variant="body-2-regular">{binding.targetId}</Text>
              <Button
                appearance="outline"
                size="sm"
                disabled={remove.isPending}
                onPress={async () => {
                  if (
                    await confirm({
                      title: t(`${K}.remove`),
                      description: t(`${K}.removeHint`),
                      destructive: true,
                    })
                  ) {
                    remove.mutate(binding.id);
                  }
                }}
              >
                {t(`${K}.remove`)}
              </Button>
            </AgentCreatorField>
          ))}
          <AgentCreatorField label={t(`${K}.bindings`)} multiline>
            {bindings.isError || bindings.data?.length === 0 ? (
              <Text variant="body-2-regular">
                {t(bindings.isError ? `${K}.loadFailed` : `${K}.empty`)}
              </Text>
            ) : null}
            <Button
              appearance="outline"
              size="sm"
              disabled={bindings.isFetching}
              onPress={() => void bindings.refetch()}
            >
              {t(`${K}.refresh`)}
            </Button>
          </AgentCreatorField>
        </>
      )}
    </AgentCreatorSection>
  );
}
