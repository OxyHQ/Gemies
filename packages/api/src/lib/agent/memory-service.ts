/**
 * What may be written to a gemie's memory of a person, and what recall gives back
 * (docs/memory-system.md). The `memory` tool and the person's own routes both come here.
 *
 * The rules, whoever the gemie:
 * - the same thing is never kept twice; a change replaces the record it changes, which is kept,
 *   marked superseded and never recalled again;
 * - an inference never replaces what the person said, and is never followed up on;
 * - a temporary record never silently replaces a lasting one;
 * - a record in a special category is written only when the person asked, and never followed up on.
 */
import {
  AGENT_MEMORY_CONTENT_MAX_CHARS,
  AGENT_MEMORY_DEFAULT_IMPORTANCE,
  AGENT_MEMORY_FOLLOW_UP_MAX_AHEAD_MS,
  AGENT_MEMORY_INFERRED_CONFIDENCE,
  AGENT_MEMORY_MAX_ACTIVE,
  CHANNEL_MEMORY_KEY_PREFIX,
  type AgentMemorySensitivity,
  type AgentMemorySource,
  type AgentMemoryType,
} from '../../domain/agent-memory.js';
import type { ApiDatabase, Executor } from '../../db/index.js';
import {
  insertAgentMemory,
  listAgentMemories,
  listValidAgentMemories,
  markAgentMemorySuperseded,
  touchAgentMemories,
  updateAgentMemory,
  withMemoryLock,
  type AgentMemoryPatch,
  type AgentMemoryRow,
  type MemoryScope,
} from '../../db/agents/agentMemoryRepository.js';
import { classifyPhoneVisibility } from '../../domain/phone-access.js';
import { redactSecrets } from './secret-scanner.js';
import { defaultValidUntil, memoryRelation, rankMemories } from './memory-records.js';
import { postgresTextRelevance, type MemoryRelevance } from './memory-relevance.js';

/** A write the rules do not allow. The message says why, to whoever asked. */
export class MemoryRefusal extends Error {}

export interface MemoryWriter extends MemoryScope {
  readonly actorOxyAccountId: string;
  /** Set for a shared channel's memory, which goes when the channel is unbound. */
  readonly channelBindingId?: string;
}

export interface MemoryWriteContext {
  readonly now: Date;
  /** The person is in this turn; without them nothing they said is changed. */
  readonly attended: boolean;
  /** The person asked, in this very turn, for this to be remembered. */
  readonly explicitRequest: boolean;
  /** When the writing turn read the memory: a record the person corrected since is theirs. */
  readonly readAt: Date;
  /** Runs inside the write's lock, to refuse it on what changed meanwhile. */
  readonly guard?: (tx: Executor) => Promise<void>;
}

export interface MemoryDraft {
  readonly content: string;
  readonly type: AgentMemoryType;
  readonly source: AgentMemorySource;
  /** `null`: in no special category. */
  readonly sensitivity: AgentMemorySensitivity | null;
  readonly importance?: number;
  readonly confidence?: number;
  readonly validUntil?: Date;
  readonly followUpAt?: Date;
}

export type SaveOutcome =
  | { readonly outcome: 'saved'; readonly memory: AgentMemoryRow }
  | {
      readonly outcome: 'superseded';
      readonly memory: AgentMemoryRow;
      readonly replaced: AgentMemoryRow;
    }
  | { readonly outcome: 'kept'; readonly memory: AgentMemoryRow }
  /** Nothing was saved: these may say the same or the opposite, and the writer has to say. */
  | { readonly outcome: 'related'; readonly related: readonly AgentMemoryRow[] };

const confidenceOf = (source: AgentMemorySource, stated?: number) =>
  stated ?? (source === 'user_stated' ? 1 : AGENT_MEMORY_INFERRED_CONFIDENCE);

function cleanContent(content: string): string {
  const clean = redactSecrets(content.trim()).redacted;
  if (!clean) throw new MemoryRefusal('A memory needs its content.');
  if (clean.length > AGENT_MEMORY_CONTENT_MAX_CHARS) {
    throw new MemoryRefusal(
      `One memory holds up to ${AGENT_MEMORY_CONTENT_MAX_CHARS} characters. Save one thing per memory.`,
    );
  }
  return clean;
}

