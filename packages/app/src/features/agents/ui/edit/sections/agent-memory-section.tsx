import {
  AGENT_MEMORY_SENSITIVITIES,
  AGENT_MEMORY_TYPES,
  useAgentMemories,
  useAgentMemoryMutations,
  type AgentMemory,
  type AgentMemoryEdit,
  type AgentMemorySensitivity,
  type AgentMemoryType,
} from '@/features/agents/runtime/use-agent-memory';
import { EditorSelect } from '@/features/agents/ui/edit/sections/editor-select';
import { errorStatus } from '@/shared/api/error-utils';
import { useTranslation } from '@/shared/i18n/use-translation';
import { SettingsSkeletonRows } from '@/shared/ui/skeletons';
import { AgentCreatorField, AgentCreatorSection } from '@oxy.so/bloom/agent-creator';
import { Button } from '@oxy.so/bloom/button';

import { RiDeleteBinLine } from '@oxy.so/bloom/icons/RiDeleteBinLine';
import { confirm } from '@oxy.so/bloom/surfaces';
import { TextFieldInput } from '@oxy.so/bloom/text-field';
import { Textarea } from '@oxy.so/bloom/textarea';
import { toast } from '@oxy.so/bloom/toast';
import { Text } from '@oxy.so/bloom/typography';
import { useState } from 'react';
import { View, StyleSheet } from 'react-native';

/** This section's own strings. */
const K = 'agents.editor.memory';

const NOT_SENSITIVE = 'none';

/** A stored instant as the `YYYY-MM-DD` the date fields hold. */
const dayOf = (value: string | null) => value?.slice(0, 10) ?? '';

/** The person's unsaved correction of one memory. */
interface Draft {
  content: string;
  type: AgentMemoryType;
  importance: number;
  sensitivity: AgentMemorySensitivity | null;
  validUntil: string;
  followUpAt: string;
}

const draftOf = (memory: AgentMemory): Draft => ({
  content: memory.content,
  type: memory.type,
  importance: memory.importance,
  sensitivity: memory.sensitivity,
  validUntil: dayOf(memory.validUntil),
  followUpAt: dayOf(memory.followUpAt),
});

/** What the draft changes, or null when a date in it is not one. */
function changesOf(memory: AgentMemory, draft: Draft): AgentMemoryEdit | null {
  const before = draftOf(memory);
  const changes: AgentMemoryEdit = {};
  if (draft.content !== before.content) changes.content = draft.content;
  if (draft.type !== before.type) changes.type = draft.type;
  if (draft.importance !== before.importance) changes.importance = draft.importance;
  if (draft.sensitivity !== before.sensitivity) changes.sensitivity = draft.sensitivity;
  // True through the whole of its last day; followed up on mid-morning.
  for (const [field, time] of [
    ['validUntil', '23:59:59'],
    ['followUpAt', '10:00:00'],
  ] as const) {
    if (draft[field] === before[field]) continue;
    if (draft[field] === '') {
      changes[field] = null;
      continue;
    }
    const date = new Date(`${draft[field]}T${time}Z`);
    if (!/^\d{4}-\d{2}-\d{2}$/.test(draft[field]) || Number.isNaN(date.getTime())) return null;
    changes[field] = date.toISOString();
  }
  return changes;
}

/** Where a memory is from, how long it holds and whether it is special, in one line each. */
function MemoryFacts({ memory, name }: { memory: AgentMemory; name: string }) {
  const { t, locale } = useTranslation();
  const date = (value: string) => new Date(value).toLocaleDateString(locale);
  const ended = memory.validUntil !== null && new Date(memory.validUntil) <= new Date();
  const facts = [
    memory.source === 'user_stated'
      ? t(`${K}.stated`)
      : t(`${K}.inferred`, { name, percent: Math.round(memory.confidence * 100) }),
    t(`${K}.importance.${memory.importance}`),
    memory.validUntil
      ? t(ended ? `${K}.ended` : `${K}.until`, { date: date(memory.validUntil) })
      : t(`${K}.noEnd`),
    ...(memory.sensitivity
      ? [t(`${K}.sensitive`, { category: t(`${K}.categories.${memory.sensitivity}`) })]
      : []),
    ...(memory.followUpAt ? [t(`${K}.followUp`, { date: date(memory.followUpAt) })] : []),
  ];
  return <Text variant="caption-1-regular">{facts.join(' · ')}</Text>;
}

