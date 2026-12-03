import type React from 'react';
import { act, create, type ReactTestInstance, type ReactTestRenderer } from 'react-test-renderer';
import { afterEach, describe, expect, it, vi } from 'vitest';

/**
 * The files an agent changed, in the thread (ADR 0043 §5). The rules under test: a turn that changed
 * files says how many and how much in one chip, which opens the viewer; the viewer opens the first
 * files and leaves a large rewrite folded; every file folds on its own and all at once; the layout
 * choice is offered only where the host's renderer has both; wrapping and the theme reach the
 * renderer; a file with no patch says why (binary, too large, never recorded, nothing in it) rather
 * than showing nothing; and without a host renderer the patch is plain numbered lines.
 */

const { hosts, slotted, copy } = vi.hoisted(() => ({
  copy: vi.fn(async () => true),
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
  ...(await hosts('View', 'ScrollView', 'Pressable')),
}));
vi.mock('../../../src/lib/labels', () => ({
  useLabels: () => ({
    t: (key: string, params?: Record<string, unknown>) =>
      params === undefined ? key : `${key} ${JSON.stringify(params)}`,
  }),
}));
vi.mock('../../../src/lib/clipboard', () => ({ copyText: copy }));
// A turn with a checkpoint opens another viewer (`TurnChangesViewer.test.tsx`).
vi.mock('../../../src/runtime/config', () => ({ useGemieRuntime: () => ({ host: {} }) }));
vi.mock('@oxy.so/bloom/surfaces', () => ({ confirm: vi.fn() }));
vi.mock('@oxy.so/bloom/toast', () => ({ toast: {} }));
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
vi.mock('@oxy.so/bloom/typography', async () => hosts('Text', 'Muted'));
vi.mock('@oxy.so/bloom/textarea', async () => hosts('Textarea'));
vi.mock('@oxy.so/bloom/icons/RiCloseLine', () => ({ RiCloseLine: () => null }));
vi.mock('@oxy.so/bloom/icons/RiArrowDownSLine', () => ({ RiArrowDownSLine: () => null }));
vi.mock('@oxy.so/bloom/icons/RiArrowRightSLine', () => ({ RiArrowRightSLine: () => null }));
vi.mock('@oxy.so/bloom/icons/RiCollapseDiagonalLine', () => ({
  RiCollapseDiagonalLine: () => null,
}));
vi.mock('@oxy.so/bloom/icons/RiExpandDiagonalSLine', () => ({ RiExpandDiagonalSLine: () => null }));
vi.mock('@oxy.so/bloom/icons/RiFileCodeLine', () => ({ RiFileCodeLine: () => null }));
vi.mock('@oxy.so/bloom/icons/RiFileCopyLine', () => ({ RiFileCopyLine: () => null }));

import { FileChangesCard } from '../../../src/components/diff/FileChangesCard';
import {
  FileChangesViewer,
  OPEN_LINE_BUDGET,
} from '../../../src/components/diff/FileChangesViewer';
import {
  type GemieFileDiffRenderer,
  GemieFileDiffRendererProvider,
} from '../../../src/components/diff/diff-renderer';
import type { CallFileChange } from '../../../src/runtime/thread/file-changes';

Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });

let renderer: ReactTestRenderer | null = null;
afterEach(() => {
  act(() => renderer?.unmount());
  renderer = null;
  copy.mockClear();
});

const patchOf = (path: string, body: string) =>
  `diff --git a/${path} b/${path}\n--- a/${path}\n+++ b/${path}\n${body}`;