/** Why a record may not carry this follow-up, or null when it may. */
function followUpRefusal(
  record: {
    source: AgentMemorySource;
    sensitivity: AgentMemorySensitivity | null;
    oxyUserId: string;
    validUntil: Date | null;
  },
  followUpAt: Date,
  now: Date,
): string | null {
  if (record.sensitivity) return 'A sensitive memory is never followed up on.';
  if (record.source === 'inferred') return 'Only what the person said can be followed up on.';
  if (record.oxyUserId.startsWith(CHANNEL_MEMORY_KEY_PREFIX)) {
    return 'A shared channel’s memory cannot be followed up on.';
  }
  const ahead = followUpAt.getTime() - now.getTime();
  if (ahead <= 0) return 'The follow-up has to be in the future.';
  if (ahead > AGENT_MEMORY_FOLLOW_UP_MAX_AHEAD_MS) return 'The follow-up is too far ahead.';
  // An ended memory is not followed up on, so such a follow-up would silently never happen.
  if (record.validUntil && followUpAt >= record.validUntil) {
    return 'The follow-up has to come before the memory ends (validUntil).';
  }
  return null;
}

function assertFollowUp(...args: Parameters<typeof followUpRefusal>): void {
  const refusal = followUpRefusal(...args);
  if (refusal) throw new MemoryRefusal(refusal);
}

function assertConsent(
  sensitivity: AgentMemorySensitivity | null,
  context: MemoryWriteContext,
  scope: MemoryScope,
) {
  if (sensitivity && scope.oxyUserId.startsWith(CHANNEL_MEMORY_KEY_PREFIX)) {
    throw new MemoryRefusal('A shared channel’s memory never holds special-category information.');
  }
  if (sensitivity && !context.explicitRequest) {
    throw new MemoryRefusal(
      `That is ${sensitivity} information. It is only remembered when the person asks you to in a written message; nothing was saved.`,
    );
  }
}

function assertValidity(validUntil: Date | null, now: Date) {
  if (validUntil && validUntil <= now) {
    throw new MemoryRefusal('validUntil has to be in the future.');
  }
}

/** Why `next` may not take `kept`'s place, or null when it may. */
function replaceRefusal(
  kept: AgentMemoryRow,
  next: { source: AgentMemorySource; type: AgentMemoryType },
  context: MemoryWriteContext,
): string | null {
  if (kept.personEditedAt && kept.personEditedAt > context.readAt) {
    return 'The person just corrected that memory. Recall it again before changing it.';
  }
  if (next.source === 'inferred' && kept.source === 'user_stated') {
    return 'An inference cannot replace what the person said. Ask them first.';
  }
  if (next.type === 'short_term' && kept.type !== 'short_term') {
    return 'A short-term memory cannot replace a lasting one. Save it beside it.';
  }
  return null;
}

async function assertRoom(tx: Executor, scope: MemoryScope, now: Date) {
  if ((await listValidAgentMemories(tx, scope, now)).length >= AGENT_MEMORY_MAX_ACTIVE) {
    throw new MemoryRefusal(
      'The memory is full. Forget or merge some memories before saving more.',
    );
  }
}

/** The record that takes `replaced`'s place, written and the old one marked. */
async function supersede(
  tx: Executor,
  writer: MemoryWriter,
  replaced: AgentMemoryRow,
  record: Omit<Parameters<typeof insertAgentMemory>[1], 'agentId' | 'oxyUserId' | 'supersedesId'>,
  now: Date,
): Promise<AgentMemoryRow> {
  await markAgentMemorySuperseded(tx, replaced.id, now);
  return insertAgentMemory(tx, {
    ...record,
    agentId: writer.agentId,
    oxyUserId: writer.oxyUserId,
    supersedesId: replaced.id,
    // What its owner said may be said of it on a phone line carries over to the version that replaces it.
    phoneVisibility: replaced.phoneVisibility,
    // Forgetting any version forgets the file the first one was migrated from.
    sourceDocumentId: replaced.sourceDocumentId,
  });
}

