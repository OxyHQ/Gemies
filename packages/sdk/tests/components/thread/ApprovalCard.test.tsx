import type React from 'react';
import { act, create, type ReactTestRenderer } from 'react-test-renderer';
import { beforeEach, describe, expect, it, vi } from 'vitest';

/**
 * A coding CLI asking its own user for permission, in the thread (ADR 0043 §5). The rules under
 * test: a waiting question says who asks and for what, and offers the answers it was given — the
 * built-in ones named in the person's language, the agent's own exactly as it labelled them; an
 * answer is sent once however often it is pressed, and nothing is offered while it is on its way;
 * a question that is no longer open reads as timed out; one that could not be sent can be tried
 * again; an answered question is one quiet line saying how it ended. Bloom's card is a recorder:
 * what is asserted is what the thread asks it to draw.
 */

const drawn = vi.hoisted(() => ({
  notification: null as null | {
    title: string;
    description?: string;
    actions?: { label: string; onPress: () => void; appearance?: string; tone?: string }[];
  },
  line: null as null | string,
  /** Every line of muted text drawn this render, and the buttons beside them. */
  lines: [] as string[],
  revokes: [] as { label: string; onPress: () => void }[],
}));

vi.mock('react-native', async () => ({
  ...(await import('../../support/style-stubs')).reactNativeStyles,
  View: (props: { children?: React.ReactNode }) => props.children ?? null,
}));
vi.mock('@oxy.so/bloom/notification', () => ({
  Notification: (props: NonNullable<typeof drawn.notification>) => {
    drawn.notification = props;
    return null;
  },
}));
vi.mock('@oxy.so/bloom/typography', () => ({
  Muted: ({ children }: { children: string | string[] }) => {
    const text = [children].flat().join('');
    drawn.line = text;
    drawn.lines.push(text);
    return null;
  },
}));
vi.mock('@oxy.so/bloom/button', () => ({
  Button: (props: { children: string; onPress: () => void }) => {
    drawn.revokes.push({ label: props.children, onPress: props.onPress });
    return null;
  },
}));
vi.mock('../../../src/lib/labels', () => ({
  useLabels: () => ({
    t: (key: string, params?: Record<string, string>) =>
      params === undefined ? key : `${key} ${JSON.stringify(params)}`,
  }),
}));

import { ApprovalCards } from '../../../src/components/thread/ApprovalCard';
import {
  ApprovalExpiredError,
  DEFAULT_APPROVAL_OPTIONS,
  type ApprovalEntry,
} from '../../../src/runtime/approvals';
import {
  type ApprovalActions,
  useApprovalActions,
} from '../../../src/runtime/use-approval-actions';

Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });

const BUILT_IN = [
  { id: 'allow', kind: 'allow' },
  { id: 'allow_session', kind: 'allow_session' },
  { id: 'deny', kind: 'deny' },
  { id: 'cancel', kind: 'cancel' },
] as const;

const entry = (
  outcome: ApprovalEntry['outcome'] = 'pending',
  extra: Partial<ApprovalEntry> = {},
): ApprovalEntry => ({
  requestId: 'r-1',
  agentId: 'a-1',
  tool: 'Bash',
  summary: 'bun test',
  expiresAt: '2026-11-26T12:00:00.000Z',
  options: BUILT_IN,
  outcome,
  ...extra,
});

const onSettled = vi.fn();
let renderer: ReactTestRenderer | null = null;
let actions: ApprovalActions;

function Harness(props: {
  entries: ApprovalEntry[];
  onDecide?: Parameters<typeof useApprovalActions>[0]['onDecide'];
  onStopTurn?: () => void;
  grants?: Parameters<typeof useApprovalActions>[0]['grants'];
}) {
  actions = useApprovalActions({
    entries: props.entries,
    agentName: 'Claude Code',
    onDecide: props.onDecide,
    onSettled,
    onStopTurn: props.onStopTurn,
    grants: props.grants,
  });
  // What is drawn is what the last render drew.
  drawn.lines = [];
  drawn.revokes = [];
  return <ApprovalCards approvals={actions} />;
}

async function show(props: Partial<React.ComponentProps<typeof Harness>> = {}) {
  drawn.lines = [];
  drawn.revokes = [];
  await act(async () => {
    const element = <Harness entries={[entry()]} {...props} />;
    if (renderer === null) renderer = create(element);
    else renderer.update(element);
  });
}

const labels = () => drawn.notification?.actions?.map((a) => a.label);
const press = async (label: string) => {
  const action = drawn.notification?.actions?.find((a) => a.label === label);
  await act(async () => action?.onPress());
};

beforeEach(() => {
  drawn.notification = null;
  drawn.line = null;
  drawn.lines = [];
  drawn.revokes = [];
  onSettled.mockReset();
  renderer = null;
});

