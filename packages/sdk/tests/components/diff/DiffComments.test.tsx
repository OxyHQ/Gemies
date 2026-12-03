import type React from 'react';
import { act, create, type ReactTestInstance, type ReactTestRenderer } from 'react-test-renderer';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

/**
 * Commenting on a change, in the viewer. The rules under test: where a composer is listening, a
 * line number opens the editor under that line, a second number stretches it to a run, and adding
 * puts the comment in the draft and shows it under its last line; Escape and Cancel give it up;
 * a comment can be taken out; reopening the viewer opens the commented file; the host's renderer is
 * handed the same annotations; and without a composer no line can be picked. The chips over the
 * composer say where each comment is and remove it.
 */

const { slotted, hosts } = vi.hoisted(() => ({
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
vi.mock('../../../src/lib/clipboard', () => ({ copyText: vi.fn() }));
vi.mock('@oxy.so/bloom/theme', async () => ({
  ...(await import('../../support/style-stubs')).bloomTokenStyles,
  useTheme: () => ({ isDark: false, colors: {} }),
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
vi.mock('@oxy.so/bloom/textarea', async () => hosts('Textarea'));
vi.mock('@oxy.so/bloom/typography', async () => hosts('Text', 'Muted'));
vi.mock('@oxy.so/bloom/icons/RiArrowDownSLine', () => ({ RiArrowDownSLine: () => null }));
vi.mock('@oxy.so/bloom/icons/RiArrowRightSLine', () => ({ RiArrowRightSLine: () => null }));
vi.mock('@oxy.so/bloom/icons/RiChat3Line', () => ({ RiChat3Line: () => null }));
vi.mock('@oxy.so/bloom/icons/RiCloseLine', () => ({ RiCloseLine: () => null }));
vi.mock('@oxy.so/bloom/icons/RiCollapseDiagonalLine', () => ({
  RiCollapseDiagonalLine: () => null,
}));
vi.mock('@oxy.so/bloom/icons/RiExpandDiagonalSLine', () => ({ RiExpandDiagonalSLine: () => null }));
vi.mock('@oxy.so/bloom/icons/RiFileCopyLine', () => ({ RiFileCopyLine: () => null }));

import { DiffCommentChips } from '../../../src/components/diff/DiffCommentChips';
import { DiffCommentsProvider } from '../../../src/components/diff/diff-comments-context';
import {
  type GemiePatchViewProps,
  GemieFileDiffRendererProvider,
} from '../../../src/components/diff/diff-renderer';
import { FileChangesViewer } from '../../../src/components/diff/FileChangesViewer';
import { useComposerDraft, useComposerDraftStore } from '../../../src/runtime/composer-draft-store';
import type { CallFileChange } from '../../../src/runtime/thread/file-changes';

Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });

const change: CallFileChange = {
  key: 'c1:0',
  path: 'src/a.ts',
  operation: 'update',
  binary: false,
  additions: 1,
  deletions: 1,
  truncated: false,
  patch:
    'diff --git a/src/a.ts b/src/a.ts\n--- a/src/a.ts\n+++ b/src/a.ts\n@@ -1,3 +1,3 @@\n a\n-b\n+c\n d\n',
};
/** Too large to open on its own. */
const large: CallFileChange = { ...change, additions: 5000 };

const address = { account: 'u1', target: 'c1' };
const comments = () => useComposerDraftStore.getState().drafts.c1?.diffComments ?? [];

/** The viewer over the real draft of one composer, as the chat wires them. */
function Chat({ changes = [change] }: { changes?: CallFileChange[] }) {
  const draft = useComposerDraft('c1');
  const store = useComposerDraftStore.getState();
  return (
    <DiffCommentsProvider
      value={{
        comments: draft.diffComments,
        add: (comment) => store.addDiffComment(address, comment),
        remove: (id) => store.removeDiffComment(address, id),
      }}
    >
      <FileChangesViewer changes={changes} open onClose={() => {}} />
      <DiffCommentChips
        comments={draft.diffComments}
        onRemove={(id) => store.removeDiffComment(address, id)}
      />
    </DiffCommentsProvider>
  );
}

let renderer: ReactTestRenderer | null = null;
beforeEach(() => useComposerDraftStore.setState({ account: 'u1', drafts: {} }));
afterEach(() => {
  act(() => renderer?.unmount());
  renderer = null;
});

function mount(element: React.ReactElement) {
  act(() => {
    renderer = create(element);
  });
  return (renderer as unknown as ReactTestRenderer).root;
}

const all = (root: ReactTestInstance, type: string) => root.findAllByType(type as never);
const lineNumber = (root: ReactTestInstance, line: number, side = 'current') => {
  const found = all(root, 'Pressable').find(
    (p) => p.props.accessibilityLabel === `chat.diffComments.comment.${side} {"line":${line}}`,
  );
  if (!found) throw new Error(`no line number ${side} ${line}`);
  return found;
};
const pick = (root: ReactTestInstance, line: number, side?: string) =>
  act(() => lineNumber(root, line, side).props.onPress());
const editor = (root: ReactTestInstance) => root.findByType('Textarea' as never);
const type = (root: ReactTestInstance, words: string) =>
  act(() => editor(root).props.onValueChange(words));
const button = (root: ReactTestInstance, label: string) => {
  const found = all(root, 'Button').find(
    (b) => b.props.children === label || b.props.accessibilityLabel === label,
  );
  if (!found) throw new Error(`no button ${label}`);
  return found;
};
const press = (root: ReactTestInstance, label: string) =>
  act(() => button(root, label).props.onPress());
const texts = (root: ReactTestInstance) =>
  all(root, 'Text')
    .map((t) => t.props.children)
    .filter((c): c is string => typeof c === 'string');
const key = (k: Record<string, unknown>) => {
  const preventDefault = vi.fn();
  return { event: { nativeEvent: k, preventDefault }, preventDefault };
};

describe('commenting on a line', () => {
  it('opens the editor under the line picked, and puts what is added in the draft', () => {
    const root = mount(<Chat />);
    expect(all(root, 'Textarea')).toHaveLength(0);

    pick(root, 2);
    expect(editor(root).props.accessibilityLabel).toContain('chat.diffComments.current.line');
    expect(button(root, 'chat.diffComments.add').props.disabled).toBe(true);
    type(root, '  Rename this  ');
    press(root, 'chat.diffComments.add');

    expect(comments()).toMatchObject([
      {
        path: 'src/a.ts',
        text: 'Rename this',
        snippet: '+c',
        lines: { side: 'new', start: 2, end: 2 },
      },
    ]);
    // The editor is gone and the comment reads under its line.
    expect(all(root, 'Textarea')).toHaveLength(0);
    expect(texts(root)).toContain('Rename this');
  });

  it('stretches to a run with a second line, keeping what was typed', () => {
    const root = mount(<Chat />);
    pick(root, 2, 'removed');
    type(root, 'Both of these');
    pick(root, 3);
    expect(editor(root).props.value).toBe('Both of these');
    press(root, 'chat.diffComments.add');

    expect(comments()).toMatchObject([
      {
        snippet: '-b\n+c\n d',
        lines: { side: 'new', start: 2, end: 3 },
        range: { from: { side: 'old', line: 2 }, to: { side: 'new', line: 3 } },
      },
    ]);
  });

  it('adds with Cmd or Ctrl and Enter, and gives up on Escape without closing the viewer', () => {
    const root = mount(<Chat />);
    pick(root, 1);
    type(root, 'Not sent yet');
    const enter = key({ key: 'Enter' });
    act(() => editor(root).props.onKeyPress(enter.event));
    expect(comments()).toEqual([]);

    const escaped = key({ key: 'Escape' });
    act(() => editor(root).props.onKeyPress(escaped.event));
    expect(escaped.preventDefault).toHaveBeenCalled();
    expect(all(root, 'Textarea')).toHaveLength(0);

    pick(root, 1);
    expect(editor(root).props.value).toBe('');
    type(root, 'Sent');
    act(() => editor(root).props.onKeyPress(key({ key: 'Enter', ctrlKey: true }).event));
    expect(comments()).toMatchObject([{ text: 'Sent' }]);
  });

  it('adds nothing when cancelled', () => {
    const root = mount(<Chat />);
    pick(root, 1);
    type(root, 'Never mind');
    press(root, 'chat.diffComments.cancel');
    expect(all(root, 'Textarea')).toHaveLength(0);
    expect(comments()).toEqual([]);
  });

  it('is taken out from under its line, and from its chip', () => {
    const root = mount(<Chat />);
    for (const [line, words] of [
      [1, 'One'],
      [2, 'Two'],
    ] as const) {
      pick(root, line);
      type(root, words);
      press(root, 'chat.diffComments.add');
    }
    const chips = () => all(root, 'Chip').filter((chip) => chip.props.onClose !== undefined);
    expect(chips().map((chip) => chip.props.children)).toEqual([
      expect.stringContaining('"file":"a.ts"'),
      expect.stringContaining('Two'),
    ]);
    expect(chips()[0]?.props.closeLabel).toContain('chat.diffComments.removeFrom');

    press(
      root,
      'chat.diffComments.remove {"lines":"chat.diffComments.current.line {\\"line\\":1,\\"start\\":1,\\"end\\":1}"}',
    );
    expect(comments().map((c) => c.text)).toEqual(['Two']);

    act(() => chips()[0]?.props.onClose());
    expect(comments()).toEqual([]);
    expect(chips()).toEqual([]);
    expect(texts(root)).not.toContain('Two');
  });

  it('opens the commented file again when the viewer is reopened', () => {
    const root = mount(<Chat />);
    pick(root, 2);
    type(root, 'Remember me');
    press(root, 'chat.diffComments.add');
    act(() => renderer?.unmount());

    const again = mount(<Chat changes={[large]} />);
    expect(texts(again)).toContain('Remember me');
  });

  it('is not offered where no composer listens', () => {
    const root = mount(<FileChangesViewer changes={[change]} open onClose={() => {}} />);
    expect(all(root, 'Pressable')).toHaveLength(0);
    expect(all(root, 'Muted').map((m) => m.props.children)).not.toContain('chat.diffComments.hint');
  });
});

describe('the host’s renderer', () => {
  it('is handed the picked lines and what to draw under them', () => {
    const seen: GemiePatchViewProps[] = [];
    const PatchView = (props: GemiePatchViewProps) => {
      seen.push(props);
      return <>{props.annotations.map((a) => a.content)}</>;
    };
    const root = mount(
      <GemieFileDiffRendererProvider value={{ PatchView, layouts: ['unified'] }}>
        <Chat />
      </GemieFileDiffRendererProvider>,
    );
    const latest = () => seen.at(-1) as GemiePatchViewProps;

    act(() =>
      latest().onSelectLines?.({
        from: { side: 'new', line: 2 },
        to: { side: 'old', line: 2 },
      }),
    );
    expect(latest().selection).toEqual({
      from: { side: 'old', line: 2 },
      to: { side: 'new', line: 2 },
    });
    expect(latest().annotations.map((a) => a.at)).toEqual([{ side: 'new', line: 2 }]);

    type(root, 'Here');
    press(root, 'chat.diffComments.add');
    expect(latest().selection).toBeNull();
    expect(latest().annotations.map((a) => a.at)).toEqual([{ side: 'new', line: 2 }]);
    expect(comments()).toMatchObject([{ snippet: '-b\n+c', text: 'Here' }]);
  });
});
