import type React from 'react';
import { act, create, type ReactTestRenderer } from 'react-test-renderer';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

/**
 * The CLI's question, compact above the composer (ADR 0043 §5). The rules under test: it says who
 * is waiting, for what, and — plainly — that a reply below declines it; it offers the answers the
 * question offers and sends them through the shared actions (so once, and never while one is on its
 * way); a second question waiting is counted, not stacked; on web the keys Y, A and N answer it —
 * once per press, only on the chat that is on screen, and not while the person is typing; and with
 * nothing waiting there is no bar.
 */

const drawn = vi.hoisted(() => ({
  platform: 'web',
  buttons: [] as {
    label: string;
    appearance?: string;
    tone?: string;
    trailing?: string;
    onPress: () => void;
  }[],
  texts: [] as string[],
}));

vi.mock('react-native', async () => ({
  ...(await import('../support/style-stubs')).reactNativeStyles,
  Platform: {
    get OS() {
      return drawn.platform;
    },
    select: (o: { default?: unknown }) => o.default,
  },
  View: (props: { children?: React.ReactNode }) => props.children ?? null,
}));
vi.mock(
  '@oxy.so/bloom/theme',
  async () => (await import('../support/style-stubs')).bloomTokenStyles,
);
vi.mock('@oxy.so/bloom/typography', () => ({
  Text: ({ children }: { children?: React.ReactNode }) => {
    drawn.texts.push([children].flat().join(''));
    return null;
  },
}));
vi.mock('@oxy.so/bloom/button', () => ({
  Button: (props: {
    children: string;
    appearance?: string;
    tone?: string;
    trailing?: { props: { children: string } };
    onPress: () => void;
  }) => {
    drawn.buttons.push({
      label: props.children,
      appearance: props.appearance,
      tone: props.tone,
      trailing: props.trailing?.props.children,
      onPress: props.onPress,
    });
    return null;
  },
}));
vi.mock('../../src/lib/labels', () => ({
  useLabels: () => ({
    t: (key: string, params?: Record<string, string | number>) =>
      params === undefined ? key : `${key} ${JSON.stringify(params)}`,
  }),
}));

import { ApprovalBar } from '../../src/components/ApprovalBar';
import type { ApprovalEntry } from '../../src/runtime/approvals';
import { type ApprovalActions, useApprovalActions } from '../../src/runtime/use-approval-actions';

Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });

const BUILT_IN = [
  { id: 'allow', kind: 'allow' },
  { id: 'allow_session', kind: 'allow_session' },
  { id: 'deny', kind: 'deny' },
  { id: 'cancel', kind: 'cancel' },
] as const;

const entry = (id: string, extra: Partial<ApprovalEntry> = {}): ApprovalEntry => ({
  requestId: id,
  agentId: 'a-1',
  tool: 'Bash',
  summary: 'bun test',
  expiresAt: '2026-11-26T12:00:00.000Z',
  options: BUILT_IN,
  outcome: 'pending',
  ...extra,
});

const onSettled = vi.fn();
let renderer: ReactTestRenderer | null = null;
let actions: ApprovalActions;
let keys: EventTarget;

function Harness(props: {
  entries: ApprovalEntry[];
  onDecide?: Parameters<typeof useApprovalActions>[0]['onDecide'];
  isFocused?: boolean;
}) {
  actions = useApprovalActions({
    entries: props.entries,
    agentName: 'Claude Code',
    onDecide: props.onDecide,
    onSettled,
  });
  return <ApprovalBar approvals={actions} isFocused={props.isFocused} />;
}

async function show(props: Partial<React.ComponentProps<typeof Harness>> = {}) {
  drawn.buttons = [];
  drawn.texts = [];
  await act(async () => {
    const element = <Harness entries={[entry('r-1')]} {...props} />;
    if (renderer === null) renderer = create(element);
    else renderer.update(element);
  });
}

const key = (name: string, extra: object = {}) => {
  const event = new Event('keydown', { cancelable: true });
  // `target` and the rest are the platform's, read-only on an `Event`: define them the way it does.
  for (const [prop, value] of Object.entries({ key: name, ...extra })) {
    Object.defineProperty(event, prop, { value });
  }
  keys.dispatchEvent(event);
  return event;
};