export async function saveMemory(
  db: ApiDatabase,
  writer: MemoryWriter,
  draft: MemoryDraft,
  context: MemoryWriteContext,
  /** `supersedes`: the id this replaces. `distinct`: both it and the related ones are true. */
  options: { readonly supersedes?: string; readonly distinct?: boolean } = {},
): Promise<SaveOutcome> {
  const { now } = context;
  const content = cleanContent(draft.content);
  const validUntil = draft.validUntil ?? defaultValidUntil(draft.type, now);
  assertValidity(validUntil, now);

  const recordFor = (sensitivity: AgentMemorySensitivity | null) => {
    assertConsent(sensitivity, context, writer);
    if (draft.followUpAt) {
      assertFollowUp(
        { source: draft.source, sensitivity, oxyUserId: writer.oxyUserId, validUntil },
        draft.followUpAt,
        now,
      );
    }
    return {
      actorOxyAccountId: writer.actorOxyAccountId,
      type: draft.type,
      content,
      importance: draft.importance ?? AGENT_MEMORY_DEFAULT_IMPORTANCE,
      source: draft.source,
      confidence: confidenceOf(draft.source, draft.confidence),
      sensitivity,
      validUntil,
      followUpAt: draft.followUpAt ?? null,
    };
  };

  /** The same thing said again: its end moves forward and a better source or weight is kept. */
  const restate = async (tx: Executor, same: AgentMemoryRow): Promise<AgentMemoryRow> => {
    const sensitivity = same.sensitivity ?? draft.sensitivity;
    const confirmed = draft.source === 'user_stated' && same.source === 'inferred';
    const source = confirmed ? draft.source : same.source;
    const renewed =
      same.validUntil === null
        ? null
        : (draft.validUntil ??
          (draft.type === same.type ? defaultValidUntil(same.type, now) : null) ??
          same.validUntil);
    if (draft.followUpAt) {
      assertFollowUp(
        { source, sensitivity, oxyUserId: writer.oxyUserId, validUntil: renewed },
        draft.followUpAt,
        now,
      );
    }
    const updated = await updateAgentMemory(tx, writer, same.id, {
      sensitivity,
      source,
      confidence: confirmed ? confidenceOf(source, draft.confidence) : same.confidence,
      importance: Math.max(same.importance, draft.importance ?? same.importance),
      validUntil: renewed,
      ...(draft.followUpAt ? { followUpAt: draft.followUpAt, followedUpAt: null } : {}),
      ...(sensitivity ? { followUpAt: null } : {}),
    });
    return updated ?? same;
  };

  return withMemoryLock(db, writer, async (tx): Promise<SaveOutcome> => {
    await context.guard?.(tx);
    const kept = await listAgentMemories(tx, writer);
    const replace = async (replaced: AgentMemoryRow): Promise<SaveOutcome> => ({
      outcome: 'superseded',
      replaced,
      // A new version of a sensitive record stays sensitive.
      memory: await supersede(
        tx,
        writer,
        replaced,
        recordFor(draft.sensitivity ?? replaced.sensitivity),
        now,
      ),
    });

    if (options.supersedes) {
      const target = kept.find((row) => row.id === options.supersedes);
      if (!target) {
        throw new MemoryRefusal(
          'That memory does not exist or was already replaced. Recall first.',
        );
      }
      const refusal = replaceRefusal(target, draft, context);
      if (refusal) throw new MemoryRefusal(refusal);
      return replace(target);
    }

    const current = kept.filter((row) => !row.validUntil || row.validUntil > now);
    const relations = current.flatMap((row) => {
      const relation = memoryRelation(content, row.content);
      return relation ? [{ row, relation }] : [];
    });

    const same = relations.find(({ relation }) => relation === 'duplicate')?.row;
    if (same) {
      assertConsent(draft.sensitivity, context, writer);
      // Concluding again what the person said changes nothing about it.
      if (draft.source === 'inferred' && same.source === 'user_stated') {
        return { outcome: 'kept', memory: same };
      }
      const lasting = same.validUntil === null;
      // Said again as another kind of memory: the new kind replaces the old, where it may.
      if (
        draft.type !== same.type &&
        !(validUntil && lasting) &&
        !replaceRefusal(same, draft, context)
      ) {
        return replace(same);
      }
      return { outcome: 'kept', memory: await restate(tx, same) };
    }

    // A sensitive record is not shown back for something that is not itself sensitive.
    const visible = relations.filter(({ row }) => !row.sensitivity || draft.sensitivity);
    const refinement = visible.find(
      ({ row, relation }) =>
        relation === 'refinement' &&
        !replaceRefusal(row, draft, context) &&
        !(validUntil && !row.validUntil),
    );
    if (refinement && !options.distinct) return replace(refinement.row);

    if (visible.length > 0 && !options.distinct) {
      return { outcome: 'related', related: visible.slice(0, 5).map(({ row }) => row) };
    }

    const record = recordFor(draft.sensitivity);
    await assertRoom(tx, writer, now);
    return {
      outcome: 'saved',
      memory: await insertAgentMemory(tx, {
        ...record,
        agentId: writer.agentId,
        oxyUserId: writer.oxyUserId,
        // Conservative until its owner says otherwise (`domain/phone-access.ts`).
        phoneVisibility: classifyPhoneVisibility({
          content: record.content,
          type: record.type,
          sensitivity: record.sensitivity ?? null,
        }),
      }),
    };
  });
}

