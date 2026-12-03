import type React from 'react';
import { act, create, type ReactTestInstance, type ReactTestRenderer } from 'react-test-renderer';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

/**
 * A turn with a checkpoint, opened (Gemies ADR 0052). The rules under test: the changed files are
 * listed as a tree whose file rows open that file's diff; the whole conversation's changes are one
 * press away; reverting is offered only where Gemies says it is available and the turn can be taken
 * back, asks first, and calls the host once confirmed; a refusal is told in words.
 */

const { hosts, slotted, host, confirm, toast } = vi.hoisted(() => ({
  host: {
    listTurnCheckpoints: vi.fn(),
    revertTurnCheckpoint: vi.fn(),
  },
  confirm: vi.fn(async () => true),
  toast: { success: vi.fn(), error: vi.fn() },
  slotted: async (name: string, slots: string[]) => {
    const ReactModule = await import('react');
    return ({ children, ...props }: React.PropsWithChildren<Record<string, unknown>>) =>
      ReactModule.createElement(
        name,
        props,
        ...slots.map((slot) => (props[slot] ?? null) as React.ReactNode),
        children as React.ReactNode,
      );
  },
  hosts: async (...names: string[]) => {
    const ReactModule = await import('react');
    return Object.fromEntries(
      names.map((name) => [
        name,
        ({ children, ...props }: React.PropsWithChildren<Record<string, unknown>>) =>
          ReactModule.createElement(name, props, children as React.ReactNode),
      ]),
    );
  },
}));

vi.mock('react-native', async () => ({
  ...(await import('../../support/style-stubs')).reactNativeStyles,
  ...(await hosts('View', 'ScrollView')),
}));
vi.mock('../../../src/lib/labels', () => ({
  useLabels: () => ({
    t: (key: string, params?: Record<string, unknown>) =>
      params === undefined ? key : `${key} ${JSON.stringify(params)}`,
  }),
}));
vi.mock('../../../src/lib/clipboard', () => ({ copyText: vi.fn() }));
vi.mock('../../../src/runtime/config', () => ({ useGemieRuntime: () => ({ host }) }));
vi.mock('@oxy.so/bloom/theme', async () => ({
  ...(await import('../../support/style-stubs')).bloomTokenStyles,
  useTheme: () => ({
    isDark: false,
    colors: {
      success: 'green',
      warning: 'amber',
      error: 'red',
      info: 'blue',
      textSecondary: 'grey',
    },
  }),
}));
vi.mock('@oxy.so/bloom/button', async () => hosts('Button'));
vi.mock('@oxy.so/bloom/chip', async () => hosts('Chip'));
vi.mock('@oxy.so/bloom/dialog', async () => {
  const ReactModule = await import('react');
  return {
    Dialog: ({
      open,
      children,
      ...props
    }: React.PropsWithChildren<{ open: boolean } & Record<string, unknown>>) =>
      open ? ReactModule.createElement('Dialog', props, children) : null,
  };
});
vi.mock('@oxy.so/bloom/item', async () => ({
  Item: await slotted('Item', ['leading', 'title', 'subtitle', 'trailing']),
}));
vi.mock('@oxy.so/bloom/segmented-control', async () =>
  hosts('SegmentedControl', 'SegmentedControlItem', 'SegmentedControlItemText'),
);
vi.mock('@oxy.so/bloom/surfaces', () => ({ confirm }));
vi.mock('@oxy.so/bloom/toast', () => ({ toast }));
vi.mock('@oxy.so/bloom/textarea', async () => hosts('Textarea'));
vi.mock('@oxy.so/bloom/typography', async () => hosts('Text', 'Muted'));
vi.mock('@oxy.so/bloom/icons/RiArrowDownSLine', () => ({ RiArrowDownSLine: () => null }));
vi.mock('@oxy.so/bloom/icons/RiArrowRightSLine', () => ({ RiArrowRightSLine: () => null }));
vi.mock('@oxy.so/bloom/icons/RiCloseLine', () => ({ RiCloseLine: () => null }));
vi.mock('@oxy.so/bloom/icons/RiCollapseDiagonalLine', () => ({
  RiCollapseDiagonalLine: () => null,
}));
vi.mock('@oxy.so/bloom/icons/RiExpandDiagonalSLine', () => ({ RiExpandDiagonalSLine: () => null }));
vi.mock('@oxy.so/bloom/icons/RiFileCopyLine', () => ({ RiFileCopyLine: () => null }));

import { TurnChangesViewer } from '../../../src/components/diff/TurnChangesViewer';
import type { CallFileChange } from '../../../src/runtime/thread/file-changes';

Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });

const patchOf = (path: string) =>
  `diff --git a/${path} b/${path}\n--- a/${path}\n+++ b/${path}\n@@ -1 +1 @@\n-a\n+b\n`;
const change = (path: string, key: string): CallFileChange => ({
  key,
  path,
  operation: 'update',
  binary: false,
  additions: 1,
  deletions: 1,
  truncated: false,
  patch: patchOf(path),
});
const turn = [change('src/a.ts', 'c2:0'), change('src/b.ts', 'c2:1')];

