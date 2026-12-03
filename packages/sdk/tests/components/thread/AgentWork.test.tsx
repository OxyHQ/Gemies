import type React from 'react';
import { act, create, type ReactTestInstance, type ReactTestRenderer } from 'react-test-renderer';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

/**
 * A coding agent's work in the thread: one row, closed until pressed, whose steps open to a
 * command's output. The rules under test:
 *
 *  - the row says how long the agent worked and how many steps, and shows nothing of them closed;
 *  - open, each step reads as what it is, where it stands and how long it took, and a failed one
 *    says so;
 *  - a command's output is followed live ONLY while its step is open and still running — closing
 *    the step lets go of its topic — and a finished command shows what was stored with it;
 *  - the output follows its end until the reader scrolls away, then offers "Jump to latest";
 *  - copy gives the text without terminal escapes;
 *  - an edit that recorded its files opens the diff viewer on those files, and only those.
 *
 * Bloom is stubbed at its module boundary (what is under test is the thread's decisions, not how
 * Bloom draws a row); the realtime hook is a recorder, so "subscribed" is a fact read off it.
 */

vi.mock('react-native', async () => {
  const ReactModule = await import('react');
  const host =
    (name: string) =>
    ({ children, ...props }: React.PropsWithChildren<Record<string, unknown>>) =>
      ReactModule.createElement(name, props, children);
  return {
    ...(await import('../../support/style-stubs')).reactNativeStyles,
    View: host('View'),
    Pressable: host('Pressable'),
    ScrollView: host('ScrollView'),
    Platform: { OS: 'web', select: (o: Record<string, unknown>) => o.web },
  };
});

vi.mock('@oxy.so/bloom/loading', async () => ({
  Loading: (await import('../../support/panel-bloom-stubs')).host('Loading'),
}));
vi.mock('@oxy.so/bloom/item', async () =>
  (await import('../../support/panel-bloom-stubs')).itemModule(),
);
vi.mock('@oxy.so/bloom/typography', async () =>
  (await import('../../support/panel-bloom-stubs')).typographyModule(),
);
vi.mock('@oxy.so/bloom/theme', async () =>
  (await import('../../support/panel-bloom-stubs')).themeModule(),
);
vi.mock('@oxy.so/bloom/button', async () => {
  const ReactModule = await import('react');
  return {
    Button: ({ children, ...props }: React.PropsWithChildren<Record<string, unknown>>) =>
      ReactModule.createElement('Pressable', { ...props, accessibilityRole: 'button' }, children),
  };
});
vi.mock('@oxy.so/bloom/code', async () => ({
  Pre: (await import('../../support/panel-bloom-stubs')).host('Pre'),
}));
vi.mock('@oxy.so/bloom/icons/RiArrowDownSLine', async () =>
  (await import('../../support/panel-bloom-stubs')).iconModule('RiArrowDownSLine'),
);
vi.mock('@oxy.so/bloom/icons/RiArrowRightSLine', async () =>
  (await import('../../support/panel-bloom-stubs')).iconModule('RiArrowRightSLine'),
);
vi.mock('@oxy.so/bloom/icons/RiCheckboxCircleLine', async () =>
  (await import('../../support/panel-bloom-stubs')).iconModule('RiCheckboxCircleLine'),
);
vi.mock('@oxy.so/bloom/icons/RiCloseCircleLine', async () =>
  (await import('../../support/panel-bloom-stubs')).iconModule('RiCloseCircleLine'),
);
vi.mock('@oxy.so/bloom/icons/RiEditLine', async () =>
  (await import('../../support/panel-bloom-stubs')).iconModule('RiEditLine'),
);
vi.mock('@oxy.so/bloom/icons/RiFileTextLine', async () =>
  (await import('../../support/panel-bloom-stubs')).iconModule('RiFileTextLine'),
);
vi.mock('@oxy.so/bloom/icons/RiForbidLine', async () =>
  (await import('../../support/panel-bloom-stubs')).iconModule('RiForbidLine'),
);
vi.mock('@oxy.so/bloom/icons/RiGlobalLine', async () =>
  (await import('../../support/panel-bloom-stubs')).iconModule('RiGlobalLine'),
);
vi.mock('@oxy.so/bloom/icons/RiSearchLine', async () =>
  (await import('../../support/panel-bloom-stubs')).iconModule('RiSearchLine'),
);
vi.mock('@oxy.so/bloom/icons/RiTerminalBoxLine', async () =>
  (await import('../../support/panel-bloom-stubs')).iconModule('RiTerminalBoxLine'),
);
vi.mock('@oxy.so/bloom/icons/RiToolsLine', async () =>
  (await import('../../support/panel-bloom-stubs')).iconModule('RiToolsLine'),
);

