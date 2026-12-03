/**
 * What the conversation reads of an external agent's checkpoints, and the revert it asks for
 * (ADR 0052). The folder is on the person's computer: Gemies decides which turns a revert covers
 * and whether it may be asked at all, and the daemon decides whether it can be done.
 */
import { randomUUID } from 'node:crypto';
import type { ApiDatabase } from '../../db/index.js';
import { findExternalSession } from '../../db/agents/externalAgentRepository.js';
import {
  type ExternalCheckpointRow,
  findExternalCheckpoint,
  listExternalCheckpoints,
  listStandingExternalCheckpoints,
  markExternalCheckpointsReverted,
} from '../../db/agents/externalCheckpointRepository.js';
import { AGENT_OUTREACH_MESSAGE_ID_PREFIX } from '../../domain/conversation.js';
import {
  EXTERNAL_CHECKPOINTS_LISTED_MAX,
  EXTERNAL_CHECKPOINTS_PATCH_MAX_CHARS,
  type ExternalFileChange,
  type ExternalRevertRefusal,
  type ExternalRevertRequest,
  type ExternalRevertResult,
} from '../../domain/external-agent.js';
import { appendConversationMessages } from '../conversation-saver.js';
import { log } from '../logger.js';
import type { InviteLocale } from './invite-prompt.js';

export interface CheckpointView {
  readonly id: string;
  readonly createdAt: string;
  readonly revertedAt: string | null;
  readonly files: number;
  readonly changes: readonly ExternalFileChange[];
  /** Why going back to before this turn is refused; null when it can be asked. */
  readonly blocked: ExternalRevertRefusal | null;
}

/** Why these turns cannot be reverted, from what their daemon said as it took them. */
function refusalOf(turns: readonly ExternalCheckpointRow[]): ExternalRevertRefusal | null {
  if (turns.some((turn) => !turn.rewindable)) return 'session_not_rewindable';
  if (turns.some((turn) => turn.shared)) return 'shared_checkout';
  return null;
}

/** The turns of a list newest first keep their patches, until the list's budget is spent. */
function withinBudget(rows: readonly ExternalCheckpointRow[]): ExternalFileChange[][] {
  let left = EXTERNAL_CHECKPOINTS_PATCH_MAX_CHARS;
  const out: ExternalFileChange[][] = rows.map(() => []);
  for (let index = rows.length - 1; index >= 0; index--) {
    out[index] = (rows[index] as ExternalCheckpointRow).changes.map((change) => {
      if (change.patch === undefined) return change;
      if (change.patch.length <= left) {
        left -= change.patch.length;
        return change;
      }
      const { patch: _dropped, ...stats } = change;
      return { ...stats, truncated: true };
    });
  }
  return out;
}

/** A conversation's checkpoints, oldest first. */
export async function listCheckpointViews(
  db: ApiDatabase,
  scope: { agentId: string; ownerOxyUserId: string; conversationId: string },
): Promise<CheckpointView[]> {
  const rows = await listExternalCheckpoints(db, {
    ...scope,
    limit: EXTERNAL_CHECKPOINTS_LISTED_MAX,
  });
  const changes = withinBudget(rows);
  return rows.map((row, index) => ({
    id: row.id,
    createdAt: row.createdAt.toISOString(),
    revertedAt: row.revertedAt?.toISOString() ?? null,
    files: row.files,
    changes: changes[index] ?? [],
    // Going back before this turn takes every later one with it.
    blocked: row.revertedAt ? null : refusalOf(rows.slice(index).filter((r) => !r.revertedAt)),
  }));
}

/** The most file names the revert's note spells out. */
const NOTE_FILES_MAX = 20;

/**
 * What the thread is told after a revert, in the person's language. The agent reads it too: its CLI
 * starts a new session, with the conversation as Gemies tells it.
 */
export function revertNote(paths: readonly string[], locale: InviteLocale): string {
  const named = paths.slice(0, NOTE_FILES_MAX).map((path) => `- \`${path.replaceAll('`', "'")}\``);
  const more = paths.length - named.length;
  if (locale === 'es') {
    return [
      `Archivos devueltos a como estaban antes de un turno anterior (${paths.length}):`,
      ...named,
      ...(more > 0 ? [`- y ${more} más`] : []),
      '',
      'Lo que cambiaron ese turno y los siguientes ya no está en la carpeta.',
    ].join('\n');
  }
  return [
    `Files put back to how they were before an earlier turn (${paths.length}):`,
    ...named,
    ...(more > 0 ? [`- and ${more} more`] : []),
    '',
    'What that turn and the later ones changed is no longer in the folder.',
  ].join('\n');
}

export type RevertOutcome =
  | { status: 200; reverted: string[]; paths: readonly string[] }
  | { status: 404 }
  | { status: 409; reason: ExternalRevertRefusal | 'already_reverted'; paths?: readonly string[] }
  | { status: 503 };

export async function revertToBefore(
  input: {
    agentId: string;
    ownerOxyUserId: string;
    checkpointId: string;
    locale: InviteLocale;
  },
  deps: {
    db: ApiDatabase;
    revert: (agentId: string, request: ExternalRevertRequest) => Promise<ExternalRevertResult>;
  },
): Promise<RevertOutcome> {
  const { agentId, ownerOxyUserId, checkpointId } = input;
  const { db } = deps;
  const target = await findExternalCheckpoint(db, { agentId, ownerOxyUserId, id: checkpointId });
  if (!target) return { status: 404 };
  if (target.revertedAt) return { status: 409, reason: 'already_reverted' };

  const scope = { agentId, ownerOxyUserId, conversationId: target.conversationId };
  const standing = await listStandingExternalCheckpoints(db, scope);
  const from = standing.findIndex((turn) => turn.id === checkpointId);
  if (from < 0) return { status: 409, reason: 'already_reverted' };
  const turns = standing.slice(from);
  // Refused before the computer is asked to touch anything.
  const refusal = refusalOf(turns);
  if (refusal) return { status: 409, reason: refusal };

  const session = await findExternalSession(db, {
    conversationId: target.conversationId,
    agentId,
  });
  let result: ExternalRevertResult;
  try {
    result = await deps.revert(agentId, {
      conversationId: target.conversationId,
      ...(session ? { cwd: session.cwd } : {}),
      checkpointIds: turns.map((turn) => turn.id),
    });
  } catch (err: unknown) {
    log.general.warn({ err, agentId }, 'An external agent could not be asked to revert');
    return { status: 503 };
  }
  if (!result.ok) {
    return {
      status: 409,
      reason: result.reason,
      ...(result.paths ? { paths: result.paths } : {}),
    };
  }

  const ids = turns.map((turn) => turn.id);
  await markExternalCheckpointsReverted(db, { ...scope, ids, at: new Date() });
  if (result.paths.length > 0) {
    // The files are back whatever happens to the note, so a failure to write it is only logged.
    await appendConversationMessages({
      userId: ownerOxyUserId,
      conversationId: target.conversationId,
      agentId,
      titleOnInsert: 'Revert',
      messages: [
        {
          // Marked as written without the client, so a client that has not seen it keeps it.
          id: `${AGENT_OUTREACH_MESSAGE_ID_PREFIX}${randomUUID()}`,
          role: 'assistant',
          content: revertNote(result.paths, input.locale),
        },
      ],
    }).catch((err: unknown) =>
      log.general.error({ err, agentId }, 'Could not tell the thread about a revert'),
    );
  }
  return { status: 200, reverted: ids, paths: result.paths };
}
