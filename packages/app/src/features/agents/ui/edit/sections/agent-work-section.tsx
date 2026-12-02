import { useUpdateAgent } from '@/features/agents/runtime/use-agents';
import { useMyAgents } from '@/features/agents/runtime/use-my-agents';
import { EditorSelect } from '@/features/agents/ui/edit/sections/editor-select';
import { useTranslation } from '@/shared/i18n/use-translation';
import { SettingsSkeletonRows } from '@/shared/ui/skeletons';
import { AgentCreatorField, AgentCreatorSection } from '@oxy.so/bloom/agent-creator';
import { Switch } from '@oxy.so/bloom/switch';
import { toast } from '@oxy.so/bloom/toast';
import { Text } from '@oxy.so/bloom/typography';
import { View } from 'react-native';
import { createTokenStyles } from '@oxy.so/bloom/theme';

/** This section's own strings. */
const K = 'agents.editor.work';

const WAKE_BUDGET_CHOICES = [15, 30, 60, 240, 1440] as const;
const DEFAULT_WAKE_BUDGET = 15;

/** Configure inbox attention and the gemie's computer. */
export function AgentWorkSection({ agentId, name }: { agentId: string; name: string }) {
  const styles = useStyles();
  const { t } = useTranslation();
  const { value: agents, isLoading: isPending } = useMyAgents();
  const update = useUpdateAgent();
  const agent = agents?.find((candidate) => candidate._id === agentId);
  const interval = agent?.scheduleInterval ?? null;
  const source = agent?.computerSource ?? 'alia';

  const save = async (
    updates: { scheduleInterval: number | null } | { computerSource: 'alia' | 'own' },
  ) => {
    try {
      await update.mutateAsync({ id: agentId, updates });
    } catch {
      toast.error(t('settings.saveFailed'));
    }
  };

  const choices = [
    ...(interval !== null && !WAKE_BUDGET_CHOICES.some((choice) => choice === interval)
      ? [interval]
      : []),
    ...WAKE_BUDGET_CHOICES,
  ].map((minutes) => ({
    value: String(minutes),
    label:
      minutes <= 60
        ? t(`${K}.wakesPerHour`, { count: Math.floor(60 / minutes) })
        : t(`${K}.oneWakePerWindow`, { count: minutes }),
  }));

  return (
    <AgentCreatorSection title={t(`${K}.title`)}>
      {isPending ? (
        <SettingsSkeletonRows control="switch" rows={3} />
      ) : (
        <>
          <AgentCreatorField label={t(`${K}.attention`)} divider={false}>
            <Switch
              accessibilityLabel={t(`${K}.attentionLabel`, { name })}
              checked={interval !== null}
              disabled={update.isPending}
              onCheckedChange={(on) => save({ scheduleInterval: on ? DEFAULT_WAKE_BUDGET : null })}
            />
          </AgentCreatorField>
          {interval !== null && (
            <AgentCreatorField label={t(`${K}.wakeBudget`)}>
              <EditorSelect
                label={t(`${K}.wakeBudgetLabel`)}
                value={String(interval)}
                items={choices}
                disabled={update.isPending}
                onChange={(value) => save({ scheduleInterval: Number(value) })}
              />
            </AgentCreatorField>
          )}
          <AgentCreatorField label={t(`${K}.computer`)}>
            <EditorSelect
              label={t(`${K}.computerLabel`, { name })}
              value={source}
              disabled={update.isPending}
              items={[
                { value: 'alia', label: t(`${K}.computerAlia`) },
                { value: 'own', label: t(`${K}.computerOwn`, { name }) },
              ]}
              onChange={(value) => save({ computerSource: value === 'own' ? 'own' : 'alia' })}
            />
          </AgentCreatorField>
          <View style={styles.container}>
            <Text variant="body-2-regular" style={styles.mutedText}>
              {t(`${K}.computerNote`, { name })}
            </Text>
          </View>
        </>
      )}
    </AgentCreatorSection>
  );
}

const useStyles = createTokenStyles((t) => ({
  container: {
    borderTopWidth: 1,
    borderColor: t.border,
    paddingVertical: 10,
    paddingInlineEnd: 10,
  },
  mutedText: { color: t.mutedForeground },
}));
