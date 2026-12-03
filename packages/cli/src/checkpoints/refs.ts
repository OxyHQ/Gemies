/**
 * The hidden refs checkpoints live under, and what the second snapshot's message records. They are
 * no branch and no tag, so an ordinary `git push` leaves them on this computer.
 */
import { createHash } from 'node:crypto';
import { type Checkout, git } from './git.js';

const PREFIX = 'refs/gemies/checkpoints';
/** How long a checkpoint's refs are kept: as long as Gemies keeps its record. */
export const CHECKPOINT_RETENTION_MS = 30 * 24 * 60 * 60 * 1000;

const component = (value: string): string =>
  /^[A-Za-z0-9_-]{1,80}$/.test(value)
    ? value
    : createHash('sha256').update(value).digest('hex').slice(0, 40);

export function checkpointRef(
  agentId: string,
  id: string,
  name: 'before' | 'after' | 'replaced',
): string {
  return `${PREFIX}/${component(agentId)}/${component(id)}/${name}`;
}

export interface CheckpointTrailers {
  readonly conversationId: string;
  /** The branch the turn started on; empty with a detached HEAD. */
  readonly branch: string;
  readonly shared: boolean;
  readonly rewindable: boolean;
}

export function formatTrailers(trailers: CheckpointTrailers): string {
  return [
    `Gemies-Conversation: ${trailers.conversationId.replace(/\s/g, '')}`,
    `Gemies-Branch: ${trailers.branch}`,
    `Gemies-Shared: ${trailers.shared ? 'yes' : 'no'}`,
    `Gemies-Rewindable: ${trailers.rewindable ? 'yes' : 'no'}`,
  ].join('\n');
}

export function parseTrailers(message: string): CheckpointTrailers {
  const value = (key: string) =>
    new RegExp(`^Gemies-${key}: ?(.*)$`, 'm').exec(message)?.[1]?.trim() ?? '';
  return {
    conversationId: value('Conversation'),
    branch: value('Branch'),
    // Anything but a clear no is the unsafe answer.
    shared: value('Shared') !== 'no',
    rewindable: value('Rewindable') === 'yes',
  };
}

export async function pruneCheckpoints(
  checkout: Checkout,
  agentId: string,
  now: number = Date.now(),
): Promise<void> {
  const listed = await git(checkout.cwd, [
    'for-each-ref',
    '--format=%(refname) %(committerdate:unix)',
    `${PREFIX}/${component(agentId)}/`,
  ]);
  const expired = listed.split('\n').flatMap((line) => {
    const [ref, at] = line.split(' ');
    return ref && Number(at) * 1000 < now - CHECKPOINT_RETENTION_MS ? [`delete ${ref}\n`] : [];
  });
  if (expired.length > 0) {
    await git(checkout.cwd, ['update-ref', '--stdin'], { stdin: expired.join('') });
  }
}
