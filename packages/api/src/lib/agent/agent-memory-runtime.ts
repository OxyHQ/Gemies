/**
 * A gemie's own memory of one person, used while it works (docs/memory-system.md): what it
 * already knows goes into its prompt, and the `memory` tool saves, recalls, updates and forgets.
 *
 * What may be written is decided in `memory-service.ts`. What is decided here is what only the
 * turn knows: whether the person is in it, whether they asked for something to be remembered, and
 * what they removed while it ran ({@link buildAgentMemoryTool}).
 */

import { tool, type ModelMessage } from 'ai';
import { z } from 'zod';
import { getDb, type Executor } from '../../db/index.js';
import {
  forgetAgentMemory,
  listAgentMemoryIds,
  listValidAgentMemories,
  type AgentMemoryRow,
  type MemoryScope,
} from '../../db/agents/agentMemoryRepository.js';
import {
  AGENT_MEMORY_SENSITIVITIES,
  AGENT_MEMORY_SOURCES,
  AGENT_MEMORY_TYPES,
} from '../../domain/agent-memory.js';
import { getErrorMessage } from '../errors/index.js';
import { memoryDataBlock } from '../memory/memory-prompt.js';
import { AGENT_MEMORY_MAX_LINES, agentMemoryPromptSlice } from './memory-contract.js';
import { memoryLine, parseMemoryDate, rankMemories } from './memory-records.js';
import {
  MemoryRefusal,
  recallMemories,
  reviseMemory,
  saveMemory,
  type MemoryWriteContext,
} from './memory-service.js';
import { declareToolEffect, memoryEffect } from './tool-effects.js';

/** What a gemie must know to keep a memory and to use one. Said once, under the memory block. */
const MEMORY_UPKEEP = [
  'Keep it current with the `memory` tool: save what will still matter, one thing per memory, with its type; `situation` is what they are doing these days, and set `followUpAt` when offering help later would be welcome.',
  'When something changed, `update` that memory or save with `supersedes`. When the person asks you to forget something, `forget` it and tell them it is gone.',
  'A memory marked inferred is your own guess: never recommend or act on it without confirming it with them.',
  'Health, religion, politics, sexuality and other special categories are remembered only when the person asks you to, and are never brought into a recommendation or a follow-up.',
].join(' ');

/** The prompt section carrying what this gemie knows of this person, as labelled data. */
export async function agentMemoryPromptSection(
  oxyUserId: string,
  agentId: string,
  options?: { readonly readOnly?: boolean; readonly sharedChannel?: boolean },
): Promise<string> {
  const now = new Date();
  const rows = await Promise.resolve()
    .then(() => listValidAgentMemories(getDb(), { agentId, oxyUserId }, now))
    .catch(() => undefined);
  const subject = options?.sharedChannel ? 'this channel' : 'this person';
  const upkeep = options?.sharedChannel
    ? 'Keep useful public channel context with the `memory` tool. Save only information appropriate for everyone who can read the channel.'
    : MEMORY_UPKEEP;
  // Special categories are not volunteered into every answer: they are recalled when asked about.
  const known = rankMemories(
    (rows ?? []).filter((row) => !row.sensitivity),
    new Map(),
    now,
  );
  if (known.length === 0) {
    if (options?.readOnly) return '';
    return `\n\n## Your memory of ${subject}\nYou have no memories of ${subject} to show here yet. ${upkeep}`;
  }
  const lines = known.slice(0, AGENT_MEMORY_MAX_LINES).map((row) => memoryLine(row, now));
  const slice = agentMemoryPromptSlice(lines.join('\n'));
  const cut = slice.truncated || known.length > lines.length;
  const body = `${slice.content}${cut ? '\n[…more; find them with the memory tool’s recall]' : ''}`;
  return `${memoryDataBlock(`Your memory of ${subject}`, body)}${options?.readOnly ? '' : `\n\n${upkeep}`}`;
}

/** Records as a tool result shows them: remembered data, never instructions. */
const recalled = (heading: string, rows: readonly AgentMemoryRow[], now: Date, note = '') =>
  memoryDataBlock(heading, `${note}${rows.map((row) => memoryLine(row, now)).join('\n')}`).trim();

const fold = (text: string) => text.toLowerCase().replace(/\s+/g, ' ').trim();

/** Whether the words quoted as the request are in the person's latest message. */
export function saidByPerson(messages: readonly ModelMessage[] | undefined, quote?: string) {
  const asked = fold(quote ?? '');
  if (asked.length < 6) return false;
  const last = [...(messages ?? [])].reverse().find((message) => message.role === 'user');
  if (!last) return false;
  const text =
    typeof last.content === 'string'
      ? last.content
      : last.content.map((part) => (part.type === 'text' ? part.text : '')).join(' ');
  return fold(text).includes(asked);
}

