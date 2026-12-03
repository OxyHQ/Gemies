import { symlinkSync } from 'node:fs';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { beginTurnCheckpoint } from '../capture.js';
import { createCheckoutRegistry, type CheckoutRegistry } from '../checkouts.js';
import { checkpointRef, pruneCheckpoints } from '../refs.js';
import { revertCheckpoints } from '../revert.js';
import { createRepo, type Repo } from './repo.js';

let repo: Repo;
let registry: CheckoutRegistry;

beforeEach(() => {
  repo = createRepo();
  registry = createCheckoutRegistry();
});
afterEach(() => repo.destroy());

const AGENT = 'agent-1';
const CONVERSATION = 'conversation-1';

/** One write turn: the first snapshot, whatever `edit` does, the second. */
async function turn(
  edit: () => void,
  options: { cwd?: string; rewindable?: boolean; conversationId?: string } = {},
) {
  const checkpoint = await beginTurnCheckpoint({
    agentId: AGENT,
    cwd: options.cwd ?? repo.dir,
    conversationId: options.conversationId ?? CONVERSATION,
    record: true,
    rewindable: options.rewindable ?? true,
    registry,
  });
  edit();
  return checkpoint.finish();
}

const revert = (ids: string[], extra: { cwd?: string; conversationId?: string } = {}) =>
  revertCheckpoints({
    agentId: AGENT,
    requestId: 'request-1',
    cwd: extra.cwd ?? repo.dir,
    conversationId: extra.conversationId ?? CONVERSATION,
    checkpointIds: ids,
    registry,
  });

describe('capture', () => {
  it('keeps a turn’s changes on hidden refs, never on the person’s branch or index', async () => {
    repo.write('staged.txt', 'staged\n');
    repo.git('add', 'staged.txt');
    const head = repo.git('rev-parse', 'HEAD');
    const status = () => repo.git('status', '--porcelain');

    const report = await turn(() => {
      repo.write('a.txt', 'ONE\n');
      repo.write('new/c.txt', 'three\n');
      repo.remove('src/b.txt');
      repo.write('ignored/log.txt', 'noise\n');
    });

    expect(report?.changes).toEqual([
      { path: 'a.txt', operation: 'update' },
      { path: 'new/c.txt', operation: 'add' },
      { path: 'src/b.txt', operation: 'delete' },
    ]);
    expect(report?.files).toBe(3);
    expect(report?.diff).toContain('diff --git a/a.txt b/a.txt');
    expect(report?.diff).toContain('+ONE');
    expect(report?.shared).toBe(false);
    // The branch, its tip and the staged change are as they were.
    expect(repo.git('rev-parse', 'HEAD')).toBe(head);
    expect(repo.git('symbolic-ref', 'HEAD')).toBe('refs/heads/main');
    expect(repo.git('diff', '--cached', '--name-only')).toBe('staged.txt');
    expect(status()).toContain('A  staged.txt');
    // The snapshots are refs outside every branch and tag.
    const refs = repo.git('for-each-ref', '--format=%(refname)', 'refs/gemies');
    expect(refs.split('\n')).toEqual([
      checkpointRef(AGENT, report?.id ?? '', 'after'),
      checkpointRef(AGENT, report?.id ?? '', 'before'),
    ]);
    expect(repo.git('branch', '--list')).toBe('* main');
  });

  it('sees an edit that keeps a file’s size, made right after git last read it', async () => {
    repo.git('status');
    expect((await turn(() => repo.write('a.txt', 'ONE\n')))?.files).toBe(1);
  });

  it('records a rename as one, and a binary file without a patch', async () => {
    const report = await turn(() => {
      repo.git('mv', 'src/b.txt', 'src/renamed.txt');
      repo.write('blob.bin', '\u0000\u0001\u0002');
    });
    expect(report?.changes).toEqual([
      { path: 'blob.bin', operation: 'add', binary: true },
      { path: 'src/renamed.txt', oldPath: 'src/b.txt', operation: 'rename' },
    ]);
  });

  it('lists a file too large to send without its patch', async () => {
    const report = await turn(() => repo.write('big.txt', `${'x'.repeat(200)}\n`.repeat(1000)));
    expect(report?.changes).toEqual([
      { path: 'big.txt', operation: 'add', truncated: true, additions: 1000, deletions: 0 },
    ]);
    expect(report?.diff).toBe('');
  });

  it('is limited to the agent’s folder', async () => {
    const report = await turn(
      () => {
        repo.write('src/b.txt', 'TWO\n');
        repo.write('a.txt', 'outside\n');
      },
      { cwd: join(repo.dir, 'src') },
    );
    expect(report?.changes).toEqual([{ path: 'b.txt', operation: 'update' }]);
  });

  it('reports nothing, and keeps no ref, for a turn that changed nothing', async () => {
    expect(await turn(() => {})).toBeNull();
    expect(repo.git('for-each-ref', 'refs/gemies')).toBe('');
  });

  it('keeps none outside git, and the turn goes on', async () => {
    repo.remove('.git');
    expect(await turn(() => repo.write('a.txt', 'ONE\n'))).toBeNull();
  });

  it('runs none of the repository’s hooks', async () => {
    repo.write('.git/hooks/reference-transaction', '#!/bin/sh\ntouch "$PWD/hooked"\n');
    repo.git('config', 'core.hooksPath', '.git/hooks');
    await turn(() => repo.write('a.txt', 'ONE\n'));
    expect(repo.exists('hooked')).toBe(false);
  });

  it('forgets checkpoints older than they are kept', async () => {
    const report = await turn(() => repo.write('a.txt', 'ONE\n'));
    expect(report).not.toBeNull();
    await pruneCheckpoints(
      { cwd: repo.dir, top: repo.dir },
      AGENT,
      Date.now() + 31 * 24 * 60 * 60 * 1000,
    );
    expect(repo.git('for-each-ref', 'refs/gemies')).toBe('');
  });
});

