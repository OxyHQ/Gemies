import { Router } from 'express';
import { z } from 'zod';
import { getDb } from '../../db/index.js';
import {
  readAgentApprovalSetting,
  updateAgentApprovalSetting,
} from '../../db/agents/agentApprovalSettings.js';
import { authenticateToken } from '../../middleware/auth.js';

const router = Router();
const settings = z.object({ enabled: z.boolean() }).strict();

router.get('/:id/action-approvals', authenticateToken, async (req, res, next) => {
  try {
    if (!req.user?.id || req.serviceApp || req.channelContext) return res.sendStatus(401);
    const setting = await readAgentApprovalSetting(getDb(), String(req.params.id), req.user.id);
    if (!setting) return res.sendStatus(404);
    res.json(setting);
  } catch (error) {
    next(error);
  }
});

router.patch('/:id/action-approvals', authenticateToken, async (req, res, next) => {
  try {
    if (!req.user?.id || req.serviceApp || req.channelContext) return res.sendStatus(401);
    const parsed = settings.safeParse(req.body);
    if (!parsed.success) return res.status(400).json({ error: 'Invalid approval setting' });
    const updated = await updateAgentApprovalSetting(
      getDb(),
      String(req.params.id),
      req.user.id,
      parsed.data.enabled,
    );
    if (!updated) return res.sendStatus(404);
    res.json(updated);
  } catch (error) {
    next(error);
  }
});

export default router;
