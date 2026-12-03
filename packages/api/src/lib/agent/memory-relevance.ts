/**
 * How well each of a gemie's records answers a recall query.
 *
 * This is the seam semantic search goes in. Gemies has no embedding model to call (Kaana serves
 * none here, `hosted-capability-error.ts`) and no vector extension, so relevance is Postgres
 * full-text. An embedding implementation replaces {@link postgresTextRelevance} and nothing else:
 * the tool, the ranking and the API do not change.
 */
import type { Executor } from '../../db/index.js';
import { searchAgentMemoryText, type MemoryScope } from '../../db/agents/agentMemoryRepository.js';
import { memorySearchQuery } from './memory-records.js';

export interface MemoryRelevance {
  /** Relevance in [0, 1] by record id. A record the query does not match is absent. */
  score(db: Executor, scope: MemoryScope, query: string): Promise<ReadonlyMap<string, number>>;
}

export const postgresTextRelevance: MemoryRelevance = {
  async score(db, scope, query) {
    const tsquery = memorySearchQuery(query);
    if (tsquery === null) return new Map();
    const found = await searchAgentMemoryText(db, scope, tsquery);
    const best = Math.max(...found.map((row) => row.rank), Number.EPSILON);
    return new Map(found.map((row) => [row.id, row.rank / best]));
  },
};