describe('ApprovalCards', () => {
  it('says who asks and for what, with every answer it offers', async () => {
    await show({ onDecide: vi.fn(async () => {}) });

    expect(drawn.notification?.title).toBe(
      'chat.approval.title {"agent":"Claude Code","tool":"Bash"}',
    );
    expect(drawn.notification?.description).toBe('bun test');
    expect(labels()).toEqual([
      'chat.approval.option.cancel',
      'chat.approval.option.deny',
      'chat.approval.option.allow_session',
      'chat.approval.option.allow',
    ]);
  });

  it('shows the agent’s own options with its labels, and sends its ids back', async () => {
    const onDecide = vi.fn(async () => {});
    await show({
      entries: [
        entry('pending', {
          options: [
            { id: 'go-ahead', kind: 'allow', label: 'Run the tests' },
            { id: 'not-now', kind: 'deny', label: 'Not now' },
          ],
        }),
      ],
      onDecide,
    });
    expect(labels()).toEqual(['Not now', 'Run the tests']);
    await press('Run the tests');
    expect(onDecide).toHaveBeenCalledWith(expect.anything(), 'allow', { optionId: 'go-ahead' });
  });

  it('sends the answer once and settles on it, whatever else is pressed meanwhile', async () => {
    let finish: () => void = () => {};
    const onDecide = vi.fn(() => new Promise<void>((resolve) => (finish = resolve)));
    await show({ onDecide });

    await press('chat.approval.option.allow');
    // While it is on its way there is nothing left to press.
    expect(drawn.notification?.actions).toBeUndefined();
    await act(async () => finish());

    expect(onDecide).toHaveBeenCalledTimes(1);
    expect(onDecide).toHaveBeenCalledWith(expect.objectContaining({ requestId: 'r-1' }), 'allow', {
      optionId: 'allow',
    });
    expect(onSettled).toHaveBeenCalledExactlyOnceWith('r-1', 'allow', undefined);
  });

  it('sends a session allowance and a denial as what they are', async () => {
    const onDecide = vi.fn(async () => {});
    await show({ onDecide });
    await press('chat.approval.option.allow_session');
    expect(onDecide).toHaveBeenCalledWith(expect.anything(), 'allow_session', {
      optionId: 'allow_session',
    });
    expect(onSettled).toHaveBeenCalledWith('r-1', 'allow_session', undefined);

    renderer = null;
    onSettled.mockReset();
    await show({ onDecide });
    await press('chat.approval.option.deny');
    expect(onDecide).toHaveBeenLastCalledWith(expect.anything(), 'deny', { optionId: 'deny' });
    expect(onSettled).toHaveBeenCalledWith('r-1', 'deny', undefined);
  });

  it('stops the turn too when the answer is a cancel', async () => {
    const onStopTurn = vi.fn();
    await show({ onDecide: vi.fn(async () => {}), onStopTurn });
    await press('chat.approval.option.cancel');
    expect(onSettled).toHaveBeenCalledWith('r-1', 'cancel', undefined);
    expect(onStopTurn).toHaveBeenCalledTimes(1);
  });

  it('does not stop the turn for any other answer, or for one that was not sent', async () => {
    const onStopTurn = vi.fn();
    await show({ onDecide: vi.fn(async () => {}), onStopTurn });
    await press('chat.approval.option.deny');
    expect(onStopTurn).not.toHaveBeenCalled();

    renderer = null;
    await show({
      onDecide: vi.fn(async () => {
        throw new Error('network');
      }),
      onStopTurn,
    });
    await press('chat.approval.option.cancel');
    expect(onStopTurn).not.toHaveBeenCalled();
  });

  it('reads as timed out when the question is no longer open', async () => {
    await show({
      onDecide: vi.fn(async () => {
        throw new ApprovalExpiredError();
      }),
    });
    await press('chat.approval.option.allow');
    expect(onSettled).toHaveBeenCalledExactlyOnceWith('r-1', 'expired');
  });

  it('says the answer could not be sent, and offers the answers again', async () => {
    const onDecide = vi
      .fn<() => Promise<void>>()
      .mockRejectedValueOnce(new Error('network'))
      .mockResolvedValueOnce();
    await show({ onDecide });
    await press('chat.approval.option.allow');

    expect(onSettled).not.toHaveBeenCalled();
    expect(drawn.notification?.description).toContain('chat.approval.sendFailed');
    expect(drawn.notification?.actions).toHaveLength(4);

    await press('chat.approval.option.allow');
    expect(onSettled).toHaveBeenCalledExactlyOnceWith('r-1', 'allow', undefined);
  });

  it('shows the question with no way to answer it when the host cannot carry the answer', async () => {
    await show();
    expect(drawn.notification?.title).toContain('chat.approval.title');
    expect(drawn.notification?.actions).toBeUndefined();
  });

  it('shrinks an answered question to one line saying how it ended', async () => {
    for (const outcome of [
      'allow',
      'allow_session',
      'deny',
      'cancel',
      'expired',
      'ended',
    ] as const) {
      drawn.notification = null;
      await show({ entries: [entry(outcome)], onDecide: vi.fn(async () => {}) });
      expect(drawn.notification).toBeNull();
      expect(drawn.line).toBe(`chat.approval.resolved.${outcome} {"tool":"Bash"}`);
    }
  });

  it('says an answer came from the person’s earlier choice, and keeps what a denial told the agent', async () => {
    await show({ entries: [entry('allow_session', { auto: true })] });
    expect(drawn.line).toBe('chat.approval.resolved.auto {"tool":"Bash"}');
    await show({ entries: [entry('deny', { feedback: 'use bun' })] });
    expect(drawn.line).toBe('chat.approval.resolved.deny {"tool":"Bash"} · “use bun”');
  });

  it('offers a built-in yes and no for a server that sent no options', async () => {
    await show({
      entries: [entry('pending', { options: DEFAULT_APPROVAL_OPTIONS })],
      onDecide: vi.fn(async () => {}),
    });
    expect(labels()).toEqual(['chat.approval.option.deny', 'chat.approval.option.allow']);
  });

  it('is answered once however many places show it', async () => {
    const onDecide = vi.fn(async () => {});
    await show({ onDecide });
    // The composer's bar answers through the same actions the thread's card does.
    await act(async () => {
      void actions.decide(entry(), 'allow');
      void actions.decide(entry(), 'allow');
    });
    expect(onDecide).toHaveBeenCalledTimes(1);
  });
});