describe('shared checkouts', () => {
  it('marks both turns shared when their folders overlap, and neither can be reverted', async () => {
    const first = await beginTurnCheckpoint({
      agentId: AGENT,
      cwd: repo.dir,
      conversationId: CONVERSATION,
      record: true,
      rewindable: true,
      registry,
    });
    // Another agent of this computer, in a folder inside the first one's.
    const second = await beginTurnCheckpoint({
      agentId: 'agent-2',
      cwd: join(repo.dir, 'src'),
      conversationId: 'conversation-2',
      record: true,
      rewindable: true,
      registry,
    });
    repo.write('src/b.txt', 'TWO\n');
    const a = await first.finish();
    const b = await second.finish();
    expect(a?.shared).toBe(true);
    expect(b?.shared).toBe(true);
    expect(await revert([a?.id ?? ''])).toEqual({ ok: false, reason: 'shared_checkout' });
    expect(repo.read('src/b.txt')).toBe('TWO\n');
  });

  it('refuses a revert while a turn is writing there', async () => {
    const report = await turn(() => repo.write('a.txt', 'ONE\n'));
    const running = await beginTurnCheckpoint({
      agentId: 'agent-2',
      cwd: repo.dir,
      conversationId: undefined,
      record: true,
      rewindable: true,
      registry,
    });
    expect(await revert([report?.id ?? ''])).toEqual({ ok: false, reason: 'busy' });
    expect(repo.read('a.txt')).toBe('ONE\n');
    await running.finish();
    expect(await revert([report?.id ?? ''])).toEqual({ ok: true, paths: ['a.txt'] });
  });

  it('holds a turn back until a revert of its folder has finished', async () => {
    const order: string[] = [];
    let release!: () => void;
    const reverting = registry.exclusively(repo.dir, async () => {
      await new Promise<void>((resolve) => {
        release = resolve;
      });
      order.push('reverted');
    });
    const admitted = registry.admitTurn(join(repo.dir, 'src')).then(() => order.push('admitted'));
    await new Promise((resolve) => setTimeout(resolve, 10));
    release();
    await Promise.all([reverting, admitted]);
    expect(order).toEqual(['reverted', 'admitted']);
  });
});

