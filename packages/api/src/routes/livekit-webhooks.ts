/**
 * LiveKit's webhook (docs/calls-api.md, "Wiring a carrier into LiveKit"): a telephone participant
 * joining an inbound room is a call to a gemie's number, and a finished room is a call that is
 * over. Every request is signed by the LiveKit project with its API secret; an unsigned or
 * mis-signed one is refused, and without the project's credentials nothing is accepted.
 */

import express, { type Request, type Response, Router } from 'express';
import { rateLimit } from 'express-rate-limit';
import { WebhookReceiver } from 'livekit-server-sdk';
import { findCallByProviderId } from '../db/calls/callRepository.js';
import { getDb } from '../db/index.js';
import { liveKitDeps } from '../lib/calls/providers/livekit/deps.js';
import {
  SIP_PARTICIPANT_KIND,
  answerInboundRoom,
  isInboundRoom,
} from '../lib/calls/providers/livekit/inbound-rooms.js';
import { settleLiveKitCall } from '../lib/calls/providers/livekit/session.js';
import { log } from '../lib/logger.js';

const router = Router();

/** Only refused requests are counted: LiveKit's own, however many calls there are, never run out. */
const refusedLimit = rateLimit({
  windowMs: 60_000,
  limit: 30,
  skipSuccessfulRequests: true,
  standardHeaders: 'draft-7',
  legacyHeaders: false,
});

router.post(
  '/',
  refusedLimit,
  express.text({ type: () => true, limit: '256kb' }),
  async (req: Request, res: Response) => {
    const config = liveKitDeps().config();
    if (!config) {
      res.status(503).json({ error: { code: 'not_configured', message: 'Not configured' } });
      return;
    }
    let event: Awaited<ReturnType<WebhookReceiver['receive']>>;
    try {
      event = await new WebhookReceiver(config.apiKey, config.apiSecret).receive(
        typeof req.body === 'string' ? req.body : '',
        req.header('authorization'),
      );
    } catch {
      res.sendStatus(403);
      return;
    }
    // Answered at once: opening the gemie's voice session takes longer than LiveKit waits.
    res.sendStatus(200);
    const room = event.room?.name;
    if (!room) return;
    try {
      if (
        event.event === 'participant_joined' &&
        Number(event.participant?.kind) === SIP_PARTICIPANT_KIND &&
        (await isInboundRoom(room))
      ) {
        void answerInboundRoom(room, { ...(event.participant?.attributes ?? {}) }).catch(
          (err: unknown) => log.webhook.error({ err, room }, 'An inbound room was not answered'),
        );
      } else if (event.event === 'room_finished') {
        const call = await findCallByProviderId(getDb(), 'livekit', room);
        if (call) await settleLiveKitCall(call.id);
      }
    } catch (err) {
      log.webhook.error({ err, room }, 'A LiveKit event was not applied');
    }
  },
);

export default router;
