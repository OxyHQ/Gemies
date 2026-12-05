/**
 * Twilio's callbacks (docs/calls-api.md): a number verification's outcome, a placed call's
 * progress, and, switched off, a gemie's own number. Every request must carry Twilio's signature over the exact public URL and fields;
 * without Twilio configured there is nothing to check it with, and the routes refuse.
 */

import express, { type NextFunction, type Request, type Response, Router } from 'express';
import { rateLimit } from 'express-rate-limit';
import { findCallById } from '../db/calls/callRepository.js';
import { getDb } from '../db/index.js';
import { CallRefusal } from '../domain/call.js';
import { auditCall } from '../lib/calls/audit.js';
import { applyVerificationResult } from '../lib/calls/caller-id.js';
import { assertOwnNumberEnabled } from '../lib/calls/own-number-channel.js';
import { applyProviderReport } from '../lib/calls/phone-channel.js';
import { normalizeTwilioStatus } from '../lib/calls/providers/twilio.js';
import { phoneProvider } from '../lib/calls/twilio/provider.js';
import { log } from '../lib/logger.js';

const router = Router();
router.use(express.urlencoded({ extended: false, limit: '64kb' }));

/**
 * `/webhooks/*` is outside the API's rate limit because these callbacks prove themselves by
 * signature. What does not prove itself is bounded here: only refused requests are counted, so
 * Twilio's own, however many calls there are, never run out.
 */
const refusedCallbackLimit = rateLimit({
  windowMs: 60_000,
  limit: 30,
  skipSuccessfulRequests: true,
  standardHeaders: 'draft-7',
  legacyHeaders: false,
});

function signedByTwilio(req: Request, res: Response, next: NextFunction): void {
  const provider = phoneProvider();
  if (!provider) {
    res.status(503).json({ error: { code: 'not_configured', message: 'Not configured' } });
    return;
  }
  const signature = req.header('x-twilio-signature') ?? '';
  const url = `${provider.publicUrl}${req.originalUrl}`;
  if (!signature || !provider.verifySignature(url, req.body ?? {}, signature)) {
    res.sendStatus(403);
    return;
  }
  next();
}

const field = (req: Request, name: string): string | undefined => {
  const value = (req.body as Record<string, unknown>)?.[name];
  return typeof value === 'string' ? value : undefined;
};

router.post(
  '/caller-id/:verificationId',
  refusedCallbackLimit,
  signedByTwilio,
  async (req: Request<{ verificationId: string }>, res) => {
    try {
      await applyVerificationResult(req.params.verificationId, {
        status: field(req, 'VerificationStatus') ?? 'failed',
        callerIdSid: field(req, 'OutgoingCallerIdSid'),
      });
      res.sendStatus(204);
    } catch (err) {
      log.webhook.error({ err }, 'A caller ID callback was not applied');
      res.sendStatus(503);
    }
  },
);

router.post(
  '/status/:callId',
  refusedCallbackLimit,
  signedByTwilio,
  async (req: Request<{ callId: string }>, res) => {
    try {
      const call = await findCallById(getDb(), req.params.callId);
      const sid = field(req, 'CallSid');
      // The signature covers the URL, so the call id is Twilio's echo of ours; the sid must agree.
      if (
        call?.channel !== 'phone' ||
        (call.provider !== null && call.provider !== 'twilio') ||
        (call.providerCallSid && call.providerCallSid !== sid)
      ) {
        res.sendStatus(404);
        return;
      }
      const status = field(req, 'CallStatus') ?? '';
      const duration = Number(field(req, 'CallDuration') ?? 0);
      const durationSeconds = Number.isFinite(duration) && duration > 0 ? duration : 0;
      await auditCall(call, 'provider', 'call.provider_status', {
        detail: status,
        durationSeconds,
      });
      await applyProviderReport(
        call,
        normalizeTwilioStatus(
          { status, durationSeconds },
          { providerUsdPerMinute: call.usdPerMinute },
        ),
      );
      res.sendStatus(204);
    } catch (err) {
      log.webhook.error({ err }, 'A phone call status was not applied');
      res.sendStatus(503);
    }
  },
);

/**
 * A gemie's own number: where Twilio would announce an incoming call and report one's progress.
 * Stubs behind the channel's gate (`own-number-channel.ts`): signed like every callback, and
 * answered `not_enabled`.
 */
function ownNumberStub(_req: Request, res: Response): void {
  try {
    assertOwnNumberEnabled();
    res.sendStatus(501);
  } catch (error) {
    if (!(error instanceof CallRefusal)) throw error;
    res.status(403).json({ error: { code: error.code, message: error.message } });
  }
}

router.post('/own-number/voice', refusedCallbackLimit, signedByTwilio, ownNumberStub);
router.post('/own-number/status', refusedCallbackLimit, signedByTwilio, ownNumberStub);

export default router;
