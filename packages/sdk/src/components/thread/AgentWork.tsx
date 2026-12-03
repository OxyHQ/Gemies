import { Item } from '@oxy.so/bloom/item';
import { Loading } from '@oxy.so/bloom/loading';
import { RiArrowDownSLine } from '@oxy.so/bloom/icons/RiArrowDownSLine';
import { RiArrowRightSLine } from '@oxy.so/bloom/icons/RiArrowRightSLine';
import { RiCheckboxCircleLine } from '@oxy.so/bloom/icons/RiCheckboxCircleLine';
import { RiCloseCircleLine } from '@oxy.so/bloom/icons/RiCloseCircleLine';
import { RiEditLine } from '@oxy.so/bloom/icons/RiEditLine';
import { RiFileTextLine } from '@oxy.so/bloom/icons/RiFileTextLine';
import { RiForbidLine } from '@oxy.so/bloom/icons/RiForbidLine';
import { RiGlobalLine } from '@oxy.so/bloom/icons/RiGlobalLine';
import { RiSearchLine } from '@oxy.so/bloom/icons/RiSearchLine';
import { RiTerminalBoxLine } from '@oxy.so/bloom/icons/RiTerminalBoxLine';
import { RiToolsLine } from '@oxy.so/bloom/icons/RiToolsLine';
import { useTheme } from '@oxy.so/bloom/theme';
import { Muted } from '@oxy.so/bloom/typography';
import { useEffect, useState } from 'react';
import { StyleSheet, View } from 'react-native';
import { useLabels } from '../../lib/labels';
import {
  type AgentStep,
  type AgentStepKind,
  type AgentWork as AgentWorkLog,
  formatStepDuration,
  workElapsedMs,
} from '../../runtime/thread/agent-work';
import { fileChangeTotals } from '../../runtime/thread/file-changes';
import { formatElapsed } from '../../runtime/thread/thought-utils';
import { useStepOutput } from '../../runtime/use-step-output';
import { FileChangesViewer } from '../diff/FileChangesViewer';
import { CommandOutput } from './CommandOutput';

const KIND_ICONS = {
  command: RiTerminalBoxLine,
  read: RiFileTextLine,
  edit: RiEditLine,
  search: RiSearchLine,
  web: RiGlobalLine,
  tool: RiToolsLine,
} satisfies Record<AgentStepKind, unknown>;

/** The clock a running log ticks on, once a second, only while something runs. */
function useNow(active: boolean): number {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    if (!active) return;
    setNow(Date.now());
    const timer = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(timer);
  }, [active]);
  return now;
}

export interface AgentWorkProps {
  work: AgentWorkLog;
  /** The conversation the turn is in: a step's live output is followed on its topic. */
  conversationId: string | null | undefined;
}

/**
 * What a coding agent did in a turn, as ONE row: "Worked for 12s · 5 steps", closed until it is
 * pressed. Open, each step is a line — its glyph, what it is (the command, the path), where it
 * stands and how long it took — and a command's line opens to its output, an edit's line to the
 * diff viewer on the files it changed.
 *
 * A step's output is followed live only while its line is open and its command still runs; a
 * closed line costs nothing but the status the turn's own stream carries. A finished command shows
 * the output that was stored with it, so it reads the same after a reload.
 */
export function AgentWork({ work, conversationId }: AgentWorkProps) {
  const { t } = useLabels();
  const { colors } = useTheme();
  const [open, setOpen] = useState(false);
  const [openSteps, setOpenSteps] = useState<ReadonlySet<string>>(new Set());
  const now = useNow(work.running > 0);

  const elapsed = workElapsedMs(work, now);
  const steps = t('work.steps', { count: work.steps.length });
  const running = work.running > 0;
  const title =
    elapsed === undefined
      ? t(running ? 'work.working' : 'work.worked', { steps })
      : t(running ? 'work.workingFor' : 'work.workedFor', {
          elapsed: formatElapsed(elapsed),
          steps,
        });
  const Chevron = open ? RiArrowDownSLine : RiArrowRightSLine;
  const toggleStep = (id: string) =>
    setOpenSteps((current) => {
      const next = new Set(current);
      if (!next.delete(id)) next.add(id);
      return next;
    });

  return (
    <View>
      <Item
        density="compact"
        leading={
          running ? (
            <Loading size="sm" iconSize={14} />
          ) : work.failed > 0 ? (
            <RiCloseCircleLine size="sm" fill={colors.error} />
          ) : (
            <RiCheckboxCircleLine size="sm" fill={colors.success} />
          )
        }
        title={title}
        trailing={
          <View style={styles.trailing}>
            {work.failed > 0 ? (
              <Muted>{t('work.failedCount', { count: work.failed })}</Muted>
            ) : null}
            <Chevron size="sm" fill={colors.textSecondary} />
          </View>
        }
        expanded={open}
        onPress={() => setOpen((value) => !value)}
        accessibilityLabel={title}
      />
      {open ? (
        <View role="list" style={styles.steps}>
          {work.steps.map((step) => (
            <AgentStepRow
              key={step.id}
              step={step}
              conversationId={conversationId}
              now={now}
              expanded={openSteps.has(step.id)}
              onToggle={() => toggleStep(step.id)}
            />
          ))}
        </View>
      ) : null}
    </View>
  );
}