/** One memory: read, correct or forget it. */
function MemoryRow({
  agentId,
  name,
  memory,
  divider,
  onForget,
}: {
  agentId: string;
  name: string;
  memory: AgentMemory;
  divider: boolean;
  onForget?: (memory: AgentMemory) => void;
}) {
  const { t } = useTranslation();
  const { edit } = useAgentMemoryMutations(agentId);
  const [draft, setDraft] = useState<Draft | null>(null);
  const change = (patch: Partial<Draft>) =>
    setDraft((current) => (current ? { ...current, ...patch } : current));

  const changes = draft ? changesOf(memory, draft) : {};
  const dirty = changes === null || Object.keys(changes).length > 0;

  const handleSave = async () => {
    if (!changes) {
      toast.error(t(`${K}.badDate`));
      return;
    }
    try {
      await edit.mutateAsync({ id: memory.id, changes });
      setDraft(null);
      toast.success(t('settings.saveSuccess'));
    } catch (error) {
      toast.error(
        errorStatus(error) === 404 ? t(`${K}.changedMeanwhile`) : t('settings.saveFailed'),
      );
    }
  };

  return (
    <AgentCreatorField label={t(`${K}.types.${memory.type}`)} multiline divider={divider}>
      <View style={styles.stack}>
        {draft && onForget ? (
          <>
            <Textarea
              accessibilityLabel={t(`${K}.content`)}
              size="sm"
              value={draft.content}
              onChangeText={(content) => change({ content })}
              autoResize
              rows={2}
              maxRows={8}
            />
            <EditorSelect
              label={t(`${K}.type`)}
              value={draft.type}
              items={AGENT_MEMORY_TYPES.map((type) => ({
                value: type,
                label: t(`${K}.types.${type}`),
              }))}
              onChange={(type) => change({ type: type as AgentMemoryType })}
            />
            <EditorSelect
              label={t(`${K}.importanceLabel`)}
              value={String(draft.importance)}
              items={[1, 2, 3].map((level) => ({
                value: String(level),
                label: t(`${K}.importance.${level}`),
              }))}
              onChange={(level) => change({ importance: Number(level) })}
            />
            <EditorSelect
              label={t(`${K}.sensitivityLabel`)}
              value={draft.sensitivity ?? NOT_SENSITIVE}
              items={[NOT_SENSITIVE, ...AGENT_MEMORY_SENSITIVITIES].map((category) => ({
                value: category,
                label: t(`${K}.categories.${category}`),
              }))}
              onChange={(category) =>
                change({
                  sensitivity:
                    category === NOT_SENSITIVE ? null : (category as AgentMemorySensitivity),
                })
              }
            />
            <TextFieldInput
              label={t(`${K}.validUntil`)}
              size="sm"
              placeholder={t(`${K}.datePlaceholder`)}
              value={draft.validUntil}
              onChangeText={(validUntil) => change({ validUntil })}
              autoCapitalize="none"
              autoCorrect={false}
            />
            {/* Never offered where the server would refuse it. */}
            {draft.sensitivity === null &&
            (memory.source === 'user_stated' || draft.content !== memory.content) ? (
              <TextFieldInput
                label={t(`${K}.followUpOn`)}
                size="sm"
                placeholder={t(`${K}.datePlaceholder`)}
                value={draft.followUpAt}
                onChangeText={(followUpAt) => change({ followUpAt })}
                autoCapitalize="none"
                autoCorrect={false}
              />
            ) : null}
          </>
        ) : (
          <>
            <Text variant="body-2-regular">{memory.content}</Text>
            <MemoryFacts memory={memory} name={name} />
          </>
        )}
        {onForget && (
          <View style={styles.row}>
            <Button.Group size="sm" accessibilityLabel={memory.content}>
              {draft ? (
                <>
                  <Button onPress={handleSave} disabled={!dirty || edit.isPending}>
                    {t('settings.saveButton')}
                  </Button>
                  <Button onPress={() => setDraft(null)} disabled={edit.isPending}>
                    {t('common.cancel')}
                  </Button>
                </>
              ) : (
                <Button onPress={() => setDraft(draftOf(memory))}>{t(`${K}.edit`)}</Button>
              )}
              <Button
                iconOnly
                leadingIcon={RiDeleteBinLine}
                accessibilityLabel={`${t(`${K}.forget`)}: ${memory.content}`}
                onPress={() => onForget(memory)}
              />
            </Button.Group>
          </View>
        )}
      </View>
    </AgentCreatorField>
  );
}