describe('revert', () => {
  it('puts back what the turn and the later ones changed, and nothing else', async () => {
    repo.write('mine.txt', 'my own untracked file\n');
    const head = repo.git('rev-parse', 'HEAD');
    const first = await turn(() => {
      repo.write('a.txt', 'ONE\n');
      repo.write('new/c.txt', 'three\n');
      repo.remove('src/b.txt');
    });
    const second = await turn(() => repo.write('a.txt', 'ONE AGAIN\n'));
    // An edit of the person's own, to a file the agent never touched.
    repo.write('mine.txt', 'still mine\n');

    const result = await revert([first?.id ?? '', second?.id ?? '']);

    expect(result).toEqual({ ok: true, paths: ['a.txt', 'new/c.txt', 'src/b.txt'] });
    expect(repo.read('a.txt')).toBe('one\n');
    expect(repo.read('src/b.txt')).toBe('two\n');
    expect(repo.exists('new')).toBe(false);
    expect(repo.read('mine.txt')).toBe('still mine\n');
    expect(repo.git('rev-parse', 'HEAD')).toBe(head);
    expect(repo.git('diff', '--cached', '--name-only')).toBe('');
    // What the revert replaced can still be read back.
    expect(repo.git('show', `${checkpointRef(AGENT, 'request-1', 'replaced')}:a.txt`)).toBe(
      'ONE AGAIN',
    );
  });

  it('puts a file back where the turn left a folder, and the other way round', async () => {
    const report = await turn(() => {
      repo.remove('a.txt');
      repo.write('a.txt/inner.txt', 'inner\n');
      repo.remove('src');
      repo.write('src', 'now a file\n');
    });
    expect((await revert([report?.id ?? ''])).ok).toBe(true);
    expect(repo.read('a.txt')).toBe('one\n');
    expect(repo.read('src/b.txt')).toBe('two\n');
  });

  it('answers a revert asked twice as done, writing nothing more', async () => {
    const report = await turn(() => {
      repo.write('a.txt', 'ONE\n');
      repo.write('new.txt', 'new\n');
    });
    expect((await revert([report?.id ?? ''])).ok).toBe(true);
    expect(await revert([report?.id ?? ''])).toEqual({ ok: true, paths: ['a.txt', 'new.txt'] });
    expect(repo.read('a.txt')).toBe('one\n');
  });

  it('names files from the agent’s folder, whatever the person’s diff settings', async () => {
    repo.git('config', 'diff.relative', 'true');
    repo.git('config', 'diff.noprefix', 'true');
    const cwd = join(repo.dir, 'src');
    const report = await turn(() => repo.write('src/b.txt', 'TWO\n'), { cwd });
    expect(report?.diff).toContain('diff --git a/b.txt b/b.txt');
    expect(await revert([report?.id ?? ''], { cwd })).toEqual({ ok: true, paths: ['b.txt'] });
    expect(repo.read('src/b.txt')).toBe('two\n');
  });

  it('reverts a later turn alone, keeping the earlier one', async () => {
    await turn(() => repo.write('a.txt', 'ONE\n'));
    const second = await turn(() => repo.write('src/b.txt', 'TWO\n'));
    expect((await revert([second?.id ?? ''])).ok).toBe(true);
    expect(repo.read('a.txt')).toBe('ONE\n');
    expect(repo.read('src/b.txt')).toBe('two\n');
  });

  it.each([
    ['after the last turn', 'since'],
    ['between two turns', 'between'],
  ])('refuses when someone else changed a file %s', async (_name, when) => {
    const first = await turn(() => repo.write('a.txt', 'ONE\n'));
    if (when === 'between') repo.write('a.txt', 'the person’s edit\n');
    const second = await turn(() => repo.write('src/b.txt', 'TWO\n'));
    if (when === 'since') repo.write('a.txt', 'the person’s edit\n');

    expect(await revert([first?.id ?? '', second?.id ?? ''])).toEqual({
      ok: false,
      reason: 'conflict',
      paths: ['a.txt'],
    });
    expect(repo.read('a.txt')).toBe('the person’s edit\n');
    expect(repo.read('src/b.txt')).toBe('TWO\n');
  });

  it('refuses to overwrite an ignored file made where the turn deleted one', async () => {
    repo.write('ignored/.keep', '');
    repo.git('add', '--force', 'ignored/.keep');
    repo.git('commit', '--quiet', '-m', 'keep');
    const report = await turn(() => repo.remove('ignored/.keep'));
    repo.write('ignored/.keep', 'secret\n');
    repo.git('rm', '--cached', '--quiet', '--ignore-unmatch', 'ignored/.keep');
    expect(await revert([report?.id ?? ''])).toMatchObject({ ok: false, reason: 'conflict' });
    expect(repo.read('ignored/.keep')).toBe('secret\n');
  });

  it('never writes through a link that took a folder’s place', async () => {
    const outside = createRepo();
    try {
      const report = await turn(() => repo.write('new/c.txt', 'three\n'));
      outside.write('c.txt', 'three\n');
      repo.remove('new');
      symlinkSync(outside.dir, join(repo.dir, 'new'));
      expect(await revert([report?.id ?? ''])).toMatchObject({ ok: false, reason: 'conflict' });
      expect(outside.read('c.txt')).toBe('three\n');
    } finally {
      outside.destroy();
    }
  });

  it('refuses once the person committed or switched branch', async () => {
    const report = await turn(() => repo.write('a.txt', 'ONE\n'));
    repo.git('commit', '--quiet', '-am', 'keep it');
    const tip = repo.git('rev-parse', 'HEAD');
    expect(await revert([report?.id ?? ''])).toEqual({ ok: false, reason: 'head_moved' });
    expect(repo.git('rev-parse', 'HEAD')).toBe(tip);

    const next = await turn(() => repo.write('a.txt', 'TWO\n'));
    repo.git('checkout', '--quiet', '-b', 'other');
    expect(await revert([next?.id ?? ''])).toEqual({ ok: false, reason: 'head_moved' });
  });

  it('refuses when the CLI’s conversation cannot be taken back, touching nothing', async () => {
    const report = await turn(() => repo.write('a.txt', 'ONE\n'), { rewindable: false });
    expect(report?.rewindable).toBe(false);
    expect(await revert([report?.id ?? ''])).toEqual({
      ok: false,
      reason: 'session_not_rewindable',
    });
    expect(repo.read('a.txt')).toBe('ONE\n');
  });

  it('refuses when the ignore rules changed', async () => {
    const report = await turn(() => repo.write('.gitignore', ''));
    expect(await revert([report?.id ?? ''])).toEqual({
      ok: false,
      reason: 'ignore_rules_changed',
      paths: ['.gitignore'],
    });
  });

  it('knows no checkpoint of another conversation, or one that is gone', async () => {
    const report = await turn(() => repo.write('a.txt', 'ONE\n'));
    expect(await revert([report?.id ?? ''], { conversationId: 'other' })).toEqual({
      ok: false,
      reason: 'missing',
    });
    expect(await revert(['nothing'])).toEqual({ ok: false, reason: 'missing' });
    expect(repo.read('a.txt')).toBe('ONE\n');
  });
});