beforeEach(() => {
  drawn.platform = 'web';
  keys = new EventTarget();
  (globalThis as { document?: unknown }).document = keys;
  onSettled.mockReset();
  renderer = null;
});
afterEach(async () => {
  await act(async () => renderer?.unmount());
  delete (globalThis as { document?: unknown }).document;
});

describe('ApprovalBar', () => {
  it('says who waits and for what, and that a reply below declines it', async () => {
    await show({ onDecide: vi.fn(async () => {}) });
    expect(drawn.texts).toEqual([
      'chat.approval.bar.title {"agent":"Claude Code","tool":"Bash"}',
      'bun test',
      'chat.approval.bar.replyHint {"agent":"Claude Code"}',
    ]);
  });

  it('offers the answers, no-first, solid for the approval, danger for the stop', async () => {
    await show({ onDecide: vi.fn(async () => {}) });
    expect(drawn.buttons.map((b) => [b.label, b.appearance, b.tone, b.trailing])).toEqual([
      ['chat.approval.option.cancel', 'subtle', 'danger', undefined],
      ['chat.approval.option.deny', 'subtle', undefined, 'N'],
      ['chat.approval.option.allow_session', 'subtle', undefined, 'A'],
      ['chat.approval.option.allow', 'solid', undefined, 'Y'],
    ]);
  });

  it('shows no key hints off the web', async () => {
    drawn.platform = 'ios';
    await show({ onDecide: vi.fn(async () => {}) });
    expect(drawn.buttons.every((b) => b.trailing === undefined)).toBe(true);
  });

  it('shows the agent’s own labels as given and keeps no hint on them', async () => {
    await show({
      entries: [
        entry('r-1', {
          options: [
            { id: 'yes', kind: 'allow', label: 'Run the suite' },
            { id: 'no', kind: 'deny', label: 'Skip it' },
          ],
        }),
      ],
      onDecide: vi.fn(async () => {}),
    });
    expect(drawn.buttons.map((b) => [b.label, b.trailing])).toEqual([
      ['Skip it', undefined],
      ['Run the suite', undefined],
    ]);
  });

  it('answers through the shared actions, once', async () => {
    const onDecide = vi.fn(async () => {});
    await show({ onDecide });
    await act(async () => {
      drawn.buttons.find((b) => b.label === 'chat.approval.option.allow')?.onPress();
      drawn.buttons.find((b) => b.label === 'chat.approval.option.allow')?.onPress();
    });
    expect(onDecide).toHaveBeenCalledTimes(1);
    expect(onDecide).toHaveBeenCalledWith(expect.objectContaining({ requestId: 'r-1' }), 'allow', {
      optionId: 'allow',
    });
    expect(onSettled).toHaveBeenCalledExactlyOnceWith('r-1', 'allow', undefined);
  });

  it('offers nothing while the answer is on its way, nor when the host cannot carry one', async () => {
    let finish: () => void = () => {};
    await show({ onDecide: vi.fn(() => new Promise<void>((r) => (finish = r))) });
    await act(async () => drawn.buttons[3]?.onPress());
    await show({ onDecide: vi.fn(() => new Promise<void>((r) => (finish = r))) });
    expect(drawn.buttons).toHaveLength(0);
    await act(async () => finish());

    renderer = null;
    await show();
    expect(drawn.buttons).toHaveLength(0);
    expect(drawn.texts.some((t) => t.startsWith('chat.approval.bar.title'))).toBe(true);
  });

  it('says the answer could not be sent, in place of the hint', async () => {
    await show({
      onDecide: vi.fn(async () => {
        throw new Error('network');
      }),
    });
    await act(async () => drawn.buttons[3]?.onPress());
    await show({
      onDecide: vi.fn(async () => {
        throw new Error('network');
      }),
    });
    expect(drawn.texts).toContain('chat.approval.sendFailed');
  });

  it('counts the questions waiting behind this one', async () => {
    await show({
      entries: [entry('r-1'), entry('r-2'), entry('r-3')],
      onDecide: vi.fn(async () => {}),
    });
    expect(drawn.texts[0]).toBe(
      'chat.approval.bar.title {"agent":"Claude Code","tool":"Bash"} · chat.approval.bar.more {"count":2}',
    );
  });

  it('is about the oldest question waiting, and gone when none is', async () => {
    await show({
      entries: [entry('r-1', { outcome: 'allow' }), entry('r-2', { summary: 'ls' })],
      onDecide: vi.fn(async () => {}),
    });
    expect(drawn.texts).toContain('ls');
    await show({ entries: [entry('r-1', { outcome: 'ended' })] });
    expect(drawn.texts).toEqual([]);
    expect(drawn.buttons).toEqual([]);
  });
});