export interface MemoryChange {
  readonly content?: string;
  readonly type?: AgentMemoryType;
  /** Who the new content comes from; required with `content`. */
  readonly source?: AgentMemorySource;
  readonly sensitivity?: AgentMemorySensitivity | null;
  readonly importance?: number;
  readonly confidence?: number;
  readonly validUntil?: Date;
  /** `null` cancels the follow-up. */
  readonly followUpAt?: Date | null;
}

/** The validity a record has after its type or validity is changed. */
function validityAfter(
  kept: AgentMemoryRow,
  change: { type?: AgentMemoryType; validUntil?: Date | null },
  now: Date,
): Date | null {
  const type = change.type ?? kept.type;
  const until =
    change.validUntil !== undefined
      ? change.validUntil
      : type === kept.type
        ? kept.validUntil
        : defaultValidUntil(type, now);
  return until ?? (type === 'short_term' ? defaultValidUntil(type, now) : null);
}

/**
 * The gemie changing a record. New content supersedes it with a new record; anything else
 * (importance, validity, follow-up) is set on it.
 */
export async function reviseMemory(
  db: ApiDatabase,
  writer: MemoryWriter,
  id: string,
  change: MemoryChange,
  context: MemoryWriteContext,
): Promise<AgentMemoryRow> {
  const { now } = context;
  const content = change.content === undefined ? undefined : cleanContent(change.content);
  if (change.validUntil) assertValidity(change.validUntil, now);

  return withMemoryLock(db, writer, async (tx) => {
    await context.guard?.(tx);
    const kept = (await listAgentMemories(tx, writer)).find((row) => row.id === id);
    if (!kept) {
      throw new MemoryRefusal('That memory does not exist or was already replaced. Recall first.');
    }
    const rewritten = content !== undefined && content !== kept.content;
    if (rewritten && !change.source) {
      throw new MemoryRefusal('Say whether the new content is user_stated or inferred.');
    }
    const type = change.type ?? kept.type;
    const source = rewritten ? (change.source as AgentMemorySource) : kept.source;
    const sensitivity = change.sensitivity ?? kept.sensitivity;
    assertConsent(sensitivity, context, writer);
    if (kept.personEditedAt && kept.personEditedAt > context.readAt) {
      throw new MemoryRefusal(
        'The person just corrected that memory. Recall it again before changing it.',
      );
    }
    if (!context.attended && kept.source === 'user_stated') {
      throw new MemoryRefusal(
        'The person is not in this turn, so what they said stays as it is. Save what you found beside it.',
      );
    }
    const followable = source === 'user_stated' && !sensitivity;
    const followUpAt = !followable
      ? null
      : change.followUpAt !== undefined
        ? change.followUpAt
        : kept.followUpAt;
    const changedValidity = validityAfter(kept, change, now);
    // New content on an ended record starts a new period rather than one already over.
    const validUntil =
      rewritten && changedValidity && changedValidity <= now
        ? defaultValidUntil(type, now)
        : changedValidity;
    if (change.followUpAt) {
      assertFollowUp(
        { source, sensitivity, oxyUserId: writer.oxyUserId, validUntil },
        change.followUpAt,
        now,
      );
    }
    const fields = {
      type,
      sensitivity,
      importance: change.importance ?? kept.importance,
      validUntil,
      followUpAt,
      followedUpAt: change.followUpAt ? null : kept.followedUpAt,
      actorOxyAccountId: writer.actorOxyAccountId,
    };

    if (!rewritten) {
      const updated = await updateAgentMemory(tx, writer, id, {
        ...fields,
        confidence: change.confidence ?? kept.confidence,
      });
      return updated ?? kept;
    }
    const refusal = replaceRefusal(kept, { source, type }, context);
    if (refusal) throw new MemoryRefusal(refusal);
    return supersede(
      tx,
      writer,
      kept,
      { ...fields, content, source, confidence: confidenceOf(source, change.confidence) },
      now,
    );
  });
}