/**
 * What the agent remembers about the person: its own records, not Alia's memory. Each says where it
 * is from and how long it holds, and can be corrected or forgotten, one at a time or all at once.
 */
export function AgentMemorySection({
  agentId,
  name,
  title: heading,
  readOnly = false,
}: {
  agentId: string;
  name: string;
  title?: string;
  readOnly?: boolean;
}) {
  const { t } = useTranslation();
  const title = heading ?? t(`${K}.title`);
  const { data: memories, isPending, isError, refetch } = useAgentMemories(agentId);
  const { forget } = useAgentMemoryMutations(agentId);

  const handleForget = async (memory?: AgentMemory) => {
    const ok = await confirm({
      title: memory ? t(`${K}.forgetOneTitle`) : t(`${K}.forgetAllTitle`, { name }),
      description: memory
        ? `${memory.content}\n\n${t(`${K}.forgetDescription`, { name })}`
        : t(`${K}.forgetDescription`, { name }),
      confirmLabel: t(`${K}.forget`),
      cancelLabel: t('common.cancel'),
      destructive: true,
    });
    if (!ok) return;
    try {
      await forget.mutateAsync(memory?.id);
      toast.success(t(`${K}.forgotten`));
    } catch {
      toast.error(t(`${K}.forgetFailed`));
    }
  };

  return (
    <AgentCreatorSection title={title}>
      {isPending ? (
        <SettingsSkeletonRows control="none" rows={2} />
      ) : isError ? (
        <AgentCreatorField label={title} divider={false}>
          <View style={styles.stack}>
            <Text variant="body-2-regular">{t(`${K}.loadFailed`)}</Text>
            <Button size="sm" appearance="outline" tone="neutral" onPress={() => void refetch()}>
              {t('agents.retry')}
            </Button>
          </View>
        </AgentCreatorField>
      ) : memories === null ? (
        <AgentCreatorField label={title} divider={false}>
          <Text variant="body-2-regular">{t(`${K}.unavailable`)}</Text>
        </AgentCreatorField>
      ) : !memories?.length ? (
        <AgentCreatorField label={title} divider={false}>
          <Text variant="body-2-regular">{t(`${K}.empty`, { name })}</Text>
        </AgentCreatorField>
      ) : (
        <>
          {memories.map((memory, index) => (
            <MemoryRow
              key={memory.id}
              agentId={agentId}
              name={name}
              memory={memory}
              divider={index > 0}
              onForget={readOnly ? undefined : handleForget}
            />
          ))}
          {readOnly ? null : (
            <AgentCreatorField label={t(`${K}.forgetAll`)}>
              <Button
                size="sm"
                appearance="outline"
                tone="danger"
                leadingIcon={RiDeleteBinLine}
                onPress={() => handleForget()}
              >
                {t(`${K}.forgetAllTitle`, { name })}
              </Button>
            </AgentCreatorField>
          )}
        </>
      )}
    </AgentCreatorSection>
  );
}

const styles = StyleSheet.create({
  stack: { gap: 8 },
  row: { flexDirection: 'row', justifyContent: 'flex-end' },
});