const stored = (id: string, extra: Record<string, unknown> = {}) => ({
  id,
  createdAt: '2026-12-03T10:00:00.000Z',
  revertedAt: null,
  files: 1,
  blocked: null,
  changes: [{ ...change(`docs/${id}.md`, '') }],
  ...extra,
});

let renderer: ReactTestRenderer | null = null;

beforeEach(() => {
  vi.clearAllMocks();
  confirm.mockResolvedValue(true);
  host.listTurnCheckpoints.mockResolvedValue({
    revertAvailable: true,
    checkpoints: [stored('c1'), stored('c2')],
  });
  host.revertTurnCheckpoint.mockResolvedValue({ ok: true, paths: ['src/a.ts', 'src/b.ts'] });
});
afterEach(() => {
  act(() => renderer?.unmount());
  renderer = null;
});

async function mount(files = 2): Promise<ReactTestInstance> {
  await act(async () => {
    renderer = create(
      <TurnChangesViewer
        changes={turn}
        checkpoint={{ checkpointId: 'c2', agentId: 'agent-1', conversationId: 'conv-1', files }}
        open
        onClose={() => {}}
      />,
    );
  });
  return (renderer as unknown as ReactTestRenderer).root;
}

const nodes = (root: ReactTestInstance, type: string) =>
  root.findAll((node) => (node.type as unknown) === type);
const treeRow = (root: ReactTestInstance, path: string) =>
  root.find(
    (node) => (node.type as unknown) === 'Item' && node.props.testID === `file-tree-${path}`,
  );
const section = (root: ReactTestInstance, key: string) =>
  root.find(
    (node) => (node.type as unknown) === 'View' && node.props.testID === `file-change-${key}`,
  );
const isOpen = (root: ReactTestInstance, key: string) =>
  nodes(section(root, key) as ReactTestInstance, 'Item')[0]?.props.expanded;
const revertButton = (root: ReactTestInstance) =>
  nodes(root, 'Button').find((node) => node.props.children === 'chat.checkpoints.revert');
const said = (root: ReactTestInstance) => nodes(root, 'Muted').map((node) => node.props.children);

describe('a turn with a checkpoint', () => {
  it('lists its files as a tree and jumps from a file into its diff', async () => {
    const root = await mount();
    expect(host.listTurnCheckpoints).toHaveBeenCalledWith('agent-1', 'conv-1');
    expect(treeRow(root, 'src').props.title).toBe('src');
    act(() => treeRow(root, 'src/b.ts').props.onPress());
    expect(isOpen(root, 'c2:0')).toBe(false);
    expect(isOpen(root, 'c2:1')).toBe(true);
    act(() => treeRow(root, 'src').props.onPress());
    expect(() => treeRow(root, 'src/b.ts')).toThrow();
  });

  it('shows the whole conversation’s changes', async () => {
    const root = await mount();
    act(() => nodes(root, 'SegmentedControl')[0]?.props.onValueChange('conversation'));
    expect(treeRow(root, 'docs/c1.md')).toBeDefined();
    expect(treeRow(root, 'docs/c2.md')).toBeDefined();
  });

  it('asks before reverting, then calls the host for this turn', async () => {
    const root = await mount();
    await act(async () => revertButton(root)?.props.onPress());
    expect(confirm).toHaveBeenCalledWith(expect.objectContaining({ destructive: true }));
    expect(host.revertTurnCheckpoint).toHaveBeenCalledWith('agent-1', 'c2');
    expect(toast.success).toHaveBeenCalledWith('chat.checkpoints.revertedFiles {"count":2}');
    expect(host.listTurnCheckpoints).toHaveBeenCalledTimes(2);
  });

  it('reverts nothing when the person says no', async () => {
    confirm.mockResolvedValue(false);
    const root = await mount();
    await act(async () => revertButton(root)?.props.onPress());
    expect(host.revertTurnCheckpoint).not.toHaveBeenCalled();
  });

  it('says why when the computer refuses', async () => {
    host.revertTurnCheckpoint.mockResolvedValue({ ok: false, reason: 'conflict' });
    const root = await mount();
    await act(async () => revertButton(root)?.props.onPress());
    expect(toast.error).toHaveBeenCalledWith('chat.checkpoints.refused.conflict');
  });

  it.each([
    ['reverting is switched off', { revertAvailable: false }, {}, null],
    [
      'the turn is blocked',
      { revertAvailable: true },
      { blocked: 'shared_checkout' },
      'chat.checkpoints.refused.shared_checkout',
    ],
    [
      'it was reverted',
      { revertAvailable: true },
      { revertedAt: '2026-12-03T11:00:00.000Z' },
      'chat.checkpoints.reverted',
    ],
  ])('offers no revert when %s', async (_name, list, own, note) => {
    host.listTurnCheckpoints.mockResolvedValue({ ...list, checkpoints: [stored('c2', own)] });
    const root = await mount();
    expect(revertButton(root)).toBeUndefined();
    expect(said(root)).toEqual(note === null ? [] : [note]);
  });

  it('says how many files it does not list', async () => {
    const root = await mount(9);
    expect(said(root)).toContain('chat.checkpoints.moreFiles {"count":7}');
  });
});
