/**
 * What a gemie may say of what it remembers on a phone line (docs/calls-api.md, "What the gemie
 * remembers on a call").
 *
 * Each memory item carries its own visibility, set by its owner: `shareable` to anyone, `private` only
 * to a caller cleared in full (a trusted number the carrier vouches for), `never_by_phone` to nobody.
 * This module is where that is enforced, and it is the only way memory reaches a phone call:
 * records above the caller's clearance are never read into the prompt, and there is no memory tool on
 * a phone line to get around it.
 */

import {
  listValidAgentMemories,
  type AgentMemoryRow,
} from '../../db/agents/agentMemoryRepository.js';
import { getDb } from '../../db/index.js';
import { mayHear, type CallerClearance } from '../../domain/phone-access.js';

const MAX_ITEMS = 30;
const MAX_CHARS = 6_000;

/** The records a caller of this clearance may be told, best first. Pure, so it can be tested alone. */
export function memoriesFor(
  clearance: CallerClearance,
  rows: readonly AgentMemoryRow[],
): AgentMemoryRow[] {
  return rows
    .filter((row) => row.supersededAt === null && mayHear(clearance, row))
    .sort((a, b) => b.importance - a.importance || b.createdAt.getTime() - a.createdAt.getTime());
}

/** The prompt section for a call, or `''` when there is nothing this caller may hear. */
export async function memorySection(input: {
  readonly agentId: string;
  readonly ownerOxyUserId: string;
  /** The gemie keeps its own records. Alia's memory is elsewhere and is not read on a phone line. */
  readonly ownRecords: boolean;
  readonly clearance: CallerClearance;
  readonly now?: Date;
}): Promise<string> {
  if (!input.ownRecords) return '';
  const rows = await listValidAgentMemories(
    getDb(),
    { agentId: input.agentId, oxyUserId: input.ownerOxyUserId },
    input.now ?? new Date(),
  );
  const lines: string[] = [];
  let size = 0;
  for (const row of memoriesFor(input.clearance, rows).slice(0, MAX_ITEMS)) {
    const line = `- ${row.content.replace(/\s+/g, ' ').trim()}`;
    if (size + line.length > MAX_CHARS) break;
    lines.push(line);
    size += line.length;
  }
  if (lines.length === 0) return '';
  return [
    input.clearance === 'full'
      ? '## What you remember (you may share it with this caller)'
      : '## What you may tell anybody',
    ...lines,
  ].join('\n');
}