export interface PersonMemoryEdit {
  readonly content?: string;
  readonly type?: AgentMemoryType;
  readonly importance?: number;
  readonly validUntil?: Date | null;
  readonly followUpAt?: Date | null;
  readonly sensitivity?: AgentMemorySensitivity | null;
}

/**
 * The person correcting their own record, in place: a correction is not history worth keeping.
 * What they wrote is theirs (`user_stated`), and a turn that read the old one may not replace it.
 * Returns undefined when there is no such current record.
 */
export async function editMemoryAsPerson(
  db: ApiDatabase,
  writer: MemoryWriter,
  id: string,
  edit: PersonMemoryEdit,
  now: Date,
): Promise<AgentMemoryRow | undefined> {
  const content = edit.content === undefined ? undefined : cleanContent(edit.content);
  if (edit.validUntil) assertValidity(edit.validUntil, now);

  return withMemoryLock(db, writer, async (tx) => {
    const kept = (await listAgentMemories(tx, writer)).find((row) => row.id === id);
    if (!kept) return undefined;
    const rewritten = content !== undefined && content !== kept.content;
    const source = rewritten ? 'user_stated' : kept.source;
    const sensitivity = edit.sensitivity !== undefined ? edit.sensitivity : kept.sensitivity;
    const validUntil = validityAfter(kept, edit, now);
    if (edit.followUpAt) {
      assertFollowUp(
        { source, sensitivity, oxyUserId: writer.oxyUserId, validUntil },
        edit.followUpAt,
        now,
      );
    }
    const patch: AgentMemoryPatch = {
      ...(rewritten ? { content, source, confidence: 1 } : {}),
      type: edit.type ?? kept.type,
      importance: edit.importance ?? kept.importance,
      sensitivity,
      validUntil,
      ...(edit.followUpAt !== undefined ? { followUpAt: edit.followUpAt, followedUpAt: null } : {}),
      ...(sensitivity ? { followUpAt: null } : {}),
      actorOxyAccountId: writer.actorOxyAccountId,
      personEditedAt: now,
    };
    return updateAgentMemory(tx, writer, id, patch);
  });
}

export interface RecallInput {
  readonly query?: string;
  readonly types?: readonly AgentMemoryType[];
  /** Special categories are left out unless the person asks about them. */
  readonly includeSensitive?: boolean;
  readonly limit?: number;
}

const RECALL_LIMIT = 20;

export interface Recall {
  /** Best first. */
  readonly memories: readonly AgentMemoryRow[];
  /** How many of them the query matched; they come first. */
  readonly matched: number;
}

/**
 * The records that are true now, ranked. What the query found (or, without one, everything
 * returned) counts as used, which keeps it from fading in later rankings.
 */
export async function recallMemories(
  db: ApiDatabase,
  scope: MemoryScope,
  input: RecallInput,
  now: Date,
  relevance: MemoryRelevance = postgresTextRelevance,
): Promise<Recall> {
  const rows = (await listValidAgentMemories(db, scope, now)).filter(
    (row) =>
      (input.includeSensitive || !row.sensitivity) &&
      (!input.types?.length || input.types.includes(row.type)),
  );
  const query = input.query?.trim();
  const scores = query ? await relevance.score(db, scope, query) : new Map<string, number>();
  const memories = rankMemories(rows, scores, now).slice(0, input.limit ?? RECALL_LIMIT);
  const used = query ? memories.filter((row) => scores.has(row.id)) : memories;
  await touchAgentMemories(
    db,
    used.map((row) => row.id),
    now,
  );
  return { memories, matched: query ? used.length : memories.length };
}