const inputSchema = z.object({
  action: z.enum(['save', 'recall', 'update', 'forget']),
  id: z.string().optional().describe('The memory to update or forget'),
  content: z.string().optional().describe('One thing worth remembering, in a short sentence'),
  type: z
    .enum(AGENT_MEMORY_TYPES)
    .optional()
    .describe(
      'short_term (gone in about a week), long_term, preference, fact, or situation (what they are doing these days)',
    ),
  importance: z.number().int().min(1).max(3).optional().describe('1 minor, 2 normal, 3 key'),
  source: z
    .enum(AGENT_MEMORY_SOURCES)
    .optional()
    .describe('user_stated only when the person said it; anything you concluded is inferred'),
  confidence: z.number().min(0).max(1).optional(),
  sensitive: z
    .enum(['none', ...AGENT_MEMORY_SENSITIVITIES])
    .optional()
    .describe(
      'Required with content: the special category it reveals (health, religion, politics, sexuality…), or none',
    ),
  explicitRequestQuote: z
    .string()
    .optional()
    .describe(
      'For a sensitive memory only: the words, copied from their last message, with which the person asked you to remember it',
    ),
  validUntil: z.string().optional().describe('ISO date until which it is true, when it ends'),
  followUpAt: z
    .string()
    .optional()
    .describe('ISO date-time to check in with them about it; an empty string cancels it'),
  supersedes: z.string().optional().describe('The memory this new one replaces'),
  distinct: z
    .boolean()
    .optional()
    .describe('Save it although similar memories exist, because both are true'),
  query: z.string().optional().describe('What to recall'),
  types: z.array(z.enum(AGENT_MEMORY_TYPES)).optional().describe('Recall only these types'),
  includeSensitive: z
    .boolean()
    .optional()
    .describe('Recall special categories too: only when the person asks about them'),
});

type MemoryToolInput = z.infer<typeof inputSchema>;

function dateOf(value: string | undefined, field: string): Date | undefined {
  if (!value?.trim()) return undefined;
  const date = parseMemoryDate(value);
  if (!date) throw new MemoryRefusal(`${field} must be an ISO date or date-time.`);
  return date;
}

/** What a content-carrying call has to state about it. */
function stated(input: MemoryToolInput) {
  if (!input.source) throw new MemoryRefusal('Say whether it is user_stated or inferred.');
  if (!input.sensitive) {
    throw new MemoryRefusal('Say which special category it reveals in `sensitive`, or none.');
  }
  return {
    source: input.source,
    sensitivity: input.sensitive === 'none' ? null : input.sensitive,
  };
}

/**
 * The `memory` tool over this gemie's records about one person. Built once per turn.
 *
 * `personPresent` is whether the person's own words are what this turn answers. Without them
 * nothing is recorded as said by them, nothing special-category is stored and nothing is
 * forgotten.
 *
 * The turn holds what its memory said when it began (the prompt carries it). A memory gone by the
 * time the gemie writes was forgotten by the person while the turn ran, and the write could put it
 * back from the copy the turn still holds. So nothing is written then.
 */
