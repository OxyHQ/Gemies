import { useAliaSettings } from '@/features/settings/ui/settings-context';
import { useInstalledSkills } from '@/features/skills/runtime/use-skills';
import type { Agent } from '@/shared/contracts/agents';
import { useTranslation } from '@/shared/i18n/use-translation';
import { SettingsSkeletonRows } from '@/shared/ui/skeletons';
import { GrantSwitchRow } from '@gemies/sdk/connectors';
import { AgentCreatorSection } from '@oxy.so/bloom/agent-creator';
import { Button } from '@oxy.so/bloom/button';
import { createTokenStyles } from '@oxy.so/bloom/theme';
import { Text } from '@oxy.so/bloom/typography';
import { View } from 'react-native';

type Skill = Agent['skills'][number];
const K = 'agents.context.skills';

export function AgentSkillsSection({
  isAlia,
  skills,
  onChange,
}: {
  isAlia: boolean;
  skills?: Skill[];
  onChange?: (skills: Skill[]) => void;
}) {
  const { t } = useTranslation();
  const styles = useStyles();
  const title = t(`${K}.title`);

  return (
    <AgentCreatorSection title={title}>
      {onChange !== undefined || isAlia ? (
        <SkillLinks isAlia={isAlia} linked={skills ?? []} onChange={onChange} />
      ) : (
        <View style={styles.row}>
          <Text variant="body-2-regular">{t(`${K}.private`)}</Text>
        </View>
      )}
    </AgentCreatorSection>
  );
}

function SkillLinks({
  isAlia,
  linked,
  onChange,
}: {
  isAlia: boolean;
  linked: Skill[];
  onChange?: (skills: Skill[]) => void;
}) {
  const { t } = useTranslation();
  const styles = useStyles();
  const settings = useAliaSettings();
  const { data: installed = [], isPending, isError, refetch } = useInstalledSkills();
  const linkedIds = new Set(linked.map(({ _id }) => _id));
  const rows = isAlia
    ? installed.filter((skill) => skill.enabled)
    : [...linked, ...installed.filter((skill) => !linkedIds.has(skill._id))];

  return (
    <>
      {rows.map(({ _id, name, displayName, icon, color }, index) => {
        const label = displayName || name;
        const checked = linkedIds.has(_id);
        return onChange !== undefined && !isAlia ? (
          <GrantSwitchRow
            key={_id}
            first={index === 0}
            label={label}
            accessibilityLabel={label}
            checked={checked}
            onCheckedChange={(on) => {
              if (on !== checked) {
                onChange(
                  on
                    ? [...linked, { _id, name, displayName, icon, color }]
                    : linked.filter((skill) => skill._id !== _id),
                );
              }
            }}
          />
        ) : (
          <View key={_id} style={[styles.row, index > 0 && styles.divider]}>
            <Text variant="body-2-regular">{label}</Text>
          </View>
        );
      })}
      {isPending ? (
        <SettingsSkeletonRows control="none" rows={2} />
      ) : isError ? (
        <View style={styles.actions}>
          <Text variant="body-2-regular">{t(`${K}.loadFailed`)}</Text>
          <Button size="sm" appearance="outline" tone="neutral" onPress={() => void refetch()}>
            {t('agents.retry')}
          </Button>
        </View>
      ) : rows.length === 0 ? (
        <View style={styles.row}>
          <Text variant="body-2-regular">{t(`${K}.empty`)}</Text>
        </View>
      ) : null}
      <View style={styles.actions}>
        <Button
          size="sm"
          appearance="outline"
          tone="neutral"
          onPress={() => settings.open('skills')}
        >
          {t(`${K}.manage`)}
        </Button>
      </View>
    </>
  );
}

const useStyles = createTokenStyles((t) => ({
  row: { paddingVertical: 10, paddingInlineEnd: 10 },
  divider: { borderTopWidth: 1, borderColor: t.border },
  actions: { alignItems: 'flex-start', gap: 8, paddingVertical: 8, paddingInlineEnd: 10 },
}));
