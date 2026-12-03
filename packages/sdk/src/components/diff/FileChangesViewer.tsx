import { Button } from '@oxy.so/bloom/button';
import { Chip } from '@oxy.so/bloom/chip';
import { Dialog } from '@oxy.so/bloom/dialog';
import { RiCollapseDiagonalLine } from '@oxy.so/bloom/icons/RiCollapseDiagonalLine';
import { RiExpandDiagonalSLine } from '@oxy.so/bloom/icons/RiExpandDiagonalSLine';
import {
  SegmentedControl,
  SegmentedControlItem,
  SegmentedControlItemText,
} from '@oxy.so/bloom/segmented-control';
import { createTokenStyles } from '@oxy.so/bloom/theme';
import { Muted } from '@oxy.so/bloom/typography';
import { type ReactNode, useMemo, useRef, useState } from 'react';
import { View } from 'react-native';
import { useLabels } from '../../lib/labels';
import { type DiffComment, diffCommentsOn } from '../../runtime/thread/diff-comments';
import { type CallFileChange, fileChangeTotals } from '../../runtime/thread/file-changes';
import { useDiffCommentsDraft } from './diff-comments-context';
import { type DiffLayout, useFileDiffRenderer } from './diff-renderer';
import { FileChangeSection } from './FileChangeSection';
import { FileTree } from './FileTree';

/**
 * How many changed lines open on their own, file by file in order. A turn that changed a handful
 * of lines opens them all; one that rewrote a project opens the first files and leaves the rest
 * folded, so the viewer is never a wall.
 */
export const OPEN_LINE_BUDGET = 600;

/**
 * The sections that start open: in order, until the budget of lines is spent, and any holding a
 * comment of the message being written.
 */
export function initiallyOpen(
  changes: readonly CallFileChange[],
  comments: readonly DiffComment[] = [],
): Set<string> {
  const open = new Set<string>();
  let spent = 0;
  for (const change of changes) {
    if (change.patch === undefined || change.binary) continue;
    if (diffCommentsOn(comments, change.path, change.patch).length > 0) open.add(change.key);
    const size = change.additions + change.deletions;
    if (spent + size > OPEN_LINE_BUDGET) continue;
    spent += size;
    open.add(change.key);
  }
  return open;
}

export interface FileChangesViewerProps {
  changes: readonly CallFileChange[];
  open: boolean;
  onClose: () => void;
  /** What stands above the files: a turn's checkpoint puts its controls here. */
  header?: ReactNode;
}

/**
 * The files an agent changed, as a sheet (a panel on a wide screen): each file a section that folds,
 * with a unified/split choice where the host's renderer has both, line wrapping, and fold or open
 * every file at once. Where a composer is listening (`DiffCommentsProvider`), the lines take
 * comments that go with the next message.
 */
export function FileChangesViewer({ changes, open, onClose, header }: FileChangesViewerProps) {
  const { t } = useLabels();
  const styles = useStyles();
  const renderer = useFileDiffRenderer();
  const draft = useDiffCommentsDraft();
  const totals = useMemo(() => fileChangeTotals(changes), [changes]);
  const [opened, setOpened] = useState(() => initiallyOpen(changes, draft?.comments));
  // Another list (a turn's, then the conversation's) opens as a first one does. Told by the
  // sections' keys: the thread hands in a new array of the same changes on every render.
  const listed = changes.map((change) => change.key).join('\n');
  const [shown, setShown] = useState(listed);
  if (shown !== listed) {
    setShown(listed);
    setOpened(initiallyOpen(changes, draft?.comments));
  }
  const sections = useRef(new Map<string, unknown>());
  const [layout, setLayout] = useState<DiffLayout>('unified');
  const [wrap, setWrap] = useState(false);
  const allOpen = changes.every((change) => opened.has(change.key));
  const canSplit = renderer?.layouts.includes('split') === true;

  const manyFiles = totals.files > 1;
  /** From the tree: that file's diffs alone, brought into view where the page can scroll to them. */
  const showFile = (path: string) => {
    const keys = changes.filter((change) => change.path === path).map((change) => change.key);
    setOpened(new Set(keys));
    const node = sections.current.get(keys[0] ?? '') as
      | { scrollIntoView?: (options: { block: 'start'; behavior: 'smooth' }) => void }
      | undefined;
    node?.scrollIntoView?.({ block: 'start', behavior: 'smooth' });
  };

  const toggle = (key: string) =>
    setOpened((current) => {
      const next = new Set(current);
      if (!next.delete(key)) next.add(key);
      return next;
    });

  return (
    <Dialog
      open={open}
      onClose={onClose}
      placement={{ base: 'bottom', md: 'center' }}
      maxWidth={1040}
      title={t('chat.fileChanges.title')}
      description={t('chat.fileChanges.summary', {
        count: totals.files,
        additions: totals.additions,
        deletions: totals.deletions,
      })}
    >
      {header}
      {manyFiles ? <FileTree changes={changes} onSelect={showFile} /> : null}
      <View style={styles.toolbar}>
        {canSplit ? (
          <SegmentedControl
            label={t('chat.fileChanges.layout')}
            type="radio"
            value={layout}
            onValueChange={(next: string) => setLayout(next === 'split' ? 'split' : 'unified')}
          >
            <SegmentedControlItem value="unified">
              <SegmentedControlItemText>{t('chat.fileChanges.unified')}</SegmentedControlItemText>
            </SegmentedControlItem>
            <SegmentedControlItem value="split">
              <SegmentedControlItemText>{t('chat.fileChanges.split')}</SegmentedControlItemText>
            </SegmentedControlItem>
          </SegmentedControl>
        ) : null}
        <Chip role="checkbox" size="sm" checked={wrap} onCheckedChange={setWrap}>
          {t('chat.fileChanges.wrap')}
        </Chip>
        <Button
          size="sm"
          appearance="plain"
          tone="neutral"
          leadingIcon={allOpen ? RiCollapseDiagonalLine : RiExpandDiagonalSLine}
          onPress={() => setOpened(allOpen ? new Set() : new Set(changes.map((c) => c.key)))}
        >
          {allOpen ? t('chat.fileChanges.collapseAll') : t('chat.fileChanges.expandAll')}
        </Button>
      </View>
      {draft === null ? null : <Muted style={styles.hint}>{t('chat.diffComments.hint')}</Muted>}
      <View>
        {changes.map((change) => (
          <View
            key={change.key}
            ref={(node) => {
              if (node) sections.current.set(change.key, node);
              else sections.current.delete(change.key);
            }}
          >
            <FileChangeSection
              change={change}
              expanded={opened.has(change.key)}
              onToggle={() => toggle(change.key)}
              layout={layout}
              wrap={wrap}
              renderer={renderer}
              draft={draft}
            />
          </View>
        ))}
      </View>
    </Dialog>
  );
}

const useStyles = createTokenStyles(() => ({
  toolbar: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    alignItems: 'center',
    gap: 8,
    paddingBottom: 12,
  },
  hint: { fontSize: 12, paddingBottom: 8 },
}));
