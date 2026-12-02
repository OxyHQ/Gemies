import { type Request, type RequestHandler, type Response, Router } from 'express';
import { z } from 'zod';
import {
  type ActionApproval,
  decideActionApproval,
  expireActionApprovals,
  getActionApproval,
  listActionApprovals,
} from '../db/approvals/actionApprovalRepository.js';
import { getDb } from '../db/index.js';
import { wakeActionApprovals } from '../lib/approvals/worker.js';
import { publishConversation } from '../lib/realtime/conversations.js';

const router = Router();

function ownerRoute(
  handle: (owner: string, req: Request, res: Response) => Promise<unknown>,
): RequestHandler {
  return async (req, res, next) => {
    const owner = req.user?.id;
    if (!owner || req.serviceApp || req.channelContext) {
      res.status(403).json({ error: 'The person’s own session is required' });
      return;
    }
    try {
      await handle(owner, req, res);
    } catch (error) {
      next(error);
    }
  };
}

function toClient(row: ActionApproval) {
  return {
    id: row.id,
    conversationId: row.conversationId,
    messageId: row.assistantMessageId,
    toolName: row.toolName,
    preview: row.preview,
    status: row.status === 'pending' && row.expiresAt <= new Date() ? 'expired' : row.status,
    expiresAt: row.expiresAt,
    decidedAt: row.decidedAt,
    error: row.error,
  };
}

router.get(
  '/',
  ownerRoute(async (owner, req, res) => {
    const filter = z.string().min(1).max(128).optional().safeParse(req.query.conversationId);
    if (!filter.success) return res.status(400).json({ error: 'Invalid conversationId' });
    const rows = await listActionApprovals(getDb(), owner, filter.data);
    res.json({ approvals: rows.map(toClient) });
  }),
);

router.get(
  '/:id',
  ownerRoute(async (owner, req, res) => {
    const id = req.params.id;
    if (typeof id !== 'string') return res.status(404).json({ error: 'Approval not found' });
    const db = getDb();
    const row = await getActionApproval(db, owner, id);
    if (!row) return res.status(404).json({ error: 'Approval not found' });
    if (row.status === 'pending' && row.expiresAt <= new Date()) {
      await expireActionApprovals(db, new Date(), row.id);
      void wakeActionApprovals();
      return res.json(toClient((await getActionApproval(db, owner, row.id)) ?? row));
    }
    res.json(toClient(row));
  }),
);

const decisions = { approve: 'approved', reject: 'rejected' } as const;
for (const action of ['approve', 'reject'] as const) {
  router.post(
    `/:id/${action}`,
    ownerRoute(async (owner, req, res) => {
      const id = req.params.id;
      if (typeof id !== 'string') return res.status(404).json({ error: 'Approval not found' });
      const row = await decideActionApproval(getDb(), owner, id, decisions[action]);
      if (!row) return res.status(404).json({ error: 'Approval not found' });
      void publishConversation(row.oxyUserId, row.conversationId);
      void wakeActionApprovals();
      res.json(toClient(row));
    }),
  );
}

export default router;