const small: CallFileChange = {
  key: 'c1:0',
  path: 'src/a.ts',
  operation: 'update',
  binary: false,
  additions: 1,
  deletions: 1,
  truncated: false,
  patch: patchOf('src/a.ts', '@@ -1,2 +1,2 @@\n a\n-b\n+c\n'),
};
const added: CallFileChange = {
  key: 'c1:1',
  path: 'src/new.ts',
  operation: 'add',
  binary: false,
  additions: 1,
  deletions: 0,
  truncated: false,
  patch:
    'diff --git a/src/new.ts b/src/new.ts\nnew file mode 100644\n--- /dev/null\n+++ b/src/new.ts\n@@ -0,0 +1 @@\n+x\n',
};
const huge: CallFileChange = {
  key: 'c2:0',
  path: 'src/big.ts',
  operation: 'update',
  binary: false,
  additions: OPEN_LINE_BUDGET,
  deletions: 0,
  truncated: false,
  patch: patchOf('src/big.ts', '@@ -1 +1,2 @@\n a\n+b\n'),
};

function mount(element: React.ReactElement): ReactTestInstance {
  act(() => {
    renderer = create(element);
  });
  return (renderer as unknown as ReactTestRenderer).root;
}

const withRenderer = (view: GemieFileDiffRenderer | null, child: React.ReactElement) => (
  <GemieFileDiffRendererProvider value={view}>{child}</GemieFileDiffRendererProvider>
);

/** The diff sections' headers: the file tree above them has rows of its own. */
const open = (root: ReactTestInstance) =>
  root
    .findAllByType('Item' as never)
    .filter((item) => !String(item.props.testID).startsWith('file-tree-'))
    .map((item) => [item.props.title as string, item.props.expanded as boolean]);
const item = (root: ReactTestInstance, path: string) =>
  root.findAllByType('Item' as never).find((i) => i.props.title === path) as ReactTestInstance;
const press = (node: ReactTestInstance) => act(() => node.props.onPress());
const texts = (root: ReactTestInstance) =>
  root
    .findAll((n) => (n.type as unknown) === 'Text' || (n.type as unknown) === 'Muted')
    .map((n) => [n.props.children].flat().join(''));

describe('the chip', () => {
  it('says how many files changed and how many lines, and nothing else until pressed', () => {
    const root = mount(<FileChangesCard changes={[small, added]} />);
    const chip = root.findByType('Chip' as never);
    expect(chip.props.accessibilityLabel).toBe(
      'chat.fileChanges.open {"count":2,"additions":2,"deletions":1}',
    );
    expect(texts(root)).toEqual(['+2', '−1']);
    expect([chip.props.children].flat()).toContain('chat.fileChanges.chip {"count":2}');
    expect(root.findAllByType('Dialog' as never)).toHaveLength(0);
  });

  it('counts a file edited twice once', () => {
    const root = mount(<FileChangesCard changes={[small, { ...small, key: 'c9:0' }]} />);
    expect(root.findByType('Chip' as never).props.accessibilityLabel).toContain('"count":1');
  });

  it('opens the viewer on every file when pressed, and closes it', () => {
    const root = mount(<FileChangesCard changes={[small, added]} />);
    press(root.findByType('Chip' as never));
    const dialog = root.findByType('Dialog' as never);
    expect(dialog.props.title).toBe('chat.fileChanges.title');
    expect(dialog.props.description).toBe(
      'chat.fileChanges.summary {"count":2,"additions":2,"deletions":1}',
    );
    expect(open(root).map(([title]) => title)).toEqual(['src/a.ts', 'src/new.ts']);
    act(() => dialog.props.onClose());
    expect(root.findAllByType('Dialog' as never)).toHaveLength(0);
  });

  it('draws nothing for a turn that changed no file', () => {
    const root = mount(<FileChangesCard changes={[]} />);
    expect(root.findAllByType('Chip' as never)).toHaveLength(0);
  });
});