/** The diff viewer has its own suite: here it is the files it was handed and how it closes. */
vi.mock('../../../src/components/diff/FileChangesViewer', async () => ({
  FileChangesViewer: (await import('../../support/panel-bloom-stubs')).host('FileChangesViewer'),
}));

const copied = vi.hoisted(() => ({ calls: [] as string[] }));
vi.mock('../../../src/lib/clipboard', () => ({
  copyText: async (text: string) => {
    copied.calls.push(text);
    return true;
  },
}));
vi.mock('../../../src/lib/labels', async () => {
  const { englishCopy } = await import('../../../src/lib/copy');
  return { useLabels: () => ({ t: englishCopy, locale: 'en' }) };
});

/** The realtime hook as a recorder: what is followed now, and a way to deliver a frame. */
const realtime = vi.hoisted(() => ({
  followed: [] as string[],
  handlers: new Map<string, (frame: unknown) => void>(),
}));
vi.mock('../../../src/realtime/react', async () => {
  const ReactModule = await import('react');
  return {
    useRealtimeTopic: (topic: string | null, handler: (frame: unknown) => void) => {
      const ref = ReactModule.useRef(handler);
      ref.current = handler;
      ReactModule.useEffect(() => {
        if (!topic) return;
        realtime.followed.push(topic);
        realtime.handlers.set(topic, (frame) => ref.current(frame));
        return () => {
          realtime.followed.splice(realtime.followed.indexOf(topic), 1);
          realtime.handlers.delete(topic);
        };
      }, [topic]);
    },
  };
});

import { AgentWork } from '../../../src/components/thread/AgentWork';
import { buildAgentWork } from '../../../src/runtime/thread/agent-work';
import type { ToolInvocation } from '../../../src/runtime/types';

Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });

const ESC = String.fromCharCode(0x1b);
const STARTED = '2026-12-03T10:00:00.000Z';

const call = (
  id: string,
  tool: string,
  summary: string,
  result?: Record<string, unknown>,
): ToolInvocation => ({
  toolCallId: `ext_${id}`,
  toolName: tool,
  state: result === undefined ? 'call' : 'result',
  args: { summary, startedAt: STARTED },
  ...(result === undefined ? {} : { result }),
});

const scrolled: { toEnd: number } = { toEnd: 0 };
let renderer: ReactTestRenderer | null = null;

function render(calls: ToolInvocation[], live: boolean) {
  const work = buildAgentWork(calls, live);
  if (work === null) throw new Error('no work');
  act(() => {
    renderer = create(<AgentWork work={work} conversationId="conv-1" />, {
      createNodeMock: (element) =>
        element.type === 'ScrollView' ? { scrollToEnd: () => (scrolled.toEnd += 1) } : null,
    });
  });
  return renderer as unknown as ReactTestRenderer;
}

const strings = (node: ReactTestInstance): string[] =>
  node.children.flatMap((child) => (typeof child === 'string' ? [child] : strings(child)));
const words = (r: ReactTestRenderer) => strings(r.root).join(' | ');
const byLabel = (r: ReactTestRenderer, label: string | RegExp) =>
  r.root.findAll(
    (n) =>
      (n.type as unknown) === 'Pressable' &&
      (typeof label === 'string'
        ? n.props.accessibilityLabel === label
        : label.test(String(n.props.accessibilityLabel))),
  )[0] as ReactTestInstance;
const press = (node: ReactTestInstance) => act(() => node.props.onPress());

beforeEach(() => {
  vi.useFakeTimers();
  vi.setSystemTime(new Date('2026-12-03T10:00:12.000Z'));
  realtime.followed.length = 0;
  realtime.handlers.clear();
  copied.calls.length = 0;
  scrolled.toEnd = 0;
});
afterEach(() => {
  act(() => renderer?.unmount());
  renderer = null;
  vi.useRealTimers();
});

const finished = [
  call('a', 'Read', '/w/a.ts', { status: 'done', durationMs: 120 }),
  call('b', 'Bash', 'bun test', {
    status: 'done',
    durationMs: 2400,
    exitCode: 0,
    output: `${ESC}[32mPASS${ESC}[0m a\n`,
  }),
];

