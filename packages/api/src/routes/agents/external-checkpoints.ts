/**
 * An external agent's per-turn checkpoints (ADR 0052):
 *
 *   GET  /agents/external/:agentId/checkpoints?conversationId=      what each write turn changed
 *   POST /agents/external/:agentId/checkpoints/:checkpointId/revert go back to before that turn
 *
 * Owner only. The revert is behind `CHECKPOINT_REVERT_ENABLED`; reading the diffs is not.
 */
import { type NextFunction, type Request, type Response, Router } from 'express';
import { z } from 'zod';
import { getDb } from '../../db/index.js';
import { findExternalLink } from '../../db/agents/externalAgentRepository.js';
import { EXTERNAL_CHECKPOINT_ID, isGemieCli } from '../../domain/external-agent.js';
import { authenticateToken } from '../../middleware/auth.js';
import { checkpointRevertEnabled } from '../../lib/external-agents/checkpoint-config.js';
import { listCheckpointViews, revertToBefore } from '../../lib/external-agents/checkpoints.js';
import { inviteLocaleOf } from '../../lib/external-agents/invite-prompt.js';
import { revertExternalCheckpoints } from '../../lib/external-agents/relay.js';
import { checkWindowLimit } from '../../lib/sliding-window-limiter.js';

const router = Router();
const route =
  (handler: (req: Request, res: Response) => Promise<unknown>) =>
  (req: Request, res: Response, next: NextFunction) => {
    void handler(req, res).catch(next);
  };

/** Reverts a minute per account: a person presses it by hand. */
const REVERTS_PER_MINUTE = 10;

/** The signed-in person's own coding agent, or null: anything else is not found. */
async function ownedAgent(req: Request): Promise<{ agentId: string; userId: string } | null> {
  const userId = req.user?.id;
  if (!userId) return null;
  const agentId = String(req.params.agentId);
  const link = await findExternalLink(getDb(), agentId);
  if (link === undefined || link.ownerOxyUserId !== userId || !isGemieCli(link.cli)) return null;
  return { agentId, userId };
}

const listSchema = z.object({ conversationId: z.string().min(1).max(100) });

router.get(
  '/external/:agentId/checkpoints',
  authenticateToken,
  route(async (req, res) => {
    const query = listSchema.safeParse(req.query);
    if (!query.success) return res.status(400).json({ error: 'invalid_request' });
    const owned = await ownedAgent(req);
    if (!owned) return res.status(404).json({ error: 'Not found' });
    const checkpoints = await listCheckpointViews(getDb(), {
      agentId: owned.agentId,
      ownerOxyUserId: owned.userId,
      conversationId: query.data.conversationId,
    });
    res.json({ revertAvailable: checkpointRevertEnabled(), checkpoints });
  }),
);

const revertSchema = z.object({ locale: z.string().max(35).optional() }).strict();

router.post(
  '/external/:agentId/checkpoints/:checkpointId/revert',
  authenticateToken,
  route(async (req, res) => {
    // Off means off: the route does not exist until reverting is switched on.
    if (!checkpointRevertEnabled()) return res.status(404).json({ error: 'Not found' });
    const parsed = revertSchema.safeParse(req.body ?? {});
    const checkpointId = String(req.params.checkpointId);
    if (!parsed.success || !EXTERNAL_CHECKPOINT_ID.test(checkpointId)) {
      return res.status(400).json({ error: 'invalid_request' });
    }
    const owned = await ownedAgent(req);
    if (!owned) return res.status(404).json({ error: 'Not found' });
    const limit = await checkWindowLimit(`rl:external-revert:${owned.userId}`, REVERTS_PER_MINUTE, {
      onUnavailable: 'local',
    });
    if (!limit.allowed) {
      res.setHeader('Retry-After', String(limit.resetInSeconds ?? 60));
      return res.status(429).json({ error: 'rate_limited' });
    }
    const outcome = await revertToBefore(
      {
        agentId: owned.agentId,
        ownerOxyUserId: owned.userId,
        checkpointId,
        locale: inviteLocaleOf(parsed.data.locale),
      },
      { db: getDb(), revert: revertExternalCheckpoints },
    );
    if (outcome.status === 404) return res.status(404).json({ error: 'Not found' });
    if (outcome.status === 503) return res.status(503).json({ error: 'agent_unavailable' });
    if (outcome.status === 409) {
      return res.status(409).json({
        error: 'revert_refused',
        reason: outcome.reason,
        ...(outcome.paths ? { paths: outcome.paths } : {}),
      });
    }
    res.json({ reverted: outcome.reverted, paths: outcome.paths });
  }),
);

export default router;
