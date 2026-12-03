import { RiArrowDownSLine } from '@oxy.so/bloom/icons/RiArrowDownSLine';
import { RiArrowRightSLine } from '@oxy.so/bloom/icons/RiArrowRightSLine';
import { Item } from '@oxy.so/bloom/item';
import { createTokenStyles, useTheme } from '@oxy.so/bloom/theme';
import { useMemo, useState } from 'react';
import { View } from 'react-native';
import { useLabels } from '../../lib/labels';
import type { FileChange } from '../../runtime/thread/file-changes';
import { buildFileTree, fileTreeRows } from '../../runtime/thread/file-tree';
import { DiffStat } from './FileChangeSection';

/** How far each level of folders is set in. */
const INDENT = 14;

export interface FileTreeProps {
  changes: readonly FileChange[];
  /** A file was pressed: show its diff. */
  onSelect: (path: string) => void;
}

/** The changed files as a tree: folders open and close, a file's row jumps to its diff. */
export function FileTree({ changes, onSelect }: FileTreeProps) {
  const { t } = useLabels();
  const { colors } = useTheme();
  const styles = useStyles();
  const tree = useMemo(() => buildFileTree(changes), [changes]);
  const [closed, setClosed] = useState<ReadonlySet<string>>(() => new Set());
  const toggle = (path: string) =>
    setClosed((current) => {
      const next = new Set(current);
      if (!next.delete(path)) next.add(path);
      return next;
    });

  return (
    <View role="list" accessibilityLabel={t('chat.fileTree.label')} style={styles.tree}>
      {fileTreeRows(tree, closed).map(({ node, depth }) => {
        const folder = node.type === 'folder';
        const open = folder && !closed.has(node.path);
        const Chevron = open ? RiArrowDownSLine : RiArrowRightSLine;
        return (
          <View
            key={`${node.type}:${node.path}`}
            role="listitem"
            style={{ paddingLeft: depth * INDENT }}
          >
            <Item
              density="compact"
              leading={
                folder ? (
                  <Chevron size="sm" fill={colors.textSecondary} />
                ) : (
                  <View style={styles.gap} />
                )
              }
              title={node.name}
              trailing={
                folder ? null : <DiffStat additions={node.additions} deletions={node.deletions} />
              }
              expanded={folder ? open : undefined}
              onPress={() => (folder ? toggle(node.path) : onSelect(node.path))}
              accessibilityLabel={folder ? node.path : t('chat.fileTree.open', { path: node.path })}
              testID={`file-tree-${node.path}`}
            />
          </View>
        );
      })}
    </View>
  );
}

const useStyles = createTokenStyles((t) => ({
  tree: { borderBottomWidth: 1, borderColor: t.border, paddingBottom: 8, marginBottom: 8 },
  gap: { width: 16 },
}));