describe('AgentWork: closed', () => {
  it('is one row that says how long the agent worked and how many steps, and lists none of them', () => {
    const r = render(finished, false);
    expect(words(r)).toBe('Worked for 2s · 2 steps');
    expect(byLabel(r, 'Worked for 2s · 2 steps').props.accessibilityState).toEqual({
      expanded: false,
    });
    expect(words(r)).not.toContain('bun test');
  });

  it('follows nothing: a closed row costs the connection nothing', () => {
    render([call('b', 'Bash', 'bun test')], true);
    expect(realtime.followed).toEqual([]);
  });

  it('says it is working, with how many steps and for how long, while a step runs', () => {
    const r = render([call('b', 'Bash', 'bun test')], true);
    expect(words(r)).toBe('Working for 12s · 1 step');
    expect(r.root.findAllByType('Loading' as never).length).toBeGreaterThan(0);
    // The clock moves on its own.
    act(() => {
      vi.advanceTimersByTime(3000);
    });
    expect(words(r)).toBe('Working for 15s · 1 step');
  });

  it('says how many steps failed', () => {
    const r = render(
      [
        call('a', 'Bash', 'false', { status: 'error', exitCode: 1, durationMs: 5 }),
        call('b', 'Bash', 'true', { status: 'done', exitCode: 0, durationMs: 5 }),
      ],
      false,
    );
    expect(words(r)).toContain('1 failed');
  });
});

describe('AgentWork: open', () => {
  it('lists each step with what it is, its tool and how long it took', () => {
    const r = render(finished, false);
    press(byLabel(r, /^Worked for/));
    expect(words(r)).toContain('/w/a.ts | Read');
    expect(words(r)).toContain('bun test | Bash');
    expect(words(r)).toContain('120ms');
    expect(words(r)).toContain('2.4s');
  });

  it('says a failed step failed, and a stopped one stopped', () => {
    const r = render(
      [
        call('a', 'Bash', 'false', { status: 'error', exitCode: 1, durationMs: 5 }),
        call('b', 'Bash', 'sleep 100'),
      ],
      false,
    );
    press(byLabel(r, /^Worked/));
    expect(byLabel(r, 'false, Failed')).toBeDefined();
    expect(byLabel(r, 'sleep 100, Stopped')).toBeDefined();
  });

  it('makes only a command a control: a read has no output to open', () => {
    const r = render(finished, false);
    press(byLabel(r, /^Worked/));
    const read = r.root.findAll(
      (n) => typeof n.type === 'string' && n.props.accessibilityLabel === '/w/a.ts',
    );
    expect(read.map((n) => n.type)).toEqual(['View']);
    expect(byLabel(r, 'bun test')).toBeDefined();
  });
});

