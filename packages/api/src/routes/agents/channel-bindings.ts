import { randomBytes } from 'node:crypto';
import { Router, type Request, type Response } from 'express';
import { findAgentById } from '../../db/agents/agentRepository.js';
import { getDb } from '../../db/index.js';
import {
  createChannelBindingCode,
  listChannelBindings,
  removeChannelBinding,
} from '../../db/integrations/channelBindingRepository.js';
import { channelLinkCodeHash } from '../../lib/channels/bindings.js';
import { gemieOxyAccountId } from '../../lib/gemie-oxy-actor.js';
import { authenticateToken } from '../../middleware/auth.js';

const router = Router();

async function owner(req: Request, res: Response) {
  const oxyUserId = req.user?.id;
  if (!oxyUserId || !req.accessToken) {
    res.status(401).json({ error: 'Unauthorized' });
    return null;
  }
  const agent = await findAgentById(getDb(), String(req.params.id));
  if (!agent || agent.ownerOxyAccountId !== oxyUserId || !gemieOxyAccountId(agent)) {
    res.status(404).json({ error: 'Gemie not found' });
    return null;
  }
  return { agentId: agent.id, ownerOxyUserId: oxyUserId };
}

router.get('/:id/channel-bindings', authenticateToken, async (req, res, next) => {
  try {
    const caller = await owner(req, res);
    if (!caller) return;
    const bindings = await listChannelBindings(getDb(), caller.agentId, caller.ownerOxyUserId);
    res.json({ bindings });
  } catch (error: unknown) {
    next(error);
  }
});

router.post('/:id/channel-bindings/code', authenticateToken, async (req, res, next) => {
  try {
    const caller = await owner(req, res);
    if (!caller) return;
    const code = randomBytes(18).toString('base64url');
    const expiresAt = new Date(Date.now() + 15 * 60_000);
    await createChannelBindingCode(getDb(), {
      ...caller,
      codeHash: channelLinkCodeHash(code),
      expiresAt,
    });
    res.status(201).json({ code, expiresAt });
  } catch (error: unknown) {
    next(error);
  }
});

router.delete('/:id/channel-bindings/:bindingId', authenticateToken, async (req, res, next) => {
  try {
    const caller = await owner(req, res);
    if (!caller) return;
    if (!(await removeChannelBinding(getDb(), { ...caller, id: String(req.params.bindingId) }))) {
      res.status(404).json({ error: 'Binding not found' });
      return;
    }
    res.sendStatus(204);
  } catch (error: unknown) {
    next(error);
  }
});

export default router;