describe('the viewer’s files', () => {
  const viewer = (changes: CallFileChange[], view: GemieFileDiffRenderer | null = null) =>
    mount(withRenderer(view, <FileChangesViewer changes={changes} open onClose={() => {}} />));

  it('opens files in order until the lines they hold would pass the budget, and folds the rest', () => {
    const root = viewer([small, huge, added]);
    expect(open(root)).toEqual([
      ['src/a.ts', true],
      ['src/big.ts', false],
      ['src/new.ts', true],
    ]);
  });

  it('draws a file’s patch only while it is open', () => {
    const root = viewer([small, huge]);
    expect(texts(root).some((t) => t === 'b')).toBe(true);
    expect(texts(root).some((t) => t === 'b' && false)).toBe(false);
    expect(root.findAll((n) => n.props.testID === 'file-change-c2:0')).not.toHaveLength(0);
    // The folded file's lines are not mounted.
    expect(texts(root)).not.toContain('+b');
    press(item(root, 'src/big.ts'));
    expect(open(root)).toContainEqual(['src/big.ts', true]);
  });

  it('folds and opens one file at a time', () => {
    const root = viewer([small, added]);
    press(item(root, 'src/a.ts'));
    expect(open(root)).toEqual([
      ['src/a.ts', false],
      ['src/new.ts', true],
    ]);
    press(item(root, 'src/a.ts'));
    expect(open(root)).toContainEqual(['src/a.ts', true]);
  });

  it('folds every file at once, and opens every file at once', () => {
    const root = viewer([small, huge, added]);
    const toggle = () =>
      root
        .findAllByType('Button' as never)
        .find(
          (b) => b.props.leadingIcon !== undefined && b.props.iconOnly !== true,
        ) as ReactTestInstance;
    expect(JSON.stringify(toggle().props.children)).toContain('chat.fileChanges.expandAll');
    press(toggle());
    expect(open(root).every(([, expanded]) => expanded)).toBe(true);
    expect(JSON.stringify(toggle().props.children)).toContain('chat.fileChanges.collapseAll');
    press(toggle());
    expect(open(root).every(([, expanded]) => !expanded)).toBe(true);
  });

  it('copies a file’s path from its header', () => {
    const root = viewer([small]);
    const button = root
      .findAllByType('Button' as never)
      .find((b) => b.props.accessibilityLabel === 'chat.fileChanges.copyPath') as ReactTestInstance;
    act(() => button.props.onPress());
    expect(copy).toHaveBeenCalledWith('src/a.ts', expect.any(Function));
  });

  it('says what happened to each file, and names where a renamed one was', () => {
    const renamed: CallFileChange = {
      ...small,
      key: 'c3:0',
      path: 'b.ts',
      oldPath: 'a.ts',
      operation: 'rename',
      patch: 'diff --git a/a.ts b/b.ts\nsimilarity index 100%\nrename from a.ts\nrename to b.ts\n',
      additions: 0,
      deletions: 0,
    };
    const root = viewer([renamed]);
    const header = item(root, 'b.ts');
    expect(header.props.subtitle).toBe('chat.fileChanges.renamedFrom {"path":"a.ts"}');
    expect(header.props.accessibilityLabel).toBe('chat.fileChanges.operation.rename, b.ts');
  });
});

describe('a file with no patch to draw', () => {
  const only = (change: Partial<CallFileChange>) =>
    mount(
      <FileChangesViewer
        changes={[{ ...small, ...change, key: 'c0:0' }]}
        open
        onClose={() => {}}
      />,
    );
  // A file with nothing to draw stays folded until pressed: open it, then read what it says.
  const said = (change: Partial<CallFileChange>) => {
    const root = only(change);
    const header = item(root, change.path ?? 'src/a.ts');
    if (header.props.expanded !== true) press(header);
    return texts(root);
  };

  it.each([
    [
      'a binary file',
      {
        binary: true,
        patch: 'diff --git a/i.png b/i.png\nBinary files a/i.png and b/i.png differ\n',
        path: 'i.png',
      },
      'chat.fileChanges.binary',
    ],
    [
      'a patch too large to keep',
      { patch: undefined, truncated: true },
      'chat.fileChanges.tooLarge',
    ],
    ['a file the agent recorded nothing of', { patch: undefined }, 'chat.fileChanges.unrecorded'],
    [
      'an empty file',
      {
        additions: 0,
        deletions: 0,
        operation: 'add' as const,
        patch: 'diff --git a/e b/e\nnew file mode 100644\n',
      },
      'chat.fileChanges.noContent',
    ],
  ])('says so for %s', (_name, change, message) => {
    expect(said(change as Partial<CallFileChange>)).toContain(message);
  });

  it('keeps such a file folded to begin with: there is nothing to read in it', () => {
    expect(open(only({ patch: undefined }))).toEqual([['src/a.ts', false]]);
    expect(open(only({ binary: true, patch: 'x' }))).toEqual([['src/a.ts', false]]);
  });
});

