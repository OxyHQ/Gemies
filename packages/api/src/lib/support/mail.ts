/**
 * Staff replies by email, the only mail Gemies sends for support.
 *
 * Gemies does not speak SMTP. It asks Oxy, whose outbound path (SES, DKIM, the suppression list)
 * is the one every Oxy address already uses: `POST /support/email`, authenticated by Gemies'
 * service identity, idempotent on the Message-ID Gemies minted. The reply is a row of the effect
 * outbox (`lib/effects/handlers.ts`), so a reply that was accepted is mailed even if Oxy is down
 * when the staff member presses Send.
 *
 * Only a person ever starts one of these: there is no auto-reply, no acknowledgement and no bounce
 * handling that writes back, so two mailers cannot answer each other forever.
 */
import { randomUUID } from 'node:crypto';
import { oxy } from '../oxy.js';

export interface OutgoingSupportMail {
  /** The tenant's support address: the mail's From. */
  from: string;
  fromName: string;
  to: { address: string; name: string | null };
  subject: string;
  text: string;
  messageId: string;
  inReplyTo: string | null;
  references: readonly string[];
}

export class SupportMailError extends Error {
  constructor(
    message: string,
    /** A refusal a retry cannot change (a bad address, a suppressed recipient). */
    readonly permanent: boolean,
  ) {
    super(message);
    this.name = 'SupportMailError';
  }
}

export interface SupportMailPort {
  send(mail: OutgoingSupportMail): Promise<void>;
}

function statusOf(error: unknown): number | null {
  if (typeof error !== 'object' || error === null) return null;
  const { status, statusCode, response } = error as {
    status?: unknown;
    statusCode?: unknown;
    response?: { status?: unknown };
  };
  for (const value of [status, statusCode, response?.status]) {
    if (typeof value === 'number') return value;
  }
  return null;
}

/** 4xx other than "slow down" and "timed out" will be answered the same way next time. */
export function isPermanentMailStatus(status: number | null): boolean {
  return status !== null && status >= 400 && status < 500 && status !== 408 && status !== 429;
}

export const oxySupportMail: SupportMailPort = {
  async send(mail) {
    try {
      await oxy.serviceRequest(
        'POST',
        '/support/email',
        {
          from: mail.from,
          fromName: mail.fromName,
          to: mail.to.name
            ? { address: mail.to.address, name: mail.to.name }
            : { address: mail.to.address },
          subject: mail.subject,
          text: mail.text,
          messageId: mail.messageId,
          inReplyTo: mail.inReplyTo,
          references: mail.references,
        },
        { headers: { 'Idempotency-Key': mail.messageId }, retry: false },
      );
    } catch (error) {
      const status = statusOf(error);
      // The body is a customer's address and a staff member's words: neither goes into the error.
      throw new SupportMailError(
        `Oxy refused a support email (${status ?? 'no response'})`,
        isPermanentMailStatus(status),
      );
    }
  },
};

let port: SupportMailPort = oxySupportMail;

export function supportMail(): SupportMailPort {
  return port;
}

/** Test seam. */
export function setSupportMailPort(next: SupportMailPort | null): void {
  port = next ?? oxySupportMail;
}

/** A Message-ID in the tenant's own domain (`<uuid@oxy.so>`), so a reply to it threads back to us. */
export function newSupportMessageId(supportEmail: string): string {
  const domain = supportEmail.split('@')[1] ?? 'gemies.ai';
  return `<${randomUUID()}@${domain}>`;
}

/** `Re:` once, however many times the subject has been through a mail client. */
export function replySubject(subject: string): string {
  const base = subject.replace(/^(?:\s*(?:re|fwd?|aw|sv|rv)\s*:\s*)+/i, '').trim();
  return `Re: ${base === '' ? 'Your request' : base}`.slice(0, 250);
}
