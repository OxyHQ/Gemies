/**
 * What a permission question offers and what an answer may be (ADR 0043 §5). The rules under test:
 * the agent's own options pass through with their ids and labels exactly; every question can be
 * declined; "allow for the session" is offered only where it can be scoped safely; an answer must
 * be one the question offered, and feedback belongs to a denial; the daemon is always told a plain
 * yes or no, with what the person chose beside it.
 */
import { describe, expect, it } from 'vitest';
import {
  EXTERNAL_APPROVAL_FEEDBACK_MAX,
  EXTERNAL_APPROVAL_OPTIONS_MAX,
} from '../../../domain/external-agent.js';
import {
  answerOf,
  checkDecision,
  grantScopeOf,
  offeredOptions,
  sanitizeAnswer,
  sanitizeApprovalOptions,
  sessionAllowanceOffered,
} from '../approvals.js';

const kinds = (subject: Parameters<typeof offeredOptions>[0]) =>
  offeredOptions(subject).map((o) => o.kind);

describe('sanitizeApprovalOptions', () => {
  it('keeps the agent’s ids exactly and shortens only labels', () => {
    const label = 'L'.repeat(200);
    const options = sanitizeApprovalOptions([
      { id: 'proceed_once', kind: 'allow', label: '  Run it  ' },
      { id: 'Proceed Always!', kind: 'allow_session', label },
    ]);
    expect(options?.[0]).toEqual({ id: 'proceed_once', kind: 'allow', label: 'Run it' });
    expect(options?.[1]?.id).toBe('Proceed Always!');
    expect(options?.[1]?.label).toHaveLength(80);
  });

  it('drops what cannot be passed through unchanged, rather than rewriting it', () => {
    const options = sanitizeApprovalOptions([
      null,
      'allow',
      { id: '', kind: 'allow' },
      { id: 'x'.repeat(81), kind: 'allow' },
      { id: 'bad\nid', kind: 'allow' },
      { id: 'unknown-kind', kind: 'maybe' },
      { id: 'dup', kind: 'allow' },
      { id: 'dup', kind: 'deny' },
      { id: 'ok', kind: 'deny', label: '   ' },
    ]);
    expect(options).toEqual([
      { id: 'dup', kind: 'allow' },
      { id: 'ok', kind: 'deny' },
    ]);
  });

  it('caps the list, and treats nothing usable as nothing offered', () => {
    const many = Array.from({ length: 20 }, (_, i) => ({ id: `o${i}`, kind: 'allow' }));
    expect(sanitizeApprovalOptions(many)).toHaveLength(EXTERNAL_APPROVAL_OPTIONS_MAX);
    expect(sanitizeApprovalOptions([])).toBeUndefined();
    expect(sanitizeApprovalOptions([{ id: '', kind: 'allow' }])).toBeUndefined();
    expect(sanitizeApprovalOptions('allow')).toBeUndefined();
  });
});

describe('offeredOptions', () => {
  const edit = { tool: 'Edit', summary: '/w/a.ts', conversationId: 'c1' };

  it('offers the four built-in answers when the agent offered none', () => {
    expect(kinds(edit)).toEqual(['allow', 'allow_session', 'deny', 'cancel']);
    expect(kinds({ tool: 'Bash', summary: 'bun test', conversationId: 'c1' })).toEqual([
      'allow',
      'deny',
      'cancel',
    ]);
  });

  it('passes the agent’s options through unchanged', () => {
    const options = [
      { id: 'yes-1', kind: 'allow', label: 'Go ahead' },
      { id: 'no-1', kind: 'deny', label: 'Stop' },
    ] as const;
    expect(offeredOptions({ tool: 'Bash', options, conversationId: 'c1' })).toEqual(options);
  });

  it('adds a decline when the agent offered none, without taking one of its ids', () => {
    const only = [{ id: 'deny', kind: 'allow' }] as const;
    const offered = offeredOptions({ tool: 'Bash', options: only });
    expect(offered.map((o) => o.kind)).toEqual(['allow', 'deny']);
    expect(offered[1]?.id).toBe('gemies:deny');
    expect(kinds({ tool: 'Bash', options: [{ id: 'c', kind: 'cancel' }] })).toEqual(['cancel']);
  });

  it('never offers an allowance for the session it cannot scope', () => {
    // No conversation: there is no session to allow it for.
    expect(kinds({ tool: 'Edit', summary: '/w/a.ts' })).toEqual(['allow', 'deny', 'cancel']);
    const own = [
      { id: 'a', kind: 'allow_session' },
      { id: 'b', kind: 'allow' },
    ] as const;
    // The agent's own "always" option is no exception.
    expect(kinds({ tool: 'Bash', summary: 'ls', conversationId: 'c1', options: own })).toEqual([
      'allow',
      'deny',
    ]);
  });
});

