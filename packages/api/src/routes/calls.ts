/**
 * `/calls`: the person's view of their gemies' calls, and the actions a call UI takes outside
 * the audio session (docs/calls-api.md).
 *
 * The person's own session only. A call is found by the person AND its id, so another person's id
 * answers `not_found`, the same as one that never existed.
 */

import { type Request, type RequestHandler, type Response, Router } from 'express';
import { z } from 'zod';
import { CallRefusal, type CallErrorCode } from '../domain/call.js';
import { authenticateToken } from '../middleware/auth.js';
import { callToWire } from '../lib/calls/events.js';
import {
  callTranscript,
  declineCall,
  hangUpCall,
  ownCall,
  personCalls,
} from '../lib/calls/service.js';

const router = Router();
router.use(authenticateToken);

const STATUS_OF_CODE: Readonly<Record<CallErrorCode, number>> = {
  invalid_request: 400,
  not_found: 404,
  not_ringing: 409,
  not_live: 409,
  call_in_progress: 409,
  rate_limited: 429,
  voice_plan_required: 402,
  not_configured: 503,
  not_enabled: 403,
};

function ownerRoute(
  handle: (owner: string, req: Request, res: Response) => Promise<void>,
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
      if (!(error instanceof CallRefusal)) {
        next(error);
        return;
      }
      res
        .status(STATUS_OF_CODE[error.code])
        .json({ error: { code: error.code, message: error.message } });
    }
  };
}

const idOf = (req: Request): string => {
  const id = z.string().min(1).max(128).safeParse(req.params.id);
  if (!id.success) throw new CallRefusal('not_found', 'There is no such call.');
  return id.data;
};

const listQuery = z.object({
  live: z.enum(['true', 'false']).optional(),
  limit: z.coerce.number().int().min(1).max(100).optional(),
});

router.get(
  '/',
  ownerRoute(async (owner, req, res) => {
    const query = listQuery.safeParse(req.query);
    if (!query.success) throw new CallRefusal('invalid_request', 'Invalid query');
    const rows = await personCalls(owner, {
      live: query.data.live === 'true',
      limit: query.data.limit,
    });
    res.json({ calls: rows.map(callToWire) });
  }),
);

router.get(
  '/:id',
  ownerRoute(async (owner, req, res) => {
    res.json({ call: callToWire(await ownCall(owner, idOf(req))) });
  }),
);

router.get(
  '/:id/transcript',
  ownerRoute(async (owner, req, res) => {
    const entries = await callTranscript(await ownCall(owner, idOf(req)));
    res.json({
      entries: entries.map((entry) => ({
        id: entry.id,
        speaker: entry.speaker,
        text: entry.text,
        ts: entry.createdAt.toISOString(),
      })),
    });
  }),
);

router.post(
  '/:id/decline',
  ownerRoute(async (owner, req, res) => {
    res.json({ call: callToWire(await declineCall(owner, idOf(req))) });
  }),
);

router.post(
  '/:id/hangup',
  ownerRoute(async (owner, req, res) => {
    const call = await ownCall(owner, idOf(req));
    res.json({ call: callToWire(await hangUpCall(call, 'person')) });
  }),
);

export default router;
