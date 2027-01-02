/**
 * `POST /support/inbound-email`: mail sent to a tenant's support address, forwarded by Oxy.
 *
 * Oxy's mail server keeps delivering `support@oxy.so` to its human mailbox exactly as before and
 * queues a copy for this route (at least once, retried, dead-lettered after its attempt limit), so
 * this route being down, slow or wrong loses no mail: the mail is already with people.
 *
 * Who may call: Oxy's Inbox workload and nobody else (`first_party` authority AND its application
 * id), verified by Oxy's service identity before the body is read. Who the mail is from is the
 * sender's claim and is treated as one (`db/support/supportRepository.ts`,
 * `ingestInboundSupportEmail`): it never names a user, and it joins an existing conversation only
 * when it is a threaded reply from that conversation's own requester.
 *
 * Only a person answers: nothing here replies, acknowledges or closes. Mail that a machine wrote
 * (auto-replies, bounces, list mail, our own address) is not turned into a ticket; it stays in the
 * mailbox and one audit row says why.
 */
import express, {
  type NextFunction,
  type Request,
  type RequestHandler,
  type Response,
  Router,
} from 'express';
import { getDb } from '../db/index.js';
import {
  ingestInboundSupportEmail,
  insertSupportAuditLog,
} from '../db/support/supportRepository.js';
import { log } from '../lib/logger.js';
import { oxy } from '../lib/oxy.js';
import {
  baseAddress,
  ignoredReason,
  inboundEmailSchema,
  tenantForRecipient,
  ticketSubjectFrom,
} from '../lib/support/inbound-email.js';
import { admitSupportRequest } from '../lib/support/rate-limit.js';
import { supportTenants } from '../lib/support/tenants.js';
import { untrustedMultilineText, untrustedPlainText } from '../lib/untrusted-text.js';

/** Oxy's Inbox application (`INBOX_APPLICATION_ID` in oxy's `config/inboxInference.ts`). */
export const OXY_INBOX_APPLICATION_ID = '6a37b3e61ddfd195b656819b';

const SENDER_BUDGET = { perMinute: 5, perDay: 40 };

export interface SupportInboundEmailDeps {
  /** Oxy's service-identity check. A test may stand in for it. */
  authenticate?: RequestHandler;
}

const onlyInbox: RequestHandler = (req, res, next) => {
  const caller = req.serviceApp;
  if (caller?.authority !== 'first_party' || caller.appId !== OXY_INBOX_APPLICATION_ID) {
    res
      .status(403)
      .json({ error: 'forbidden_service', message: 'Only Oxy Inbox delivers support mail.' });
    return;
  }
  next();
};

export function createSupportInboundEmailRouter(deps: SupportInboundEmailDeps = {}): Router {
  const router = Router();
  const authenticate = deps.authenticate ?? oxy.middleware.service();

  router.post(
    '/',
    authenticate,
    onlyInbox,
    express.json({ limit: '2mb' }),
    async (req: Request, res: Response, next: NextFunction) => {
      try {
        const parsed = inboundEmailSchema.safeParse(req.body);
        if (!parsed.success) {
          // Permanent: the same body will never parse. Oxy dead-letters a 4xx.
          res
            .status(400)
            .json({ error: 'invalid_request', message: 'Not a support email delivery.' });
          return;
        }
        const { to, message, eventId } = parsed.data;
        const tenant = tenantForRecipient(to, supportTenants());
        if (!tenant) {
          res
            .status(422)
            .json({ error: 'unknown_recipient', message: 'No tenant answers this address.' });
          return;
        }
        const db = getDb();

        const ignored = ignoredReason(message, tenant);
        if (ignored) {
          await insertSupportAuditLog(db, {
            tenantId: tenant.id,
            action: 'email_ignored',
            metadata: { reason: ignored, eventId },
          });
          res.status(200).json({ ok: true, ignored });
          return;
        }

        const sender = baseAddress(message.from.address);
        const admission = await admitSupportRequest(
          'email_in',
          [{ kind: 'email', id: sender }],
          SENDER_BUDGET,
        );
        if (!admission.allowed) {
          await insertSupportAuditLog(db, {
            tenantId: tenant.id,
            action: 'email_ignored',
            metadata: { reason: 'rate_limited', eventId },
          });
          // Still mail for a human: it is in the mailbox. Answering 429 would only make Oxy retry it.
          res.status(200).json({ ok: true, ignored: 'rate_limited' });
          return;
        }

        const name = untrustedPlainText(message.from.name ?? '', 120);
        const body = untrustedMultilineText(message.text, 100_000);
        const result = await ingestInboundSupportEmail(db, {
          tenantId: tenant.id,
          emailMessageId: message.messageId,
          inReplyTo: message.inReplyTo ?? null,
          references: message.references,
          fromAddress: message.from.address,
          fromName: name === '' ? null : name,
          subject: ticketSubjectFrom(untrustedPlainText(message.subject, 400)),
          body: body === '' ? '(The email had no text.)' : body,
          attachments: message.attachments.map((attachment) => ({
            filename: untrustedPlainText(attachment.filename, 200),
            contentType: untrustedPlainText(attachment.contentType, 100),
            size: attachment.size,
          })),
        });
        res.status(200).json({
          ok: true,
          ticketId: result.ticket.id,
          created: result.created,
          threaded: result.threaded,
          duplicate: result.duplicate,
        });
      } catch (error) {
        log.general.error({ err: error }, 'Support could not file an inbound email');
        next(error);
      }
    },
  );

  return router;
}
