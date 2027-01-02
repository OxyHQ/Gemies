import apiClient from '@/shared/api/client';
import { queryKeys } from '@/shared/api/query-keys';
import { API_ROUTES } from '@/shared/api/routes';
import { useTranslation } from '@/shared/i18n/use-translation';
import { SettingsSkeletonRows } from '@/shared/ui/skeletons';
import { AgentCreatorField, AgentCreatorSection } from '@oxy.so/bloom/agent-creator';
import { Switch } from '@oxy.so/bloom/switch';
import { toast } from '@oxy.so/bloom/toast';
import { Muted } from '@oxy.so/bloom/typography';
import { useOxy } from '@oxy.so/services/ui/client';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';

interface ApprovalSetting {
  enabled: boolean;
}

export function AgentApprovalSettings({ agentId }: { agentId: string }) {
  const { t } = useTranslation();
  const { isAuthenticated, user, canUsePrivateApi } = useOxy();
  const queries = useQueryClient();
  const queryKey = queryKeys.agents.actionApprovals(agentId, user?.id);
  const route = API_ROUTES.agents.actionApprovals(agentId);
  const setting = useQuery({
    queryKey,
    queryFn: async () => (await apiClient.get<ApprovalSetting>(route)).data,
    enabled: canUsePrivateApi && Boolean(agentId),
    retry: false,
  });
  const update = useMutation({
    mutationFn: async (enabled: boolean) =>
      (await apiClient.patch<ApprovalSetting>(route, { enabled })).data,
    onSuccess: (value) => queries.setQueryData(queryKey, value),
    onError: () => toast.error(t('settings.saveFailed')),
  });
  if (!isAuthenticated || setting.isError) return null;
  const label = t('agents.editor.approvals.enabled');

  return (
    <AgentCreatorSection title={t('agents.editor.approvals.title')}>
      {setting.data ? (
        <>
          <AgentCreatorField label={label} divider={false}>
            <Switch
              accessibilityLabel={label}
              checked={setting.data.enabled}
              disabled={update.isPending}
              onCheckedChange={(enabled) => update.mutate(enabled)}
            />
          </AgentCreatorField>
          <Muted>{t('agents.editor.approvals.description')}</Muted>
        </>
      ) : (
        <SettingsSkeletonRows control="switch" rows={1} />
      )}
    </AgentCreatorSection>
  );
}
