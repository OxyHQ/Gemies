/**
 * The pure half of a gemie's memory (docs/memory-system.md): when two records say the same
 * thing, how recall ranks them, how long one holds and how it reads in a prompt.
 */
import {
  AGENT_MEMORY_DEFAULT_VALIDITY_MS,
  type AgentMemoryType,
} from '../../domain/agent-memory.js';
import type { AgentMemoryRow } from '../../db/agents/agentMemoryRepository.js';

/** Words that carry no meaning of their own. Negations and prepositions of place are NOT here. */
const STOPWORDS = new Set(
  'a an and are am be been is the their they them of to my me i you your it its this that his her he she was were el la los las un una unos unas de del y o que es son su sus mi yo se lo le'.split(
    ' ',
  ),
);

/** Lower-cased words and numbers, accents kept (the full-text index keeps them too). */
function words(text: string): string[] {
  return text.toLowerCase().match(/[\p{L}\p{M}\p{N}]+/gu) ?? [];
}

function meaningfulWords(text: string): Set<string> {
  return new Set(
    words(text.normalize('NFKD').replace(/\p{M}/gu, '')).filter((word) => !STOPWORDS.has(word)),
  );
}

/** From this share of words in common, a new record is a refinement of the old one. */
const REFINEMENT_SIMILARITY = 0.85;
/** From this share of the shorter record's words, two records may be about the same thing. */
const RELATED_OVERLAP = 0.5;

export type MemoryRelation = 'duplicate' | 'refinement' | 'related';

/**
 * How a new text relates to a kept one. Only the same words, or almost, are decided here; whether
 * two merely related records contradict each other is for whoever is writing to say.
 */
export function memoryRelation(next: string, kept: string): MemoryRelation | null {
  if (words(next).join(' ') === words(kept).join(' ')) return 'duplicate';
  const a = meaningfulWords(next);
  const b = meaningfulWords(kept);
  const shared = [...a].filter((word) => b.has(word)).length;
  if (shared === 0) return null;
  if (shared / (a.size + b.size - shared) >= REFINEMENT_SIMILARITY) return 'refinement';
  return shared / Math.min(a.size, b.size) >= RELATED_OVERLAP ? 'related' : null;
}

/**
 * A `to_tsquery` expression for a recall query: any of its words, by a prefix of the long ones, so
 * "studies" finds "studying" without a stemmer for any particular language. Null: nothing to
 * search for. Only letters and digits reach the expression.
 */
export function memorySearchQuery(query: string): string | null {
  const terms = [...new Set(words(query))]
    .filter((word) => word.length > 1 && !STOPWORDS.has(word))
    .slice(0, 20)
    .map((word) => `${word.length > 4 ? word.slice(0, Math.max(4, word.length - 3)) : word}:*`);
  return terms.length > 0 ? terms.join(' | ') : null;
}

const RECENCY_HALF_LIFE_MS = 30 * 24 * 60 * 60 * 1000;
const IMPORTANCE_WEIGHT = 0.4;
const RECENCY_WEIGHT = 0.2;

/** Weighted so that anything the query found outranks everything it did not. */
function memoryScore(row: AgentMemoryRow, relevance: number | undefined, now: Date): number {
  const lastTouched = Math.max(row.updatedAt.getTime(), row.lastUsedAt?.getTime() ?? 0);
  const recency = 0.5 ** (Math.max(0, now.getTime() - lastTouched) / RECENCY_HALF_LIFE_MS);
  return (
    (relevance === undefined ? 0 : 0.7 + 0.3 * relevance) +
    IMPORTANCE_WEIGHT * ((row.importance - 1) / 2) +
    RECENCY_WEIGHT * recency
  );
}

/**
 * Best first: relevance to the query, then importance and recency, which fades with a 30-day
 * half-life since the record was last written or recalled.
 *
 * @param relevance in [0, 1] by record id; a record the query did not find is absent
 */
export function rankMemories(
  rows: readonly AgentMemoryRow[],
  relevance: ReadonlyMap<string, number>,
  now: Date,
): AgentMemoryRow[] {
  return rows
    .map((row) => ({ row, score: memoryScore(row, relevance.get(row.id), now) }))
    .sort((a, b) => b.score - a.score || a.row.createdAt.getTime() - b.row.createdAt.getTime())
    .map(({ row }) => row);
}

/** Until when a record of this type holds when nobody says. */
export function defaultValidUntil(type: AgentMemoryType, now: Date): Date | null {
  const lasts = AGENT_MEMORY_DEFAULT_VALIDITY_MS[type];
  return lasts === undefined ? null : new Date(now.getTime() + lasts);
}

/** An ISO date or date-time; a bare date means mid-morning UTC. Null when it is neither. */
export function parseMemoryDate(value: string): Date | null {
  const trimmed = value.trim();
  if (!/^\d{4}-\d{2}-\d{2}($|[T ])/.test(trimmed)) return null;
  const date = new Date(trimmed.length === 10 ? `${trimmed}T10:00:00Z` : trimmed);
  return Number.isNaN(date.getTime()) ? null : date;
}

const day = (date: Date) => date.toISOString().slice(0, 10);

/** One record as a line the model reads, with the id it names it by. */
export function memoryLine(row: AgentMemoryRow, now: Date): string {
  const notes = [
    row.type,
    `importance ${row.importance}`,
    ...(row.source === 'inferred' ? ['inferred, unconfirmed'] : []),
    ...(row.sensitivity ? [`sensitive: ${row.sensitivity}, never recommend from it`] : []),
    ...(row.validUntil
      ? [`${row.validUntil <= now ? 'ended' : 'until'} ${day(row.validUntil)}`]
      : []),
    ...(row.followUpAt && !row.followedUpAt ? [`follow up ${day(row.followUpAt)}`] : []),
    `since ${day(row.createdAt)}`,
  ];
  return `- [${row.id}] (${notes.join('; ')}) ${row.content.replace(/\n/g, '\n  ')}`;
}
