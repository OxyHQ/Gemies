/**
 * What an external agent's turns changed, and the revert over them, against real Postgres
 * (ADR 0052). The rules under test: a checkpoint is the owner's alone and kept once; a list says
 * what blocks going back before each turn; a revert covers the turn and every later one still
 * standing, is refused before the computer is asked when a turn cannot be taken back, marks what it
 * reverted only when the computer did it, and tells the thread.
 */
import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import type { ExternalCheckpoint, ExternalRevertResult } from '../../domain/external-agent';
import { listCheckpointViews, revertToBefore } from '../../lib/external-agents/checkpoints';
import {
  findExternalCheckpoint,
  insertExternalCheckpoint,
  listExternalCheckpoints,
} from '../agents/externalCheckpointRepository';
import { openExternalSession } from '../agents/externalAgentRepository';
import { listMessages } from '../chat/messageRepository';
import { closePostgres, connectPostgres, getDb } from '../index';

beforeAll(() => {
  if (!connectPostgres(process.env.DATABASE_URL)) throw new Error('Missing fixture DB');
});
afterAll(closePostgres);

const owner = 'owner-checkpoints';

function scope() {
  return {
    agentId: `agent-${randomUUID()}`,
    ownerOxyUserId: owner,
    conversationId: `conv-${randomUUID()}`,
  };
}

/** Keeps one turn's checkpoint; each is stamped after the one before. */
async function keep(
  where: ReturnType<typeof scope>,
  claims: Partial<ExternalCheckpoint> = {},
): Promise<string> {
  const id = randomUUID();
  await insertExternalCheckpoint(getDb(), {
    ...where,
    id,
    files: 1,
    shared: false,
    rewindable: true,
    changes: [
      {
        path: 'a.txt',
        operation: 'update',
        binary: false,
        patch: 'diff --git a/a.txt b/a.txt\n',
        additions: 1,
        deletions: 1,
      },
    ],
    ...claims,
  });
  await new Promise((resolve) => setTimeout(resolve, 5));
  return id;
}

const revert = (
  where: ReturnType<typeof scope>,
  checkpointId: string,
  answer: ExternalRevertResult | Error = { ok: true, paths: ['a.txt'] },
) => {
  const ask = vi.fn(async () => {
    if (answer instanceof Error) throw answer;
    return answer;
  });
  return revertToBefore(
    { agentId: where.agentId, ownerOxyUserId: where.ownerOxyUserId, checkpointId, locale: 'es' },
    { db: getDb(), revert: ask },
  ).then((outcome) => ({ outcome, ask }));
};

describe('checkpoints', () => {
  it('are kept once, and read by their owner alone', async () => {
    const where = scope();
    const id = await keep(where);
    await insertExternalCheckpoint(getDb(), {
      ...where,
      id,
      files: 9,
      shared: true,
      rewindable: false,
      changes: [],
    });
    const rows = await listExternalCheckpoints(getDb(), { ...where, limit: 10 });
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({ id, files: 1, shared: false, revertedAt: null });
    expect(
      await findExternalCheckpoint(getDb(), {
        agentId: where.agentId,
        ownerOxyUserId: 'somebody-else',
        id,
      }),
    ).toBeUndefined();
  });

  it('say what blocks going back before each turn', async () => {
    const where = scope();
    await keep(where);
    await keep(where, { shared: true });
    await keep(where);
    const views = await listCheckpointViews(getDb(), where);
    // Going back before the first or second takes the shared turn with it.
    expect(views.map((v) => v.blocked)).toEqual(['shared_checkout', 'shared_checkout', null]);
    expect(views[0]?.changes[0]?.patch).toContain('diff --git');
  });
});

describe('revert', () => {
  it('goes back over the turn and the later ones, marks them and tells the thread', async () => {
    const where = scope();
    await openExternalSession(getDb(), { ...where, cwd: '/home/nate/project' });
    const first = await keep(where);
    const second = await keep(where);
    const third = await keep(where);

    const { outcome, ask } = await revert(where, second);

    expect(ask).toHaveBeenCalledWith(where.agentId, {
      conversationId: where.conversationId,
      cwd: '/home/nate/project',
      checkpointIds: [second, third],
    });
    expect(outcome).toEqual({ status: 200, reverted: [second, third], paths: ['a.txt'] });
    const views = await listCheckpointViews(getDb(), where);
    expect(views.map((v) => [v.id, v.revertedAt !== null])).toEqual([
      [first, false],
      [second, true],
      [third, true],
    ]);
    const messages = await listMessages(getDb(), owner, where.conversationId);
    expect(messages).toHaveLength(1);
    expect(messages[0]?.role).toBe('assistant');
    expect(String(messages[0]?.content)).toContain('`a.txt`');
    expect(String(messages[0]?.content)).toContain('Archivos devueltos');

    expect((await revert(where, third)).outcome).toEqual({
      status: 409,
      reason: 'already_reverted',
    });
    // The next revert covers only what still stands.
    const earlier = await revert(where, first);
    expect(earlier.ask).toHaveBeenCalledWith(
      where.agentId,
      expect.objectContaining({ checkpointIds: [first] }),
    );
  });

  it('refuses before asking the computer when a later turn cannot be taken back', async () => {
    const where = scope();
    const first = await keep(where);
    await keep(where, { rewindable: false });
    const { outcome, ask } = await revert(where, first);
    expect(outcome).toEqual({ status: 409, reason: 'session_not_rewindable' });
    expect(ask).not.toHaveBeenCalled();
  });

  it('marks nothing when the computer refuses or cannot be reached', async () => {
    const where = scope();
    const id = await keep(where);
    expect(
      (await revert(where, id, { ok: false, reason: 'conflict', paths: ['a.txt'] })).outcome,
    ).toEqual({ status: 409, reason: 'conflict', paths: ['a.txt'] });
    expect((await revert(where, id, new Error('offline'))).outcome).toEqual({ status: 503 });
    expect((await listCheckpointViews(getDb(), where))[0]?.revertedAt).toBeNull();
    expect(await listMessages(getDb(), owner, where.conversationId)).toEqual([]);
  });

  it('knows no checkpoint of another person’s', async () => {
    const where = scope();
    const id = await keep(where);
    const { outcome } = await revert({ ...where, ownerOxyUserId: 'somebody-else' }, id);
    expect(outcome).toEqual({ status: 404 });
  });
});
