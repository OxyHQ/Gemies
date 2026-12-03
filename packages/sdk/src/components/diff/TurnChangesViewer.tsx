import { Button } from '@oxy.so/bloom/button';
import {
  SegmentedControl,
  SegmentedControlItem,
  SegmentedControlItemText,
} from '@oxy.so/bloom/segmented-control';
import { confirm } from '@oxy.so/bloom/surfaces';
import { createTokenStyles } from '@oxy.so/bloom/theme';
import { toast } from '@oxy.so/bloom/toast';
import { Muted } from '@oxy.so/bloom/typography';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { View } from 'react-native';
import { useLabels } from '../../lib/labels';
import { useGemieRuntime } from '../../runtime/config';
import {
  conversationFileChanges,
  type MessageCheckpoint,
  type TurnCheckpointList,
} from '../../runtime/thread/checkpoints';
import { type CallFileChange, fileChangeTotals } from '../../runtime/thread/file-changes';
import { FileChangesViewer } from './FileChangesViewer';

export interface TurnChangesViewerProps {
  /** What the turn changed, as the thread stored it. */
  changes: readonly CallFileChange[];
  checkpoint: MessageCheckpoint & { conversationId: string };
  open: boolean;
  onClose: () => void;
}

/**
 * A coding agent's turn that has a checkpoint (Gemies ADR 0052): its changes in the diff viewer,
 * with the whole conversation's beside them and, where Gemies reverts turns, a way back to before
 * this one. The turn's own diffs come from the thread; the rest is read when the viewer opens.
 */
export function TurnChangesViewer({ changes, checkpoint, open, onClose }: TurnChangesViewerProps) {
  const { t } = useLabels();
  const styles = useStyles();
  const { host } = useGemieRuntime();
  const { listTurnCheckpoints, revertTurnCheckpoint } = host;
  const { agentId, conversationId, checkpointId, files } = checkpoint;
  const [list, setList] = useState<TurnCheckpointList>();
  const [failed, setFailed] = useState(false);
  const [scope, setScope] = useState<'turn' | 'conversation'>('turn');
  const [reverting, setReverting] = useState(false);
  const mounted = useRef(true);
  useEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
    };
  }, []);

  const load = useCallback(async () => {
    if (!listTurnCheckpoints) return;
    try {
      const found = await listTurnCheckpoints(agentId, conversationId);
      if (!mounted.current) return;
      setList(found);
      setFailed(false);
    } catch {
      if (mounted.current) setFailed(true);
    }
  }, [listTurnCheckpoints, agentId, conversationId]);
  useEffect(() => {
    void load();
  }, [load]);

  const whole = useMemo(() => conversationFileChanges(list?.checkpoints ?? []), [list]);
  const mine = list?.checkpoints.find((c) => c.id === checkpointId);
  const shown = scope === 'conversation' ? whole : changes;
  const unlisted = scope === 'turn' ? files - fileChangeTotals(changes).files : 0;
  const canRevert =
    list?.revertAvailable === true &&
    revertTurnCheckpoint !== undefined &&
    mine !== undefined &&
    mine.revertedAt === null &&
    mine.blocked === null;

  const revert = async () => {
    if (!revertTurnCheckpoint) return;
    const confirmed = await confirm({
      title: t('chat.checkpoints.revertTitle'),
      description: t('chat.checkpoints.revertDescription'),
      confirmLabel: t('chat.checkpoints.revertConfirm'),
      cancelLabel: t('chat.checkpoints.revertCancel'),
      destructive: true,
    });
    if (!confirmed) return;
    setReverting(true);
    try {
      const answer = await revertTurnCheckpoint(agentId, checkpointId);
      if (answer.ok) {
        toast.success(t('chat.checkpoints.revertedFiles', { count: answer.paths.length }));
      } else {
        toast.error(t(`chat.checkpoints.refused.${answer.reason}`));
      }
    } catch {
      toast.error(t('chat.checkpoints.refused.offline'));
    } finally {
      await load();
      if (mounted.current) setReverting(false);
    }
  };

  // Why there is no way back, said only where there would otherwise be one.
  const note =
    mine?.revertedAt != null
      ? t('chat.checkpoints.reverted')
      : list?.revertAvailable === true && mine?.blocked != null
        ? t(`chat.checkpoints.refused.${mine.blocked}`)
        : failed
          ? t('chat.checkpoints.loadFailed')
          : null;

  return (
    <FileChangesViewer
      changes={shown}
      open={open}
      onClose={onClose}
      header={
        <View style={styles.header}>
          {list !== undefined && list.checkpoints.length > 1 ? (
            <SegmentedControl
              label={t('chat.checkpoints.scope')}
              type="radio"
              value={scope}
              onValueChange={(next: string) =>
                setScope(next === 'conversation' ? 'conversation' : 'turn')
              }
            >
              <SegmentedControlItem value="turn">
                <SegmentedControlItemText>
                  {t('chat.checkpoints.scopeTurn')}
                </SegmentedControlItemText>
              </SegmentedControlItem>
              <SegmentedControlItem value="conversation">
                <SegmentedControlItemText>
                  {t('chat.checkpoints.scopeConversation')}
                </SegmentedControlItemText>
              </SegmentedControlItem>
            </SegmentedControl>
          ) : null}
          {canRevert ? (
            <Button
              size="sm"
              appearance="outline"
              tone="danger"
              disabled={reverting}
              onPress={() => {
                void revert();
              }}
            >
              {t('chat.checkpoints.revert')}
            </Button>
          ) : null}
          {note === null ? null : <Muted>{note}</Muted>}
          {unlisted > 0 ? (
            <Muted>{t('chat.checkpoints.moreFiles', { count: unlisted })}</Muted>
          ) : null}
        </View>
      }
    />
  );
}

const useStyles = createTokenStyles(() => ({
  header: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    alignItems: 'center',
    gap: 8,
    paddingBottom: 12,
  },
}));
