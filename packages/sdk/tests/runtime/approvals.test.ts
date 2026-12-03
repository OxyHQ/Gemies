import { describe, expect, it } from 'vitest';
import { COPY_EN } from '../../src/lib/copy-en';
import { COPY_ES } from '../../src/lib/copy-es';
import {
  type ApprovalEntry,
  parseApprovalRequest,
  parseApprovalResolved,
  settlePending,
  firstPending,
  approvalOptionLabel,
  optionOfKind,
  orderedApprovalOptions,
  DEFAULT_APPROVAL_OPTIONS,
  withApprovalOutcome,
  withApprovalRequest,
} from '../../src/runtime/approvals';

/**
 * A coding CLI asking its own user for permission (ADR 0043 §5): what a frame must hold to be a
 * question or an answer, and how the list of questions moves. A frame that is not one is dropped,
 * never half-shown.
 */

const request = {
  eventVersion: 1,
  requestId: 'r-1',
  agentId: 'a-1',
  tool: 'Bash',
  summary: 'bun test',
  expiresAt: '2026-11-26T12:00:00.000Z',
};

describe('parseApprovalRequest', () => {
  it('reads a question, with or without what it acts on', () => {
    expect(parseApprovalRequest(request)).toEqual({
      requestId: 'r-1',
      agentId: 'a-1',
      tool: 'Bash',
      summary: 'bun test',
      expiresAt: '2026-11-26T12:00:00.000Z',
      options: DEFAULT_APPROVAL_OPTIONS,
    });
    const { summary: _summary, ...bare } = request;
    expect(parseApprovalRequest(bare)).not.toHaveProperty('summary');
  });

  it('drops a frame missing what the card needs, or with a deadline that is not a time', () => {
    for (const broken of [
      null,
      'junk',
      { ...request, requestId: '' },
      { ...request, agentId: undefined },
      { ...request, tool: 7 },
      { ...request, expiresAt: 'later' },
      { ...request, expiresAt: undefined },
    ]) {
      expect(parseApprovalRequest(broken)).toBeNull();
    }
  });

  it('shortens words that would not fit a card', () => {
    const long = parseApprovalRequest({
      ...request,
      tool: 'T'.repeat(300),
      summary: 's'.repeat(900),
    });
    expect(long?.tool).toHaveLength(80);
    expect(long?.summary).toHaveLength(200);
  });
});

describe('the answers a question offers', () => {
  const parse = (options: unknown) => parseApprovalRequest({ ...request, options })?.options;

  it('offers a yes and a no when the server said nothing more', () => {
    expect(parse(undefined)).toEqual(DEFAULT_APPROVAL_OPTIONS);
    expect(parse([])).toEqual(DEFAULT_APPROVAL_OPTIONS);
    expect(parse('allow')).toEqual(DEFAULT_APPROVAL_OPTIONS);
  });

  it('keeps the agent’s ids and labels as it gave them', () => {
    expect(
      parse([
        { id: 'proceed_once', kind: 'allow', label: 'Run it' },
        { id: 'Abort!', kind: 'deny', label: 'No, stop' },
      ]),
    ).toEqual([
      { id: 'proceed_once', kind: 'allow', label: 'Run it' },
      { id: 'Abort!', kind: 'deny', label: 'No, stop' },
    ]);
  });

  it('drops what is not an option, and never leaves the person without a way to say no', () => {
    expect(
      parse([
        null,
        { id: '', kind: 'allow' },
        { id: 'x', kind: 'maybe' },
        { id: 'ok', kind: 'allow' },
      ]),
    ).toEqual([
      { id: 'ok', kind: 'allow' },
      { id: 'deny', kind: 'deny' },
    ]);
    expect(parse([{ id: 'deny', kind: 'allow' }])).toEqual([
      { id: 'deny', kind: 'allow' },
      { id: 'gemies:deny', kind: 'deny' },
    ]);
    // A stop is a way out too.
    expect(parse([{ id: 'c', kind: 'cancel' }])).toEqual([{ id: 'c', kind: 'cancel' }]);
  });

  it('lays the built-in options out no-first, and keeps the agent’s order within a kind', () => {
    const ordered = orderedApprovalOptions([
      { id: 'a', kind: 'allow' },
      { id: 'b', kind: 'allow_session' },
      { id: 'c', kind: 'deny' },
      { id: 'd', kind: 'cancel' },
      { id: 'e', kind: 'deny' },
    ]);
    expect(ordered.map((o) => o.id)).toEqual(['d', 'c', 'e', 'b', 'a']);
  });

  it('names a built-in option in the person’s language and an agent’s own as given', () => {
    const t = (key: string) => `[${key}]`;
    expect(approvalOptionLabel({ id: 'allow', kind: 'allow' }, t)).toBe(
      '[chat.approval.option.allow]',
    );
    expect(approvalOptionLabel({ id: 'x', kind: 'allow', label: 'Go ahead' }, t)).toBe('Go ahead');
    const entry = { options: DEFAULT_APPROVAL_OPTIONS };
    expect(optionOfKind(entry, 'deny')?.id).toBe('deny');
    expect(optionOfKind(entry, 'cancel')).toBeUndefined();
  });
});

