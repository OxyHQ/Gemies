/**
 * The changed files of a turn or a conversation as folders and files. Pure.
 */
import type { FileChange, FileChangeOperation } from './file-changes';

export interface FileTreeFile {
  readonly type: 'file';
  readonly name: string;
  readonly path: string;
  /** What happened to it last. */
  readonly operation: FileChangeOperation;
  readonly additions: number;
  readonly deletions: number;
}

export interface FileTreeFolder {
  readonly type: 'folder';
  /** One folder, or a chain that holds nothing else (`src/lib/chat`). */
  readonly name: string;
  readonly path: string;
  readonly children: readonly FileTreeNode[];
}

export type FileTreeNode = FileTreeFolder | FileTreeFile;

export interface FileTreeRow {
  readonly node: FileTreeNode;
  readonly depth: number;
}

interface Folder {
  folders: Map<string, Folder>;
  files: Map<string, FileTreeFile>;
}

const empty = (): Folder => ({ folders: new Map(), files: new Map() });

const byName = (a: { name: string }, b: { name: string }) => a.name.localeCompare(b.name);

function nodesOf(folder: Folder, prefix: string): FileTreeNode[] {
  const folders: FileTreeFolder[] = [...folder.folders].map(([first, found]) => {
    let name = first;
    let inner = found;
    // A folder that holds only one folder reads better as one row.
    while (inner.files.size === 0 && inner.folders.size === 1) {
      const [next, child] = [...inner.folders][0] as [string, Folder];
      name = `${name}/${next}`;
      inner = child;
    }
    const path = `${prefix}${name}`;
    return { type: 'folder', name, path, children: nodesOf(inner, `${path}/`) };
  });
  return [...folders.sort(byName), ...[...folder.files.values()].sort(byName)];
}

/** Folders first, then files, each by name. A file changed twice is one file with both counted. */
export function buildFileTree(changes: readonly FileChange[]): FileTreeNode[] {
  const root = empty();
  for (const change of changes) {
    const parts = change.path.split('/').filter((part) => part !== '');
    const name = parts.pop();
    if (name === undefined) continue;
    let folder = root;
    for (const part of parts) {
      const next = folder.folders.get(part) ?? empty();
      folder.folders.set(part, next);
      folder = next;
    }
    const before = folder.files.get(name);
    folder.files.set(name, {
      type: 'file',
      name,
      path: change.path,
      operation: change.operation,
      additions: (before?.additions ?? 0) + change.additions,
      deletions: (before?.deletions ?? 0) + change.deletions,
    });
  }
  return nodesOf(root, '');
}

/** The rows to draw: every node whose folders are all open. */
export function fileTreeRows(
  nodes: readonly FileTreeNode[],
  closed: ReadonlySet<string>,
  depth = 0,
): FileTreeRow[] {
  return nodes.flatMap((node) => [
    { node, depth },
    ...(node.type === 'folder' && !closed.has(node.path)
      ? fileTreeRows(node.children, closed, depth + 1)
      : []),
  ]);
}
