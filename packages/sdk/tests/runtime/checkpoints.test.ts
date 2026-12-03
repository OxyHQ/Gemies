import { describe, expect, it } from 'vitest';
import { buildAgentWork } from '../../src/runtime/thread/agent-work';
import {
  conversationFileChanges,
  messageCheckpoint,
  turnRevertRefusalOf,
} from '../../src/runtime/thread/checkpoints';
import { turnFileChanges } from '../../src/runtime/thread/file-changes';
import { buildFileTree, fileTreeRows } from '../../src/runtime/thread/file-tree';
import type { ToolInvocation } from '../../src/runtime/types';

/**
 * A coding agent's checkpoint in a stored turn (Gemies ADR 0052). The rules under test: the turn's
 * changes are the checkpoint's, once, not the edit calls' beside it; the checkpoint is not a step of
 * the work log; the conversation's changes leave reverted turns out; the tree folds chains of single
 * folders and counts a file changed twice once.
 */

const change = (path: string, additions = 1) => ({
  path,
  operation: 'update',
  binary: false,
  additions,
  deletions: 0,
});

const edit: ToolInvocation = {
  toolCallId: 'ext_edit-1',
  toolName: 'Edit',
  state: 'result',
  result: { status: 'done', changes: [change('a.ts')] },
};
const checkpoint: ToolInvocation = {
  toolCallId: 'ext_checkpoint_c1',
  toolName: 'Checkpoint',
  state: 'result',
  result: {
    status: 'done',
    checkpointId: 'c1',
    agentId: 'agent-1',
    files: 2,
    changes: [change('a.ts'), change('b.ts')],
  },
};

describe('a turn with a checkpoint', () => {
  it('takes its changes from the checkpoint alone', () => {
    expect(turnFileChanges([edit, checkpoint]).map((c) => c.path)).toEqual(['a.ts', 'b.ts']);
    expect(turnFileChanges([edit]).map((c) => c.path)).toEqual(['a.ts']);
  });

  it('names the checkpoint', () => {
    expect(messageCheckpoint([edit, checkpoint])).toEqual({
      checkpointId: 'c1',
      agentId: 'agent-1',
      files: 2,
    });
    expect(messageCheckpoint([edit])).toBeNull();
    expect(messageCheckpoint([{ ...checkpoint, result: { checkpointId: 7 } }])).toBeNull();
  });

  it('keeps the checkpoint out of the work log', () => {
    expect(buildAgentWork([edit, checkpoint], false)?.steps.map((s) => s.id)).toEqual([
      'ext_edit-1',
    ]);
    expect(buildAgentWork([checkpoint], false)).toBeNull();
  });
});

describe('the whole conversation', () => {
  const turn = (id: string, revertedAt: string | null) => ({
    id,
    createdAt: '2026-12-03T10:00:00.000Z',
    revertedAt,
    files: 1,
    changes: [change('a.ts')],
    blocked: null,
  });

  it('is every turn still standing, turn by turn', () => {
    const changes = conversationFileChanges([
      turn('c1', null),
      turn('c2', '2026-12-03T11:00:00.000Z'),
      turn('c3', null),
    ]);
    expect(changes.map((c) => c.key)).toEqual(['c1:0', 'c3:0']);
  });

  it('reads an unknown refusal as a failure', () => {
    expect(turnRevertRefusalOf('conflict')).toBe('conflict');
    expect(turnRevertRefusalOf('nonsense')).toBe('failed');
  });
});

describe('the file tree', () => {
  const changes = conversationFileChanges([
    {
      id: 'c1',
      createdAt: '',
      revertedAt: null,
      files: 3,
      blocked: null,
      changes: [change('src/lib/chat/a.ts', 2), change('README.md'), change('src/lib/chat/b.ts')],
    },
    {
      id: 'c2',
      createdAt: '',
      revertedAt: null,
      files: 1,
      blocked: null,
      changes: [change('src/lib/chat/a.ts', 3)],
    },
  ]);

  it('folds a chain of single folders, folders first, and counts a file once', () => {
    const rows = fileTreeRows(buildFileTree(changes), new Set());
    expect(
      rows.map((r) => [
        r.depth,
        r.node.type,
        r.node.name,
        r.node.type === 'file' && r.node.additions,
      ]),
    ).toEqual([
      [0, 'folder', 'src/lib/chat', false],
      [1, 'file', 'a.ts', 5],
      [1, 'file', 'b.ts', 1],
      [0, 'file', 'README.md', 1],
    ]);
  });

  it('hides what a closed folder holds', () => {
    const rows = fileTreeRows(buildFileTree(changes), new Set(['src/lib/chat']));
    expect(rows.map((r) => r.node.path)).toEqual(['src/lib/chat', 'README.md']);
  });
});