describe('what was allowed for the session', () => {
  const grant = (id: string, target = '/w/b.ts') => ({
    id,
    tool: 'Bash',
    target,
    expiresAt: '2026-12-03T18:00:00.000Z',
  });
  const source = (list: unknown, revoke: unknown = vi.fn(async () => {})) =>
    ({
      agentId: 'a-1',
      conversationId: 'c-1',
      list,
      revoke,
    }) as never;

  it('lists them once something was allowed, each with a way to take it back', async () => {
    const list = vi.fn(async () => [grant('g1'), grant('g2', '/w/c.ts')]);
    await show({ entries: [entry('allow_session')], grants: source(list) });
    expect(list).toHaveBeenCalledExactlyOnceWith('a-1', 'c-1');
    expect(drawn.lines).toContain('chat.approval.resolved.allow_session {"tool":"Bash"}');
    expect(drawn.lines).toContain('chat.approval.grant {"tool":"Bash"}: /w/b.ts');
    expect(drawn.lines).toContain('chat.approval.grant {"tool":"Bash"}: /w/c.ts');
    expect(drawn.revokes.map((b) => b.label)).toEqual([
      'chat.approval.revoke',
      'chat.approval.revoke',
    ]);
  });

  it('lists nothing until the person has allowed something, or without a host that can', async () => {
    const list = vi.fn(async () => [grant('g1')]);
    await show({
      entries: [entry('allow'), entry('pending', { requestId: 'r-2' })],
      grants: source(list),
    });
    expect(list).not.toHaveBeenCalled();
    expect(drawn.revokes).toEqual([]);

    renderer = null;
    await show({ entries: [entry('allow_session')], grants: source(undefined) });
    expect(drawn.revokes).toEqual([]);
  });

  it('counts an answer the person’s earlier choice gave, as well as one they just gave', async () => {
    const list = vi.fn(async () => [grant('g1')]);
    await show({ entries: [entry('allow_session', { auto: true })], grants: source(list) });
    expect(list).toHaveBeenCalledTimes(1);
  });

  it('takes one back, and lists the rest', async () => {
    const revoke = vi.fn(async () => {});
    await show({
      entries: [entry('allow_session')],
      grants: source(
        vi.fn(async () => [grant('g1'), grant('g2', '/w/a.ts')]),
        revoke,
      ),
    });
    await act(async () => drawn.revokes[0]?.onPress());
    expect(revoke).toHaveBeenCalledExactlyOnceWith('a-1', 'g1');
    expect(drawn.lines.filter((l) => l.startsWith('chat.approval.grant'))).toEqual([
      'chat.approval.grant {"tool":"Bash"}: /w/a.ts',
    ]);
  });

  it('keeps one listed when it could not be taken back', async () => {
    await show({
      entries: [entry('allow_session')],
      grants: source(
        vi.fn(async () => [grant('g1')]),
        vi.fn(async () => {
          throw new Error('network');
        }),
      ),
    });
    await act(async () => drawn.revokes[0]?.onPress());
    expect(drawn.revokes).toHaveLength(1);
  });

  it('shows the conversation as it is when they cannot be read', async () => {
    await show({
      entries: [entry('allow_session')],
      grants: source(
        vi.fn(async () => {
          throw new Error('network');
        }),
      ),
    });
    expect(drawn.lines).toEqual(['chat.approval.resolved.allow_session {"tool":"Bash"}']);
    expect(drawn.revokes).toEqual([]);
  });
});