function AgentStepRow({
  step,
  conversationId,
  now,
  expanded,
  onToggle,
}: {
  step: AgentStep;
  conversationId: string | null | undefined;
  now: number;
  expanded: boolean;
  onToggle: () => void;
}) {
  const { t } = useLabels();
  const { colors } = useTheme();
  const Icon = KIND_ICONS[step.kind];
  const failed = step.status === 'failed';
  const word =
    step.status === 'failed'
      ? t('work.failed')
      : step.status === 'declined'
        ? t('work.declined')
        : step.status === 'interrupted'
          ? t('work.interrupted')
          : null;
  const duration =
    step.durationMs !== undefined
      ? formatStepDuration(step.durationMs)
      : step.status === 'running' && step.startedAt !== undefined
        ? formatStepDuration(now - step.startedAt)
        : null;
  const title = step.target ?? step.tool;
  // An edit that recorded its files opens the diff viewer on them; a command opens its output.
  const [viewing, setViewing] = useState(false);
  const totals = step.changes.length > 0 ? fileChangeTotals(step.changes) : null;
  const press = totals !== null ? () => setViewing(true) : step.hasOutput ? onToggle : undefined;
  const Chevron = expanded && totals === null ? RiArrowDownSLine : RiArrowRightSLine;
  const label = [
    title,
    word,
    totals === null
      ? null
      : t('chat.fileChanges.open', {
          count: totals.files,
          additions: totals.additions,
          deletions: totals.deletions,
        }),
  ]
    .filter((part) => part !== null)
    .join(', ');

  return (
    <View role="listitem">
      <Item
        density="compact"
        leading={
          step.status === 'running' ? (
            <Loading size="sm" iconSize={14} />
          ) : step.status === 'declined' || step.status === 'interrupted' ? (
            <RiForbidLine size="sm" fill={colors.textSecondary} />
          ) : (
            <Icon size="sm" fill={failed ? colors.error : colors.text} />
          )
        }
        title={title}
        subtitle={step.target === undefined ? undefined : step.tool}
        destructive={failed}
        trailing={
          <View style={styles.trailing}>
            {word === null ? null : <Muted>{word}</Muted>}
            {totals === null ? null : <Muted>{`+${totals.additions} −${totals.deletions}`}</Muted>}
            {duration === null ? null : <Muted>{duration}</Muted>}
            {press === undefined ? null : <Chevron size="sm" fill={colors.textSecondary} />}
          </View>
        }
        expanded={totals === null && step.hasOutput ? expanded : undefined}
        onPress={press}
        accessibilityLabel={label}
      />
      {totals === null && step.hasOutput && expanded ? (
        <StepOutputPanel step={step} conversationId={conversationId} />
      ) : null}
      {viewing ? (
        <FileChangesViewer
          changes={step.changes}
          open={viewing}
          onClose={() => setViewing(false)}
        />
      ) : null}
    </View>
  );
}

/**
 * An open command's output. Mounted only while the line is open, so the topic it follows is
 * released the moment the line is closed.
 */
function StepOutputPanel({
  step,
  conversationId,
}: {
  step: AgentStep;
  conversationId: string | null | undefined;
}) {
  const { t } = useLabels();
  const running = step.status === 'running';
  const live = useStepOutput(conversationId, step.id, running);
  return (
    <View style={styles.output}>
      <CommandOutput
        output={running ? (live ?? step.output ?? null) : (step.output ?? null)}
        running={running}
      />
      {step.exitCode !== undefined && step.exitCode !== 0 ? (
        <Muted>{t('work.exitCode', { code: step.exitCode })}</Muted>
      ) : null}
    </View>
  );
}

const styles = StyleSheet.create({
  trailing: { flexDirection: 'row', alignItems: 'center', gap: 6 },
  steps: { paddingLeft: 12 },
  output: { paddingLeft: 12, paddingBottom: 8, gap: 4 },
});