describe('AgentWork: a command’s output', () => {
  it('shows the stored output of a finished command, escapes removed, without following anything', () => {
    const r = render(finished, false);
    press(byLabel(r, /^Worked/));
    press(byLabel(r, 'bun test'));
    expect(r.root.findByType('Pre' as never).props.children).toBe('PASS a\n');
    expect(realtime.followed).toEqual([]);
  });

  it('says so when a finished command printed nothing', () => {
    const r = render([call('b', 'Bash', 'true', { status: 'done', durationMs: 4 })], false);
    press(byLabel(r, /^Worked/));
    press(byLabel(r, 'true'));
    expect(words(r)).toContain('No output');
  });

  it('shows the exit code of a command that failed', () => {
    const r = render(
      [
        call('b', 'Bash', 'false', {
          status: 'error',
          exitCode: 3,
          durationMs: 4,
          output: 'boom\n',
        }),
      ],
      false,
    );
    press(byLabel(r, /^Worked/));
    press(byLabel(r, 'false, Failed'));
    expect(words(r)).toContain('Exit code 3');
  });

  it('says the output was cut to its tail', () => {
    const r = render(
      [call('b', 'Bash', 'make', { status: 'done', output: 'end\n', outputTruncated: true })],
      false,
    );
    press(byLabel(r, /^Worked/));
    press(byLabel(r, 'make'));
    expect(words(r)).toContain('Earlier output not shown');
  });

  it('follows a running command only while its step is open, and lets go when it is closed', () => {
    const r = render([call('b', 'Bash', 'bun test')], true);
    press(byLabel(r, /^Working/));
    expect(realtime.followed).toEqual([]);

    press(byLabel(r, 'bun test'));
    expect(realtime.followed).toEqual(['step-output:conv-1:ext_b']);
    expect(words(r)).toContain('No output yet');

    act(() =>
      realtime.handlers.get('step-output:conv-1:ext_b')?.({
        data: { toolCallId: 'ext_b', text: 'PASS a\nPASS b\n', truncated: false },
      }),
    );
    expect(r.root.findByType('Pre' as never).props.children).toBe('PASS a\nPASS b\n');

    // A frame is the whole tail: the next replaces the last.
    act(() =>
      realtime.handlers.get('step-output:conv-1:ext_b')?.({
        data: { toolCallId: 'ext_b', text: 'PASS b\nPASS c\n', truncated: true },
      }),
    );
    expect(r.root.findByType('Pre' as never).props.children).toBe('PASS b\nPASS c\n');
    expect(words(r)).toContain('Earlier output not shown');

    press(byLabel(r, /^bun test/));
    expect(realtime.followed).toEqual([]);
  });

  it('ignores a frame for another step', () => {
    const r = render([call('b', 'Bash', 'bun test')], true);
    press(byLabel(r, /^Working/));
    press(byLabel(r, 'bun test'));
    act(() =>
      realtime.handlers.get('step-output:conv-1:ext_b')?.({
        data: { toolCallId: 'ext_other', text: 'not mine', truncated: false },
      }),
    );
    expect(r.root.findAllByType('Pre' as never)).toHaveLength(0);
  });

  it('copies the text, not the escapes', async () => {
    const r = render(finished, false);
    press(byLabel(r, /^Worked/));
    press(byLabel(r, 'bun test'));
    const copy = r.root.findAll(
      (n) => (n.type as unknown) === 'Pressable' && strings(n).join('') === 'Copy output',
    )[0];
    press(copy as ReactTestInstance);
    expect(copied.calls).toEqual(['PASS a\n']);
  });

  it('follows the end, and offers "Jump to latest" once the reader has scrolled away', () => {
    const r = render(finished, false);
    press(byLabel(r, /^Worked/));
    press(byLabel(r, 'bun test'));
    const scroller = r.root.findByProps({ testID: 'command-output-scroll' });

    // New content while at the end scrolls to it.
    act(() => scroller.props.onContentSizeChange());
    expect(scrolled.toEnd).toBe(1);
    expect(words(r)).not.toContain('Jump to latest');

    // The reader scrolls up: it stops following and offers the way back.
    act(() =>
      scroller.props.onScroll({
        nativeEvent: {
          contentOffset: { y: 0 },
          contentSize: { height: 1000 },
          layoutMeasurement: { height: 240 },
        },
      }),
    );
    act(() => scroller.props.onContentSizeChange());
    expect(scrolled.toEnd).toBe(1);
    const jump = r.root.findAll(
      (n) => (n.type as unknown) === 'Pressable' && strings(n).join('') === 'Jump to latest',
    )[0];
    expect(jump).toBeDefined();

    press(jump as ReactTestInstance);
    expect(scrolled.toEnd).toBe(2);
    expect(words(r)).not.toContain('Jump to latest');
    // Following again: the next content scrolls.
    act(() => scroller.props.onContentSizeChange());
    expect(scrolled.toEnd).toBe(3);
  });
});

describe('AgentWork: an edit’s files', () => {
  const changed = (path: string) => ({
    path,
    operation: 'update',
    binary: false,
    additions: 2,
    deletions: 1,
    patch: `diff --git a/${path} b/${path}\n@@ -1 +1,2 @@\n-a\n+b\n+c\n`,
  });
  const edits = [
    call('e', 'Edit', 'src/a.ts', {
      status: 'done',
      durationMs: 8,
      changes: [changed('src/a.ts')],
    }),
    call('f', 'Edit', 'src/b.ts', {
      status: 'done',
      durationMs: 8,
      changes: [changed('src/b.ts')],
    }),
  ];
  const viewers = (r: ReactTestRenderer) => r.root.findAllByType('FileChangesViewer' as never);

  it('says what the edit added and removed, and opens the diff viewer on that step’s files', () => {
    const r = render(edits, false);
    press(byLabel(r, /^Worked/));
    expect(words(r)).toContain('+2 −1');
    expect(viewers(r)).toHaveLength(0);

    press(byLabel(r, /^src\/b\.ts, /));
    expect(viewers(r)).toHaveLength(1);
    expect(viewers(r)[0]?.props.changes.map((c: { key: string }) => c.key)).toEqual(['ext_f:0']);

    act(() => viewers(r)[0]?.props.onClose());
    expect(viewers(r)).toHaveLength(0);
  });

  it('leaves an edit that recorded no files as a line that opens nothing', () => {
    const r = render([call('e', 'Edit', 'src/a.ts', { status: 'done', durationMs: 8 })], false);
    press(byLabel(r, /^Worked/));
    expect(byLabel(r, 'src/a.ts')).toBeUndefined();
  });
});