describe('parseApprovalResolved', () => {
  it('reads every way a question ends', () => {
    for (const decision of [
      'allow',
      'allow_session',
      'deny',
      'cancel',
      'expired',
      'ended',
    ] as const) {
      expect(parseApprovalResolved({ requestId: 'r-1', decision })).toEqual({
        requestId: 'r-1',
        outcome: decision,
        auto: false,
      });
    }
  });

  it('knows an answer given without asking', () => {
    expect(
      parseApprovalResolved({ requestId: 'r-1', decision: 'allow_session', auto: true }),
    ).toEqual({ requestId: 'r-1', outcome: 'allow_session', auto: true });
  });

  it('drops an answer that is not one of them', () => {
    expect(parseApprovalResolved({ requestId: 'r-1', decision: 'maybe' })).toBeNull();
    expect(parseApprovalResolved({ decision: 'allow' })).toBeNull();
    expect(parseApprovalResolved(undefined)).toBeNull();
  });
});

describe('the list of questions', () => {
  const entry = (id: string, outcome: ApprovalEntry['outcome'] = 'pending'): ApprovalEntry => ({
    requestId: id,
    agentId: 'a-1',
    tool: 'Bash',
    expiresAt: '2026-11-26T12:00:00.000Z',
    options: DEFAULT_APPROVAL_OPTIONS,
    outcome,
  });

  it('adds a question once, waiting', () => {
    const once = withApprovalRequest([], parseApprovalRequest(request) as never);
    expect(once).toEqual([expect.objectContaining({ requestId: 'r-1', outcome: 'pending' })]);
    expect(withApprovalRequest(once, parseApprovalRequest(request) as never)).toHaveLength(1);
  });

  it('settles a waiting question, and the first answer stands', () => {
    const settled = withApprovalOutcome([entry('r-1'), entry('r-2')], 'r-1', 'allow');
    expect(settled.map((e) => e.outcome)).toEqual(['allow', 'pending']);
    expect(withApprovalOutcome(settled, 'r-1', 'deny')[0].outcome).toBe('allow');
    expect(withApprovalOutcome(settled, 'unknown', 'deny')).toEqual(settled);
  });

  it('keeps what the person said with a denial, and that an answer was automatic', () => {
    const [denied] = withApprovalOutcome([entry('r-1')], 'r-1', 'deny', { feedback: 'use bun' });
    expect(denied).toMatchObject({ outcome: 'deny', feedback: 'use bun' });
    const [auto] = withApprovalOutcome([entry('r-1')], 'r-1', 'allow_session', { auto: true });
    expect(auto).toMatchObject({ outcome: 'allow_session', auto: true });
  });

  it('settles every waiting question when the turn is over, and none already answered', () => {
    const list = [entry('a', 'allow'), entry('b'), entry('c'), entry('d', 'expired')];
    expect(settlePending(list, 'ended').map((e) => e.outcome)).toEqual([
      'allow',
      'ended',
      'ended',
      'expired',
    ]);
    expect(settlePending(list, 'cancel').map((e) => e.outcome)).toEqual([
      'allow',
      'cancel',
      'cancel',
      'expired',
    ]);
    expect(firstPending(settlePending(list, 'ended'))).toBeUndefined();
    expect(firstPending(list)?.requestId).toBe('b');
  });
});

describe('the words for every answer', () => {
  const decisions = ['allow', 'allow_session', 'deny', 'cancel'] as const;
  const outcomes = [...decisions, 'expired', 'ended'] as const;

  it.each([
    ['English', COPY_EN],
    ['Spanish', COPY_ES],
  ])('names every built-in option and every way a question ends, in %s', (_language, copy) => {
    for (const kind of decisions) {
      expect(copy[`chat.approval.option.${kind}`], `option.${kind}`).toBeTruthy();
    }
    for (const outcome of [...outcomes, 'auto'] as const) {
      expect(copy[`chat.approval.resolved.${outcome}`], `resolved.${outcome}`).toContain('%{tool}');
    }
    expect(copy['chat.approval.bar.title']).toContain('%{agent}');
    expect(copy['chat.approval.bar.title']).toContain('%{tool}');
    expect(copy['chat.approval.bar.replyHint']).toContain('%{agent}');
    expect(copy['chat.approval.replyPlaceholder']).toContain('%{agent}');
    expect(copy['chat.approval.bar.more']).toContain('%{count}');
  });

  it('says them differently in Spanish', () => {
    for (const kind of decisions) {
      expect(COPY_ES[`chat.approval.option.${kind}`]).not.toBe(
        COPY_EN[`chat.approval.option.${kind}`],
      );
    }
  });
});