/**
 * An allowance answers later requests unasked, and all the server sees of one is its summary. The
 * daemon cuts that at 160 characters and turns every run of whitespace, newlines included, into one
 * space, so these must never be allowed for the session.
 */
describe('sessionAllowanceOffered', () => {
  const offered = (tool: string, summary?: string) =>
    sessionAllowanceOffered({ tool, summary, conversationId: 'c1' });

  it('is offered for a tool its one path or URL names completely', () => {
    for (const tool of ['Edit', 'MultiEdit', 'Write', 'Read']) {
      expect(offered(tool, '/w/src/a.ts')).toBe(true);
    }
    expect(offered('WebFetch', 'https://example.test/docs?q=1')).toBe(true);
  });

  it('is never offered for a command: a newline arrives as a space', () => {
    // `echo hi #\nrm -rf /` and the harmless `echo hi # rm -rf /` arrive identical.
    for (const tool of ['Bash', 'Shell']) {
      expect(offered(tool, 'echo hi # rm -rf /')).toBe(false);
      expect(offered(tool, 'ls')).toBe(false);
    }
  });

  it('is never offered for a summary the daemon may have cut or collapsed', () => {
    expect(offered('Edit', `/${'a'.repeat(157)}…`)).toBe(false);
    expect(offered('Edit', `/${'a'.repeat(160)}`)).toBe(false);
    expect(offered('Edit', `/${'a'.repeat(158)}`)).toBe(true);
    expect(offered('Read', '/w/short…')).toBe(false);
    expect(offered('Edit', '/w/my file.ts')).toBe(false);
  });

  it('is never offered for a request that names nothing, or a tool whose input says more', () => {
    expect(offered('Edit')).toBe(false);
    expect(offered('mcp__db__run', '/w/a.ts')).toBe(false);
    expect(offered('NotebookEdit', '/w/a.ipynb')).toBe(false);
  });
});

