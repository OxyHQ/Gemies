/**
 * `/calls`: the person's view of their gemies' calls, the actions a call UI takes outside the audio
 * session, the number they call from and their approval of phone calls (docs/calls-api.md).
 *
 * The person's own session only. A call is found by the person AND its id, so another person's id
 * answers `not_found`, the same as one that never existed.
 */

import { type Request, type RequestHandler, type Response, Router } from 'express';
import { z } from 'zod';
import { CallRefusal, type CallErrorCode } from '../domain/call.js';
import { authenticateToken } from '../middleware/auth.js';
import {
  callerIdState,
  removeCallerId,
  startVerification,
  verifiedNumberOf,
} from '../lib/calls/caller-id.js';
import { callToWire } from '../lib/calls/events.js';
import { approvePhoneCall } from '../lib/calls/phone-channel.js';
import {
  cancelGemiePhoneLine,
  gemiePhoneState,
  setGemiePhoneSpendCap,
} from '../lib/calls/phone-account.js';
import { selectCallProvider } from '../lib/calls/providers/selection.js';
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
  not_pending: 409,
  call_in_progress: 409,
  rate_limited: 429,
  voice_plan_required: 402,
  not_configured: 503,
  not_enabled: 403,
  caller_id_required: 409,
  number_not_allowed: 422,
  number_unavailable: 409,
  credits_exhausted: 402,
  provider_error: 502,
  pstn_not_enabled: 403,
  rate_not_available: 503,
  phone_credit_required: 402,
  phone_spend_cap_reached: 402,
  emergency_number_not_supported: 422,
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

const gemieOf = (req: Request): string => {
  const id = z.string().min(1).max(128).safeParse(req.params.gemieId);
  if (!id.success) throw new CallRefusal('not_found', 'There is no such gemie.');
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

/** What the person can be called or call with here, for a settings screen. */
router.get(
  '/channels',
  ownerRoute(async (owner, _req, res) => {
    const provider = await selectCallProvider().catch(() => null);
    // Only Twilio presents the person's own number, so only it asks them to verify one.
    const phoneNumber = provider?.id === 'twilio' ? await verifiedNumberOf(owner) : null;
    res.json({
      app: { status: 'available' },
      phone: !provider
        ? { status: 'not_configured', phoneNumber: null }
        : provider.id === 'twilio' && !phoneNumber
          ? { status: 'caller_id_required', phoneNumber: null }
          : { status: 'available', phoneNumber },
      own_number: { status: provider ? 'available' : 'not_configured' },
    });
  }),
);

/** A gemie's phone: its line, credit, the plan's allowance and the owner's limit (docs/calls-api.md). */
router.get(
  '/phone/:gemieId',
  ownerRoute(async (owner, req, res) => {
    res.json({ phone: await gemiePhoneState(owner, gemieOf(req)) });
  }),
);

const spendCapBody = z
  .object({ monthlyCapCredits: z.number().int().min(0).max(100_000_000).nullable() })
  .strict();

router.put(
  '/phone/:gemieId/spend-cap',
  ownerRoute(async (owner, req, res) => {
    const body = spendCapBody.safeParse(req.body ?? {});
    if (!body.success) throw new CallRefusal('invalid_request', 'Send { monthlyCapCredits }');
    await setGemiePhoneSpendCap(owner, gemieOf(req), body.data.monthlyCapCredits);
    res.json({ phone: await gemiePhoneState(owner, gemieOf(req)) });
  }),
);

/** Cancelling the line costs nothing and stops its renewal. */
router.post(
  '/phone/:gemieId/line/cancel',
  ownerRoute(async (owner, req, res) => {
    await cancelGemiePhoneLine(owner, gemieOf(req));
    res.json({ phone: await gemiePhoneState(owner, gemieOf(req)) });
  }),
);

router.get(
  '/caller-id',
  ownerRoute(async (owner, _req, res) => {
    res.json({ callerId: await callerIdState(owner) });
  }),
);

const verificationBody = z.object({ phoneNumber: z.string().min(1).max(32) }).strict();

router.post(
  '/caller-id',
  ownerRoute(async (owner, req, res) => {
    const body = verificationBody.safeParse(req.body);
    if (!body.success) throw new CallRefusal('invalid_request', 'Send { phoneNumber }');
    res.status(201).json(await startVerification(owner, body.data.phoneNumber));
  }),
);

router.delete(
  '/caller-id',
  ownerRoute(async (owner, _req, res) => {
    await removeCallerId(owner);
    res.status(204).end();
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

const approvalBody = z.object({ voice: z.enum(['male', 'female']).optional() }).strict();

/** The person's approval of a phone call. Only their own session reaches this: never a gemie. */
router.post(
  '/:id/approve',
  ownerRoute(async (owner, req, res) => {
    const body = approvalBody.safeParse(req.body ?? {});
    if (!body.success) throw new CallRefusal('invalid_request', 'Send { voice? }');
    const call = await approvePhoneCall(owner, idOf(req), { voice: body.data.voice ?? 'female' });
    res.json({ call: callToWire(call) });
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
