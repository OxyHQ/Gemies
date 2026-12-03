/**
 * The person's own view of what a gemie remembers about them (docs/memory-system.md): read it,
 * correct it and forget it, one record or all of it.
 */
import { Router } from 'express';
import { z } from 'zod';
import { getDb } from '../../db/index.js';
import { loadAgentForActor, refusalMessage, refusalStatus } from '../../lib/agent-account.js';
import { authenticateToken } from '../../middleware/auth.js';
import {
  editMemoryAsPerson,
  MemoryRefusal,
  type PersonMemoryEdit,
} from '../../lib/agent/memory-service.js';
import {
  forgetAgentMemory,
  forgetAllAgentMemories,
  hasAgentMemory,
  listAgentMemories,
  type AgentMemoryRow,
} from '../../db/agents/agentMemoryRepository.js';
import { findAgentById } from '../../db/agents/agentRepository.js';
import { AGENT_MEMORY_SENSITIVITIES, AGENT_MEMORY_TYPES } from '../../domain/agent-memory.js';
import { log } from '../../lib/logger.js';
import type { Request, Response } from 'express';

const router = Router();

/**
 * The agent whose memory of the CALLER this request may read or change.
 *
 * The rows are always the caller's own (`oxy_user_id = req.user.id`): an
 * agent's memory is of one person, and nobody — not even the agent's owner —
 * reads another person's through here. What is decided is only whether the
 * caller may address this agent at all:
 *
 * - it already remembers something about them (they talked to it — a public
 *   agent included), so they can see and forget it; or
 * - they may act as its bot account (its owner or an operator), checked with
 *   Oxy, as every agent write path is (`loadAgentForActor`).
 *
 * Anybody else gets the same 404 an unknown agent does.
 */
async function agentForMemory(req: Request, res: Response) {
  if (!req.user?.id || !req.accessToken) {
    res.status(401).json({ error: 'Unauthorized' });
    return null;
  }
  const agentId = String(req.params.id);
  const agent = await findAgentById(getDb(), agentId);
  if (agent && (await hasAgentMemory(getDb(), { agentId: agent._id, oxyUserId: req.user.id }))) {
    return { agentId: agent._id, oxyUserId: req.user.id };
  }
  const loaded = await loadAgentForActor(getDb(), {
    agentId,
    oxyUserId: req.user.id,
    accessToken: req.accessToken,
    cache: false,
  });
  if (!loaded.ok) {
    res.status(loaded.refusal === 'agent_not_found' ? 404 : refusalStatus(loaded.refusal)).json({
      error:
        loaded.refusal === 'agent_not_found' ? 'Agent not found' : refusalMessage(loaded.refusal),
    });
    return null;
  }
  return { agentId: loaded.agent._id, oxyUserId: req.user.id };
}

/** A record as its person sees it: everything about it that says what it is and where it is from. */
function memoryView(row: AgentMemoryRow) {
  return {
    id: row.id,
    type: row.type,
    content: row.content,
    importance: row.importance,
    source: row.source,
    confidence: row.confidence,
    sensitivity: row.sensitivity,
    validUntil: row.validUntil?.toISOString() ?? null,
    followUpAt: row.followedUpAt ? null : (row.followUpAt?.toISOString() ?? null),
    lastUsedAt: row.lastUsedAt?.toISOString() ?? null,
    createdAt: row.createdAt.toISOString(),
    updatedAt: row.updatedAt.toISOString(),
  };
}

const date = z.iso.datetime({ offset: true }).transform((value) => new Date(value));

const editSchema = z
  .object({
    content: z.string().min(1),
    type: z.enum(AGENT_MEMORY_TYPES),
    importance: z.number().int().min(1).max(3),
    validUntil: date.nullable(),
    followUpAt: date.nullable(),
    sensitivity: z.enum(AGENT_MEMORY_SENSITIVITIES).nullable(),
  })
  .partial()
  .strict();

function failed(res: Response, error: unknown) {
  if (error instanceof MemoryRefusal) return res.status(400).json({ error: error.message });
  log.agents.error({ err: error }, 'Agent memory request failed');
  return res.status(500).json({ error: 'Memory request failed' });
}

router.get('/:id/memory', authenticateToken, async (req: Request, res: Response) => {
  try {
    const scope = await agentForMemory(req, res);
    if (!scope) return;
    res.json({ memories: (await listAgentMemories(getDb(), scope)).map(memoryView) });
  } catch (error) {
    failed(res, error);
  }
});

router.patch('/:id/memory/:memoryId', authenticateToken, async (req: Request, res: Response) => {
  try {
    const scope = await agentForMemory(req, res);
    if (!scope) return;
    const parsed = editSchema.safeParse(req.body);
    if (!parsed.success) return res.status(400).json({ error: 'Invalid memory change' });
    const edit: PersonMemoryEdit = parsed.data;
    const memory = await editMemoryAsPerson(
      getDb(),
      { ...scope, actorOxyAccountId: scope.oxyUserId },
      String(req.params.memoryId),
      edit,
      new Date(),
    );
    if (!memory) return res.status(404).json({ error: 'Memory not found' });
    res.json({ memory: memoryView(memory) });
  } catch (error) {
    failed(res, error);
  }
});

/** Forget one record, with every earlier version of it. */
router.delete('/:id/memory/:memoryId', authenticateToken, async (req: Request, res: Response) => {
  try {
    const scope = await agentForMemory(req, res);
    if (!scope) return;
    const removed = await forgetAgentMemory(getDb(), scope, String(req.params.memoryId));
    if (removed === 0) return res.status(404).json({ error: 'Memory not found' });
    res.json({ removed });
  } catch (error) {
    failed(res, error);
  }
});

/** Forget everything this agent remembers about the caller. */
router.delete('/:id/memory', authenticateToken, async (req: Request, res: Response) => {
  try {
    // An app built for the file memory names a file to forget. Taking that for "everything"
    // would delete far more than was asked.
    if (Object.keys(req.query).length > 0) {
      return res.status(400).json({ error: 'Forget a memory by its id' });
    }
    const scope = await agentForMemory(req, res);
    if (!scope) return;
    res.json({ removed: await forgetAllAgentMemories(getDb(), scope) });
  } catch (error) {
    failed(res, error);
  }
});

export default router;