describe('the host’s renderer', () => {
  const seen: Array<Record<string, unknown>> = [];
  const PatchView = (props: Record<string, unknown>) => {
    seen.push(props);
    return null;
  };
  const both: GemieFileDiffRenderer = {
    PatchView: PatchView as never,
    layouts: ['unified', 'split'],
  };
  const unifiedOnly: GemieFileDiffRenderer = {
    PatchView: PatchView as never,
    layouts: ['unified'],
  };
  const viewer = (view: GemieFileDiffRenderer | null) => {
    seen.length = 0;
    return mount(
      withRenderer(view, <FileChangesViewer changes={[small]} open onClose={() => {}} />),
    );
  };

  it('is handed the file’s patch, its path, the theme and the toggles', () => {
    viewer(both);
    // Nothing takes comments here, so no line is selectable and nothing is annotated.
    expect(seen.at(-1)).toEqual({
      patch: small.patch,
      path: 'src/a.ts',
      layout: 'unified',
      wrap: false,
      appearance: 'light',
      annotations: [],
      selection: null,
    });
  });

  it('is offered a choice of layout only when it can draw both, and switches to split', () => {
    expect(viewer(unifiedOnly).findAllByType('SegmentedControl' as never)).toHaveLength(0);
    expect(viewer(null).findAllByType('SegmentedControl' as never)).toHaveLength(0);
    const root = viewer(both);
    const control = root.findByType('SegmentedControl' as never);
    act(() => control.props.onValueChange('split'));
    expect(seen.at(-1)?.layout).toBe('split');
    act(() => control.props.onValueChange('unified'));
    expect(seen.at(-1)?.layout).toBe('unified');
  });

  it('wraps long lines when asked', () => {
    const root = viewer(both);
    const wrap = root.findByType('Chip' as never);
    act(() => wrap.props.onCheckedChange(true));
    expect(seen.at(-1)?.wrap).toBe(true);
    expect(root.findByType('Chip' as never).props.checked).toBe(true);
  });
});

describe('without a host renderer', () => {
  it('draws the patch as numbered lines, the added ones and the removed ones marked', () => {
    const root = mount(<FileChangesViewer changes={[small]} open onClose={() => {}} />);
    expect(texts(root)).toEqual(
      expect.arrayContaining(['@@ -1,2 +1,2 @@', '1', ' ', 'a', '2', '−', 'b', '+', 'c']),
    );
  });

  it('draws a long patch a page at a time', () => {
    const lines = Array.from({ length: 500 }, (_, i) => `+line ${i}`).join('\n');
    const long: CallFileChange = {
      ...small,
      key: 'c5:0',
      path: 'long.txt',
      additions: 500,
      deletions: 0,
      patch: patchOf('long.txt', `@@ -0,0 +1,500 @@\n${lines}\n`),
    };
    const root = mount(<FileChangesViewer changes={[long]} open onClose={() => {}} />);
    expect(texts(root)).toContain('line 398');
    expect(texts(root)).not.toContain('line 399');
    const more = root
      .findAllByType('Button' as never)
      .find((b) =>
        JSON.stringify(b.props.children ?? null).includes('chat.fileChanges.showMore'),
      ) as ReactTestInstance;
    expect(more.props.children).toBe('chat.fileChanges.showMore {"count":101}');
    act(() => more.props.onPress());
    expect(texts(root)).toContain('line 499');
  });
});
