/**
 * A gemie coming back to what the person told it: when a memory's `follow_up_at` is due, the
 * gemie writes to offer help ("need anything for your studies?").
 *
 * It is a `check_in` (`agent-outreach.ts`), the gemie's own initiative, so it spends the same
 * budget and stops the same way: a few a day per person and gemie, none while the last ones are
 * unanswered. Only what the person said themselves, never anything in a special category
 * (`listDueMemoryFollowUps`).
 *
 * The job runs hourly on the elected leader, so a follow-up lands within an hour of its time.
 * A memory is followed up once. One that cannot be delivered is tried again until it is
 * {@link GIVE_UP_AFTER_MS} late, then dropped: offering help about last week is noise.
 */
import { getDb } from '../../db/index.js';
import { findAgentById } from '../../db/agents/agentRepository.js';
import { readGemieGrants } from '../../domain/capability-grants.js';
import {
  findDueMemoryFollowUp,
  listDueMemoryFollowUps,
  recordMemoryFollowUp,
  type AgentMemoryRow,
} from '../../db/agents/agentMemoryRepository.js';
import { agentOpensOn } from '../agent-availability.js';
import { agentPromptName, attachAgentIdentity } from '../agent-identity.js';
import { generateTextViaKaana } from '../inference/kaana-text.js';
import { log } from '../logger.js';
import { memoryDataBlock } from '../memory/memory-prompt.js';
import { isTriggerLeader } from '../trigger-engine.js';
import { agentCheckInRefusal, postAgentMessage } from './agent-outreach.js';

const INTERVAL_MS = 60 * 60 * 1000;
const BATCH = 50;
const GIVE_UP_AFTER_MS = 3 * 24 * 60 * 60 * 1000;
const MAX_OUTPUT_TOKENS = 300;

export function followUpPrompt(input: {
  readonly name: string;
  readonly description: string;
  readonly memory: string;
  readonly saidOn: Date;
  readonly now: Date;
}): string {
  return [
    `You are ${input.name}${input.description ? `: ${input.description}` : ''}.`,
    `Today is ${input.now.toISOString().slice(0, 10)}. On ${input.saidOn.toISOString().slice(0, 10)} the person told you something, and it is now time to check in with them about it.`,
    'Write the message you send them: one or two short, warm sentences that offer concrete help with it. Write in the language of the memory. Assume nothing it does not say, and do not mention that you keep notes or reminders. Answer with the message only.',
    memoryDataBlock('What they told you', input.memory),
  ].join('\n');
}

export type FollowUpWriter = (input: {
  readonly oxyUserId: string;
  readonly prompt: string;
}) => Promise<string | null>;

const writeViaKaana: FollowUpWriter = ({ oxyUserId, prompt }) =>
  generateTextViaKaana({
    prompt,
    surface: 'background',
    maxOutputTokens: MAX_OUTPUT_TOKENS,
    oxyUserId,
  });

/** `settled`: over, delivered or not. `attempted`: try again later. */
async function followUp(
  row: AgentMemoryRow,
  now: Date,
  write: FollowUpWriter,
): Promise<'settled' | 'attempted'> {
  const db = getDb();
  const found = await findAgentById(db, row.agentId);
  // A gemie that was paused for good, or lost its memory, has nothing to come back about.
  if (
    found?.status !== 'active' ||
    found.memoryStore !== 'gemie' ||
    !readGemieGrants(found).allows('memory')
  ) {
    return 'settled';
  }
  const reach = await agentOpensOn(found, null);
  if (reach === 'identity_unavailable') return 'attempted';
  if (reach === 'out_of_reach') return 'settled';
  // Asked before anything is spent writing a message that could not be posted.
  if (await agentCheckInRefusal(row.oxyUserId, row.agentId)) return 'attempted';

  const agent = await attachAgentIdentity(found);
  const message = await write({
    oxyUserId: row.oxyUserId,
    prompt: followUpPrompt({
      name: agentPromptName(agent),
      description: agent.description ?? '',
      memory: row.content,
      saidOn: row.createdAt,
      now,
    }),
  });
  if (!message) throw new Error('Empty follow-up message');

  // The person may have corrected or forgotten it while the message was being written.
  const current = await findDueMemoryFollowUp(db, row.id, now);
  if (!current || current.content !== row.content) return 'attempted';

  const outcome = await postAgentMessage({
    oxyUserId: row.oxyUserId,
    agentId: row.agentId,
    content: message,
    kind: 'check_in',
    idempotencyKey: `memory-follow-up:${row.id}:${row.followUpAt?.toISOString()}`,
  });
  if (outcome.posted) return 'settled';
  return outcome.reason === 'daily_limit' || outcome.reason === 'unanswered'
    ? 'attempted'
    : 'settled';
}

/** One pass over what is due. At most one message per person and gemie each time. */
export async function runMemoryFollowUps(
  now = new Date(),
  write: FollowUpWriter = writeViaKaana,
): Promise<void> {
  const db = getDb();
  const handled = new Set<string>();
  for (const row of await listDueMemoryFollowUps(db, now, BATCH)) {
    const late = now.getTime() - (row.followUpAt?.getTime() ?? 0);
    if (late > GIVE_UP_AFTER_MS) {
      await recordMemoryFollowUp(db, row.id, 'settled', now);
      continue;
    }
    const pair = `${row.agentId}:${row.oxyUserId}`;
    if (handled.has(pair)) continue;
    handled.add(pair);
    try {
      await recordMemoryFollowUp(db, row.id, await followUp(row, now, write), now);
    } catch (err: unknown) {
      log.agents.warn({ err, agentId: row.agentId, memoryId: row.id }, 'Memory follow-up failed');
      await recordMemoryFollowUp(db, row.id, 'attempted', now);
    }
  }
}

let timer: ReturnType<typeof setInterval> | null = null;
let running: Promise<void> | null = null;

function tick(isLeader: () => boolean): void {
  if (running || !isLeader()) return;
  running = runMemoryFollowUps()
    .catch((err: unknown) => log.agents.error({ err }, 'Memory follow-up pass failed'))
    .finally(() => {
      running = null;
    });
}

/**
 * Leadership is asked at every tick, as the expiry sweeper does: it moves while the process runs.
 */
export function startMemoryFollowUps(isLeader: () => boolean = isTriggerLeader): void {
  if (timer) return;
  timer = setInterval(() => tick(isLeader), INTERVAL_MS);
  timer.unref?.();
}

export async function stopMemoryFollowUps(): Promise<void> {
  if (timer) clearInterval(timer);
  timer = null;
  await running;
}