describe('ApprovalBar keyboard (web)', () => {
  it('Y approves, A allows for the session, N declines', async () => {
    const onDecide = vi.fn(async () => {});
    await show({ onDecide });
    await act(async () => void key('y'));
    expect(onDecide).toHaveBeenLastCalledWith(expect.anything(), 'allow', { optionId: 'allow' });

    renderer = null;
    onSettled.mockReset();
    await show({ onDecide });
    await act(async () => void key('A'));
    expect(onDecide).toHaveBeenLastCalledWith(expect.anything(), 'allow_session', {
      optionId: 'allow_session',
    });

    renderer = null;
    await show({ onDecide });
    await act(async () => void key('n'));
    expect(onDecide).toHaveBeenLastCalledWith(expect.anything(), 'deny', { optionId: 'deny' });
  });

  it('keeps the key it used from the page, and leaves Escape to whatever is open', async () => {
    const onDecide = vi.fn(async () => {});
    await show({ onDecide });
    let escapeEvent: Event | undefined;
    await act(async () => {
      escapeEvent = key('Escape');
    });
    expect(onDecide).not.toHaveBeenCalled();
    expect(escapeEvent?.defaultPrevented).toBe(false);
    let yes: Event | undefined;
    await act(async () => {
      yes = key('y');
    });
    expect(yes?.defaultPrevented).toBe(true);
  });

  it('does not answer with a key that is being held down', async () => {
    const onDecide = vi.fn(async () => {});
    await show({ onDecide });
    await act(async () => void key('y', { repeat: true }));
    expect(onDecide).not.toHaveBeenCalled();
  });

  it('hears nothing while its chat is not the one on screen', async () => {
    const onDecide = vi.fn(async () => {});
    await show({ onDecide, isFocused: false });
    await act(async () => void key('y'));
    expect(onDecide).not.toHaveBeenCalled();
    expect(drawn.buttons.every((b) => b.trailing === undefined)).toBe(true);
  });

  it('leaves the keys to the person while they type, or hold a modifier', async () => {
    const onDecide = vi.fn(async () => {});
    await show({ onDecide });
    await act(async () => {
      key('y', { target: { tagName: 'TEXTAREA' } });
      key('y', { target: { tagName: 'DIV', isContentEditable: true } });
      key('y', { metaKey: true });
      key('y', { ctrlKey: true });
      key('y', { altKey: true });
      key('y', { isComposing: true });
      key('q');
    });
    expect(onDecide).not.toHaveBeenCalled();
  });

  it('only offers a key the question offers: without a session allowance, A does nothing', async () => {
    const onDecide = vi.fn(async () => {});
    await show({
      entries: [
        entry('r-1', {
          options: [
            { id: 'allow', kind: 'allow' },
            { id: 'deny', kind: 'deny' },
          ],
        }),
      ],
      onDecide,
    });
    await act(async () => void key('a'));
    expect(onDecide).not.toHaveBeenCalled();
  });

  it('answers N with a stop when that is the only no the question offers', async () => {
    const onDecide = vi.fn(async () => {});
    await show({
      entries: [
        entry('r-1', {
          options: [
            { id: 'go', kind: 'allow' },
            { id: 'halt', kind: 'cancel' },
          ],
        }),
      ],
      onDecide,
    });
    await act(async () => void key('n'));
    expect(onDecide).toHaveBeenCalledWith(expect.anything(), 'cancel', { optionId: 'halt' });
  });

  it('does not listen while an answer is on its way, nor once nothing waits', async () => {
    const onDecide = vi.fn(() => new Promise<void>(() => {}));
    await show({ onDecide });
    await act(async () => void key('y'));
    await act(async () => void key('n'));
    expect(onDecide).toHaveBeenCalledTimes(1);

    renderer = null;
    onDecide.mockClear();
    await show({ entries: [entry('r-9', { outcome: 'deny' })], onDecide });
    await act(async () => void key('y'));
    expect(onDecide).not.toHaveBeenCalled();
  });

  it('does not listen off the web', async () => {
    drawn.platform = 'ios';
    const onDecide = vi.fn(async () => {});
    await show({ onDecide });
    await act(async () => void key('y'));
    expect(onDecide).not.toHaveBeenCalled();
  });
});