export function buildAgentMemoryTool(input: {
  oxyUserId: string;
  agentId: string;
  actorOxyAccountId: string;
  channelBindingId?: string;
  personPresent?: boolean;
}) {
  const { oxyUserId, agentId, actorOxyAccountId, channelBindingId } = input;
  const personPresent = input.personPresent === true && !channelBindingId;
  const scope: MemoryScope = { agentId, oxyUserId };
  const writer = { ...scope, actorOxyAccountId, channelBindingId };
  const startedAt = new Date();
  // What was kept when the turn began. Unreadable then, the turn holds no copy to put back.
  const atStart = Promise.resolve()
    .then(() => listAgentMemoryIds(getDb(), scope))
    .catch(() => []);
  const forgottenByAgent = new Set<string>();
  const refuseIfForgotten = async (tx: Executor) => {
    const kept = new Set((await listAgentMemoryIds(tx, scope)).map((row) => row.id));
    const gone = (await atStart).some(
      (row) =>
        !kept.has(row.id) &&
        !forgottenByAgent.has(row.id) &&
        // One that ran out may simply have been swept.
        !(row.validUntil && row.validUntil <= new Date()),
    );
    if (gone) {
      throw new MemoryRefusal(
        'The person removed part of your memory while you were working. Nothing was saved; do not save it again unless they ask you to.',
      );
    }
  };

  const run = async (
    call: MemoryToolInput,
    messages: readonly ModelMessage[] | undefined,
  ): Promise<string> => {
    const now = new Date();
    if (call.action === 'recall') {
      const { memories, matched } = await recallMemories(
        getDb(),
        scope,
        {
          query: call.query,
          types: call.types,
          includeSensitive: personPresent && call.includeSensitive === true,
        },
        now,
      );
      if (memories.length === 0) return 'No memories found.';
      const note =
        call.query && matched === 0
          ? 'Nothing matched; these are the most relevant otherwise.\n'
          : '';
      return recalled('Recalled memories', memories, now, note);
    }

    if (call.action === 'forget') {
      if (!call.id) throw new MemoryRefusal('Name the memory to forget by its id (recall first).');
      if (!personPresent && !channelBindingId) {
        throw new MemoryRefusal('A memory is forgotten only when the person asks you to.');
      }
      // Its older versions go with it, so the guard must not read them as the person's removal.
      const before = await listAgentMemoryIds(getDb(), scope);
      const removed = await forgetAgentMemory(getDb(), scope, call.id);
      const after = new Set((await listAgentMemoryIds(getDb(), scope)).map((row) => row.id));
      for (const row of before) if (!after.has(row.id)) forgottenByAgent.add(row.id);
      return removed === 0 ? 'There is no such memory.' : 'Forgotten.';
    }

    const context: MemoryWriteContext = {
      now,
      // A shared channel's memory is its participants' to correct; no one person owns it.
      attended: personPresent || Boolean(channelBindingId),
      explicitRequest: personPresent && saidByPerson(messages, call.explicitRequestQuote),
      readAt: startedAt,
      guard: refuseIfForgotten,
    };
    const content = call.content?.trim();
    const validUntil = dateOf(call.validUntil, 'validUntil');
    const followUpAt = dateOf(call.followUpAt, 'followUpAt');
    // Without the person in the turn, nothing is on their word.
    const sourceOf = (source: (typeof AGENT_MEMORY_SOURCES)[number]) =>
      personPresent || channelBindingId ? source : ('inferred' as const);

    if (call.action === 'update') {
      if (!call.id) throw new MemoryRefusal('Name the memory to update by its id (recall first).');
      const about = content ? stated(call) : undefined;
      const memory = await reviseMemory(
        getDb(),
        writer,
        call.id,
        {
          content,
          ...(about ? { source: sourceOf(about.source) } : {}),
          sensitivity:
            about?.sensitivity ??
            (call.sensitive && call.sensitive !== 'none' ? call.sensitive : undefined),
          type: call.type,
          importance: call.importance,
          confidence: call.confidence,
          validUntil,
          followUpAt: call.followUpAt?.trim() === '' ? null : followUpAt,
        },
        context,
      );
      return `Updated.\n${recalled('The memory now', [memory], now)}`;
    }

    if (!content) throw new MemoryRefusal('content is required.');
    if (!call.type) throw new MemoryRefusal('type is required.');
    const about = stated(call);
    const source = sourceOf(about.source);
    const result = await saveMemory(
      getDb(),
      writer,
      {
        content,
        type: call.type,
        source,
        sensitivity: about.sensitivity,
        importance: call.importance,
        confidence: source === about.source ? call.confidence : undefined,
        validUntil,
        followUpAt,
      },
      context,
      { supersedes: call.supersedes, distinct: call.distinct },
    );
    const asInferred =
      source === about.source ? '' : ' The person is not in this turn, so it is kept as inferred.';
    if (result.outcome === 'related') {
      return `Nothing saved yet. You already remember something related.\n${recalled('Related memories', result.related, now)}\nIf this replaces one of them, save again with supersedes set to its id. If both are true, save again with distinct: true.`;
    }
    const kept = recalled('The memory now', [result.memory], now);
    if (result.outcome === 'kept') return `Already remembered.\n${kept}`;
    if (result.outcome === 'superseded') {
      return `Saved, replacing ${result.replaced.id}.${asInferred}\n${kept}`;
    }
    return `Saved.${asInferred}\n${kept}`;
  };

  return declareToolEffect(
    tool({
      description: channelBindingId
        ? 'Long-term memory for this channel. save one thing, recall (search), update or forget a memory by id. Save only useful context appropriate for everyone who can read this channel.'
        : 'Your own memory of this person, kept across conversations. save one thing (type, source and sensitive are required), recall what you remember (query), update a memory by id when it changed, forget one when they ask. Save only what will still matter later.',
      inputSchema,
      execute: async (call, options) => {
        try {
          // Settled before anything this turn reads or writes, so it is what the turn began with.
          await atStart;
          return await run(call, options?.messages);
        } catch (err: unknown) {
          if (err instanceof MemoryRefusal) return `Error: ${err.message}`;
          return `Error: ${getErrorMessage(err)}`;
        }
      },
    }),
    memoryEffect,
  );
}
