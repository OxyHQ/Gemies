import type { AgentDraft } from '@/features/agents/runtime/use-agent-autosave';
import { agentDisplayName } from '@/features/agents/model/identity';
import { AgentMemorySection } from '@/features/agents/ui/edit/sections/agent-memory-section';
import { AgentSkillsSection } from '@/features/agents/ui/edit/sections/agent-skills-section';
import { useAliaSettings } from '@/features/settings/ui/settings-context';
import type { Agent } from '@/shared/contracts/agents';
import { useTranslation } from '@/shared/i18n/use-translation';
import { ALIA_LEAD } from '@gemies/sdk';
import { ALIA_GEMIE_ID } from '@gemies/sdk/model';
import { AgentCreatorSection } from '@oxy.so/bloom/agent-creator';
import { Button } from '@oxy.so/bloom/button';
import { RiCloseLine } from '@oxy.so/bloom/icons/RiCloseLine';
import { Textarea } from '@oxy.so/bloom/textarea';
import { createTokenStyles } from '@oxy.so/bloom/theme';
import { Text } from '@oxy.so/bloom/typography';
import { useOxy } from '@oxy.so/services/ui/client';
import type { ReactNode } from 'react';
import { ScrollView, View } from 'react-native';

type ContextDraft = Pick<AgentDraft, 'systemPrompt' | 'skills'>;

export function AgentContext({
  agent,
  draft,
  edit,
  onClose,
}: {
  agent: Agent;
  draft?: ContextDraft;
  edit?: (patch: Partial<ContextDraft>) => void;
  onClose?: () => void;
}) {
  const { t } = useTranslation();
  const { isAuthenticated } = useOxy();
  const settings = useAliaSettings();
  const isAlia = agent._id === ALIA_GEMIE_ID;
  const name = isAlia ? ALIA_LEAD.name : agentDisplayName(agent);
  const editable = draft !== undefined && edit !== undefined;
  const memory = t('agents.context.memory');
  const notice = !isAuthenticated
    ? t('agents.context.signIn')
    : agent.external
      ? t('agents.context.external')
      : undefined;

  return (
    <AgentContextPanel
      name={name}
      isAlia={isAlia}
      notice={notice}
      draft={editable ? draft : undefined}
      edit={editable ? edit : undefined}
      onClose={onClose}
      memory={
        notice !== undefined || isAlia ? undefined : (
          <AgentMemorySection agentId={agent._id} name={name} title={memory} />
        )
      }
      onOpenAliaMemory={isAlia ? () => settings.open('memory') : undefined}
      skills={
        notice === undefined ? (
          <AgentSkillsSection
            isAlia={isAlia}
            skills={draft?.skills}
            onChange={editable ? (skills) => edit({ skills }) : undefined}
          />
        ) : undefined
      }
    />
  );
}

export function AgentContextPanel({
  name,
  isAlia,
  notice,
  draft,
  edit,
  onClose,
  memory,
  onOpenAliaMemory,
  skills,
}: {
  name: string;
  isAlia?: boolean;
  notice?: string;
  draft?: ContextDraft;
  edit?: (patch: Partial<ContextDraft>) => void;
  onClose?: () => void;
  memory?: ReactNode;
  onOpenAliaMemory?: () => void;
  skills?: ReactNode;
}) {
  const { t } = useTranslation();
  const styles = useStyles();
  const editable = draft !== undefined && edit !== undefined;
  const instructions = t('agents.context.instructions');

  return (
    <View style={styles.surface} testID="agent-context">
      <View style={styles.header}>
        <View style={styles.heading}>
          <Text variant="body-2-semibold" accessibilityRole="header">
            {t('agents.context.title')}
          </Text>
          <Text variant="body-2-regular" style={styles.secondary}>
            {name}
          </Text>
        </View>
        {onClose ? (
          <Button
            size="sm"
            appearance="subtle"
            tone="neutral"
            iconOnly
            leadingIcon={RiCloseLine}
            accessibilityLabel={t('agents.context.close')}
            onPress={onClose}
          />
        ) : null}
      </View>
      <ScrollView contentContainerStyle={styles.content}>
        {notice !== undefined ? (
          <Text variant="body-2-regular">{notice}</Text>
        ) : (
          <>
            {editable ? (
              <Text variant="body-2-regular" style={styles.secondary}>
                {t('agents.context.autoSave')}
              </Text>
            ) : null}
            <AgentCreatorSection title={instructions}>
              <View style={styles.cardBody}>
                {editable ? (
                  <Textarea
                    accessibilityLabel={instructions}
                    size="sm"
                    autoResize
                    rows={5}
                    maxRows={16}
                    value={draft.systemPrompt}
                    onChangeText={(systemPrompt) => edit({ systemPrompt })}
                    placeholder={t('agents.context.instructionsPlaceholder')}
                  />
                ) : (
                  <Text variant="body-2-regular">
                    {t(
                      isAlia
                        ? 'agents.context.aliaInstructions'
                        : 'agents.context.privateInstructions',
                    )}
                  </Text>
                )}
              </View>
            </AgentCreatorSection>
            {onOpenAliaMemory ? (
              <AgentCreatorSection title={t('agents.context.memory')}>
                <View style={styles.cardBody}>
                  <Button size="sm" appearance="outline" tone="neutral" onPress={onOpenAliaMemory}>
                    {t('agents.context.manageMemory')}
                  </Button>
                </View>
              </AgentCreatorSection>
            ) : (
              memory
            )}
            {skills}
          </>
        )}
      </ScrollView>
    </View>
  );
}

const useStyles = createTokenStyles((t) => ({
  surface: { flexGrow: 1, flexShrink: 1, flexBasis: '0%', backgroundColor: t.background },
  header: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    borderBottomWidth: 1,
    borderColor: t.border,
    paddingHorizontal: 16,
    paddingVertical: 12,
  },
  heading: { flex: 1, gap: 2 },
  secondary: { color: t.mutedForeground },
  content: { gap: 16, padding: 16 },
  cardBody: { paddingVertical: 8, paddingInlineEnd: 10 },
}));
