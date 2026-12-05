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
  confirmConsentCode,
  confirmConsentWithCallerId,
  consentsOfOwner,
  consentsOfPerson,
  revokeConsent,
  startConsentCode,
} from '../lib/calls/consent.js';
import { ownsGemie } from '../lib/calls/ownership.js';
import { setPolicy } from '../lib/calls/phone-policy.js';
import {
  changeGemiePolicy,
  deleteOwnerCallerData,
  exportOwnerCallerData,
  gemieMemoryVisibilities,
  gemieMessages,
  gemiePhoneAccess,
  revokeGemieUnlock,
  setGemieMemoryVisibility,
} from '../lib/calls/phone-trust-account.js';
import {
  confirmTrustedNumber,
  removeTrustedNumber,
  startTrustedNumber,
} from '../lib/calls/trusted-numbers.js';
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
  consent_required: 403,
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

async function ownsGemieOrThrow(owner: string, gemieId: string): Promise<void> {
  if (!(await ownsGemie(owner, gemieId)))
    throw new CallRefusal('not_found', 'There is no such gemie.');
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

/* ---------------------- who may call, and what they may hear ---------------------- */

const policyBody = z
  .object({
    accessMode: z.enum(['owner_only', 'public', 'mixed']).nullable().optional(),
    trustedNumbersEnabled: z.boolean().nullable().optional(),
    acknowledgedNoticeVersion: z.string().max(40).optional(),
    perCallerMemory: z.boolean().nullable().optional(),
    recording: z.enum(['off', 'on']).nullable().optional(),
  })
  .strict();

router.get(
  '/phone/:gemieId/access',
  ownerRoute(async (owner, req, res) => {
    res.json({ access: await gemiePhoneAccess(owner, gemieOf(req)) });
  }),
);

router.put(
  '/phone/:gemieId/access',
  ownerRoute(async (owner, req, res) => {
    const body = policyBody.safeParse(req.body ?? {});
    if (!body.success) throw new CallRefusal('invalid_request', 'Invalid access settings');
    res.json({ access: await changeGemiePolicy(owner, gemieOf(req), body.data) });
  }),
);

/** The owner's defaults for every gemie, and a group's (a space's). */
router.put(
  '/phone-defaults',
  ownerRoute(async (owner, req, res) => {
    const body = policyBody.safeParse(req.body ?? {});
    if (!body.success) throw new CallRefusal('invalid_request', 'Invalid access settings');
    await setPolicy(owner, 'owner', owner, body.data);
    res.status(204).end();
  }),
);

router.put(
  '/phone-groups/:groupId',
  ownerRoute(async (owner, req, res) => {
    const body = policyBody.safeParse(req.body ?? {});
    const group = z.string().min(1).max(128).safeParse(req.params.groupId);
    if (!body.success || !group.success)
      throw new CallRefusal('invalid_request', 'Invalid access settings');
    await setPolicy(owner, 'group', group.data, body.data);
    res.status(204).end();
  }),
);

const numberBody = z.object({ phoneNumber: z.string().min(1).max(32) }).strict();
const confirmBody = z
  .object({ challengeId: z.string().min(1).max(128), code: z.string().min(1).max(12) })
  .strict();

/* ------------------------------- consent to be called ------------------------------- */

const consentWire = (row: Awaited<ReturnType<typeof consentsOfOwner>>[number]) => ({
  id: row.id,
  destinationNumber: row.destinationNumber,
  gemieId: row.agentId,
  source: row.source,
  grantedAt: row.grantedAt.toISOString(),
  revokedAt: row.revokedAt?.toISOString() ?? null,
  revokedReason: row.revokedReason,
});

/** The consents given to the owner's gemies. Read-only: the owner cannot grant one. */
router.get(
  '/consents',
  ownerRoute(async (owner, req, res) => {
    const gemie = typeof req.query.gemieId === 'string' ? req.query.gemieId : undefined;
    if (gemie) await ownsGemieOrThrow(owner, gemie);
    res.json({ consents: (await consentsOfOwner(owner, gemie)).map(consentWire) });
  }),
);

/** The consents given by the number the person verified as theirs. */
router.get(
  '/consents/mine',
  ownerRoute(async (owner, _req, res) => {
    res.json({ consents: (await consentsOfPerson(owner)).map(consentWire) });
  }),
);

/**
 * "Yes, this gemie may call me", for the number the person verified as theirs. It takes no number: it
 * is the signed-in person's own, or it is nobody's.
 */
router.post(
  '/consents/:gemieId/confirm',
  ownerRoute(async (owner, req, res) => {
    if (Object.keys(req.body ?? {}).length > 0)
      throw new CallRefusal('invalid_request', 'Send nothing: the number is the one you verified.');
    res
      .status(201)
      .json({ consent: consentWire(await confirmConsentWithCallerId(owner, gemieOf(req))) });
  }),
);

/** The same, for a number the person proves with a code texted to it. */
router.post(
  '/consents/:gemieId/code',
  ownerRoute(async (owner, req, res) => {
    const body = numberBody.safeParse(req.body ?? {});
    if (!body.success) throw new CallRefusal('invalid_request', 'Send { phoneNumber }');
    res.status(201).json(await startConsentCode(owner, gemieOf(req), body.data.phoneNumber));
  }),
);

router.post(
  '/consents/:gemieId/code/confirm',
  ownerRoute(async (owner, req, res) => {
    const body = confirmBody.safeParse(req.body ?? {});
    if (!body.success) throw new CallRefusal('invalid_request', 'Send { challengeId, code }');
    res.status(201).json({
      consent: consentWire(await confirmConsentCode(owner, body.data.challengeId, body.data.code)),
    });
  }),
);

/** Withdraw a consent, at once: the recipient, or the owner of the gemie. */
router.delete(
  '/consents/:consentId',
  ownerRoute(async (owner, req, res) => {
    await revokeConsent(owner, String(req.params.consentId));
    res.status(204).end();
  }),
);

/** Adding a trusted number: a code is texted to it, and entered here. */
router.post(
  '/phone/:gemieId/trusted-numbers',
  ownerRoute(async (owner, req, res) => {
    const body = numberBody.safeParse(req.body ?? {});
    if (!body.success) throw new CallRefusal('invalid_request', 'Send { phoneNumber }');
    res.status(201).json(await startTrustedNumber(owner, gemieOf(req), body.data.phoneNumber));
  }),
);

router.post(
  '/phone/:gemieId/trusted-numbers/confirm',
  ownerRoute(async (owner, req, res) => {
    const body = confirmBody.safeParse(req.body ?? {});
    if (!body.success) throw new CallRefusal('invalid_request', 'Send { challengeId, code }');
    await ownsGemieOrThrow(owner, gemieOf(req));
    const row = await confirmTrustedNumber(owner, body.data.challengeId, body.data.code);
    res.json({ trustedNumber: { id: row.id, phoneNumber: row.phoneNumber } });
  }),
);

router.delete(
  '/phone/:gemieId/trusted-numbers/:numberId',
  ownerRoute(async (owner, req, res) => {
    await ownsGemieOrThrow(owner, gemieOf(req));
    if (!(await removeTrustedNumber(owner, String(req.params.numberId))))
      throw new CallRefusal('not_found', 'There is no such number.');
    res.status(204).end();
  }),
);

/** One tap on "not me": the number stops being trusted and the unlock is flagged. */
router.post(
  '/phone-unlocks/:unlockId/revoke',
  ownerRoute(async (owner, req, res) => {
    await revokeGemieUnlock(owner, String(req.params.unlockId));
    res.status(204).end();
  }),
);

router.get(
  '/phone/:gemieId/messages',
  ownerRoute(async (owner, req, res) => {
    res.json({ messages: await gemieMessages(owner, gemieOf(req)) });
  }),
);

router.get(
  '/phone/:gemieId/memory',
  ownerRoute(async (owner, req, res) => {
    res.json({ memories: await gemieMemoryVisibilities(owner, gemieOf(req)) });
  }),
);

const visibilityBody = z
  .object({ visibility: z.enum(['shareable', 'private', 'never_by_phone']) })
  .strict();

router.put(
  '/phone/:gemieId/memory/:memoryId/visibility',
  ownerRoute(async (owner, req, res) => {
    const body = visibilityBody.safeParse(req.body ?? {});
    if (!body.success) throw new CallRefusal('invalid_request', 'Send { visibility }');
    await setGemieMemoryVisibility(
      owner,
      gemieOf(req),
      String(req.params.memoryId),
      body.data.visibility,
    );
    res.status(204).end();
  }),
);

/** What callers left with the owner's gemies, to export or delete: the owner is the data controller. */
router.get(
  '/phone-data/export',
  ownerRoute(async (owner, req, res) => {
    const gemie = typeof req.query.gemieId === 'string' ? req.query.gemieId : undefined;
    res.json({ data: await exportOwnerCallerData(owner, gemie) });
  }),
);

const deleteBody = z
  .object({ gemieId: z.string().max(128).optional(), callerNumber: z.string().max(32).optional() })
  .strict();

router.delete(
  '/phone-data',
  ownerRoute(async (owner, req, res) => {
    const body = deleteBody.safeParse(req.body ?? {});
    if (!body.success) throw new CallRefusal('invalid_request', 'Send { gemieId?, callerNumber? }');
    res.json({ deleted: await deleteOwnerCallerData(owner, body.data) });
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