describe('checkDecision', () => {
  const offered = offeredOptions({ tool: 'Edit', summary: '/w/a.ts', conversationId: 'c1' });

  it('accepts an offered decision, with or without its option', () => {
    expect(checkDecision(offered, { decision: 'allow_session' })).toEqual({
      ok: true,
      decision: 'allow_session',
    });
    expect(checkDecision(offered, { decision: 'cancel', optionId: 'cancel' })).toEqual({
      ok: true,
      decision: 'cancel',
      optionId: 'cancel',
    });
  });

  it('refuses a decision the question did not offer', () => {
    const noSession = offeredOptions({ tool: 'Bash', summary: 'ls' });
    expect(checkDecision(noSession, { decision: 'allow_session' })).toEqual({
      ok: false,
      reason: 'not_offered',
    });
  });

  it('refuses an option that was not offered, or that means something else', () => {
    expect(checkDecision(offered, { decision: 'allow', optionId: 'made-up' })).toEqual({
      ok: false,
      reason: 'unknown_option',
    });
    expect(checkDecision(offered, { decision: 'deny', optionId: 'allow' })).toEqual({
      ok: false,
      reason: 'not_offered',
    });
  });

  it('takes the agent’s option by its own id', () => {
    const own = [
      { id: 'proceed', kind: 'allow', label: 'Proceed' },
      { id: 'abort', kind: 'deny' },
    ] as const;
    expect(checkDecision(own, { decision: 'allow', optionId: 'proceed' })).toMatchObject({
      ok: true,
      optionId: 'proceed',
    });
    expect(checkDecision(own, { decision: 'allow', optionId: 'abort' })).toEqual({
      ok: false,
      reason: 'not_offered',
    });
    expect(checkDecision(own, { decision: 'allow_session' })).toEqual({
      ok: false,
      reason: 'not_offered',
    });
  });

  it('allows feedback with a denial only, trimmed and bounded', () => {
    expect(checkDecision(offered, { decision: 'deny', feedback: '  use pnpm instead  ' })).toEqual({
      ok: true,
      decision: 'deny',
      feedback: 'use pnpm instead',
    });
    expect(checkDecision(offered, { decision: 'allow', feedback: 'sure' })).toEqual({
      ok: false,
      reason: 'feedback_not_allowed',
    });
    // Whitespace is no feedback, whatever the decision.
    expect(checkDecision(offered, { decision: 'allow', feedback: '   ' })).toEqual({
      ok: true,
      decision: 'allow',
    });
    const long = checkDecision(offered, {
      decision: 'deny',
      feedback: 'y'.repeat(EXTERNAL_APPROVAL_FEEDBACK_MAX + 50),
    });
    expect(long.ok && long.feedback).toHaveLength(EXTERNAL_APPROVAL_FEEDBACK_MAX);
  });
});

describe('answerOf', () => {
  it('tells the daemon a plain yes or no, whatever the person chose', () => {
    expect(answerOf({ ok: true, decision: 'allow' })).toEqual({ decision: 'allow' });
    expect(answerOf({ ok: true, decision: 'deny' })).toEqual({ decision: 'deny' });
    expect(answerOf({ ok: true, decision: 'allow_session' })).toEqual({
      decision: 'allow',
      outcome: 'allow_session',
    });
    expect(answerOf({ ok: true, decision: 'cancel' })).toEqual({
      decision: 'deny',
      outcome: 'cancel',
    });
  });

  it('carries the option and the words beside it', () => {
    expect(
      answerOf({ ok: true, decision: 'deny', optionId: 'abort', feedback: 'wrong folder' }),
    ).toEqual({ decision: 'deny', optionId: 'abort', feedback: 'wrong folder' });
  });
});

describe('sanitizeAnswer', () => {
  it('takes only what answerOf makes', () => {
    expect(sanitizeAnswer({ decision: 'allow', outcome: 'allow_session', optionId: 'a' })).toEqual({
      decision: 'allow',
      outcome: 'allow_session',
      optionId: 'a',
    });
    expect(sanitizeAnswer({ decision: 'deny', outcome: 'bogus', feedback: '  ' })).toEqual({
      decision: 'deny',
    });
    expect(sanitizeAnswer({ decision: 'allow_session' })).toBeNull();
    expect(sanitizeAnswer(null)).toBeNull();
  });
});

describe('grantScopeOf', () => {
  it('is one tool on exactly the path the person saw, and nothing where it cannot be', () => {
    expect(grantScopeOf({ tool: 'Edit', summary: '/w/a.ts', conversationId: 'c1' })).toEqual({
      tool: 'Edit',
      target: '/w/a.ts',
    });
    expect(
      grantScopeOf({ tool: 'Bash', summary: 'bun test', conversationId: 'c1' }),
    ).toBeUndefined();
    expect(grantScopeOf({ tool: 'mcp__x__y', conversationId: 'c1' })).toBeUndefined();
  });
});
