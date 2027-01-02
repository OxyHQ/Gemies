import { describe, expect, it } from 'vitest';
import { untrustedMultilineText } from '../../untrusted-text.js';
import {
  baseAddress,
  ignoredReason,
  inboundEmailSchema,
  tenantForRecipient,
  ticketSubjectFrom,
} from '../inbound-email.js';
import { isPermanentMailStatus, newSupportMessageId, replySubject } from '../mail.js';
import { findSupportTenant, supportTenants } from '../tenants.js';
import {
  customerMayAccess,
  hashTicketToken,
  newTicketToken,
  ticketTokenMatches,
} from '../ticket-access.js';

const oxy = findSupportTenant('oxy');
if (!oxy) throw new Error('the oxy tenant is gone');

const mail = (over: Record<string, unknown> = {}) => ({
  messageId: '<a@example.test>',
  references: [],
  from: { address: 'person@example.test', name: 'Person' },
  subject: 'Hello',
  text: 'Hi',
  headers: {},
  attachments: [],
  ...over,
});
const parse = (message: Record<string, unknown>) =>
  inboundEmailSchema.parse({ eventId: 'e', to: 'support@oxy.so', message }).message;

describe("which mail is a person's", () => {
  it('sets aside what a machine wrote and keeps what a person did', () => {
    expect(ignoredReason(parse(mail()), oxy)).toBeNull();
    expect(ignoredReason(parse(mail({ headers: { 'auto-submitted': 'no' } })), oxy)).toBeNull();
    for (const headers of [
      { 'auto-submitted': 'auto-generated' },
      { precedence: 'Bulk' },
      { 'list-unsubscribe': '<mailto:x@example.test>' },
      { 'x-auto-response-suppress': 'OOF' },
      { 'return-path': '<>' },
      { 'content-type': 'multipart/report; report-type=delivery-status' },
    ]) {
      expect(ignoredReason(parse(mail({ headers })), oxy), JSON.stringify(headers)).toBe(
        'auto_generated',
      );
    }
    expect(ignoredReason(parse(mail({ from: { address: 'Postmaster@example.test' } })), oxy)).toBe(
      'auto_generated',
    );
    expect(ignoredReason(parse(mail({ from: { address: 'no-reply@example.test' } })), oxy)).toBe(
      'auto_generated',
    );
    expect(ignoredReason(parse(mail({ from: { address: 'Support@OXY.so' } })), oxy)).toBe(
      'own_address',
    );
    expect(ignoredReason(parse(mail({ from: { address: 'support+x@oxy.so' } })), oxy)).toBe(
      'own_address',
    );
  });

  it('finds the tenant from the address, plus-tags and case aside', () => {
    expect(baseAddress(' Support+Billing@Oxy.so ')).toBe('support@oxy.so');
    expect(tenantForRecipient('support+a@oxy.so', supportTenants())?.id).toBe('oxy');
    expect(tenantForRecipient('legal@oxy.so', supportTenants())).toBeNull();
  });

  it('refuses a body it could not file', () => {
    expect(
      inboundEmailSchema.safeParse({
        eventId: 'e',
        to: 'support@oxy.so',
        message: mail({ messageId: '' }),
      }).success,
    ).toBe(false);
    expect(
      inboundEmailSchema.safeParse({ eventId: 'e', to: 'nope', message: mail() }).success,
    ).toBe(false);
    expect(
      inboundEmailSchema.safeParse({
        eventId: 'e',
        to: 'support@oxy.so',
        message: mail({ text: 'x'.repeat(100_001) }),
      }).success,
    ).toBe(false);
  });

  it("writes a ticket subject from the mail's, without the Re: chain", () => {
    expect(ticketSubjectFrom('Re: RE: Fwd: Cannot log in')).toBe('Cannot log in');
    expect(ticketSubjectFrom('   ')).toBe('(no subject)');
    expect(ticketSubjectFrom('x'.repeat(500))).toHaveLength(200);
    expect(replySubject('Re: Cannot log in')).toBe('Re: Cannot log in');
    expect(replySubject('Help requested: billing')).toBe('Re: Help requested: billing');
  });
});

describe("a ticket's secret", () => {
  it('opens only its own ticket', () => {
    const token = newTicketToken();
    expect(token).toMatch(/^[A-Za-z0-9_-]{43}$/);
    expect(newTicketToken()).not.toBe(token);
    const hash = hashTicketToken(token);
    expect(hash).toMatch(/^[0-9a-f]{64}$/);
    expect(ticketTokenMatches(hash, token)).toBe(true);
    expect(ticketTokenMatches(hash, newTicketToken())).toBe(false);
    expect(ticketTokenMatches(hash, undefined)).toBe(false);
    expect(ticketTokenMatches(null, token)).toBe(false);
    expect(ticketTokenMatches(hash, 'short')).toBe(false);
  });

  it('decides who is the customer: the account, or the secret, never both and never an email', () => {
    const token = newTicketToken();
    const visitor = { userId: null, customerTokenHash: hashTicketToken(token) };
    const signedIn = { userId: 'u1', customerTokenHash: null };
    const byEmail = { userId: null, customerTokenHash: null };
    expect(customerMayAccess(visitor, { userId: null, token })).toBe(true);
    expect(customerMayAccess(visitor, { userId: null, token: undefined })).toBe(false);
    expect(customerMayAccess(signedIn, { userId: 'u1', token: undefined })).toBe(true);
    expect(customerMayAccess(signedIn, { userId: 'u2', token })).toBe(false);
    expect(customerMayAccess(signedIn, { userId: null, token })).toBe(false);
    expect(customerMayAccess(byEmail, { userId: null, token })).toBe(false);
    expect(customerMayAccess(byEmail, { userId: 'u1', token })).toBe(false);
  });
});

describe('what goes out', () => {
  it("mints Message-IDs in the tenant's own domain", () => {
    expect(newSupportMessageId('support@oxy.so')).toMatch(/^<[0-9a-f-]{36}@oxy\.so>$/);
  });

  it('retries a slow or failing Oxy and gives up on a refusal', () => {
    for (const status of [null, 408, 429, 500, 502, 503])
      expect(isPermanentMailStatus(status)).toBe(false);
    for (const status of [400, 401, 403, 404, 422])
      expect(isPermanentMailStatus(status)).toBe(true);
  });

  it("keeps a message's lines and drops what is invisible", () => {
    expect(untrustedMultilineText('a\r\nb\u200b \n\n\n\nc\u202e', 100)).toBe('a\nb\n\nc');
    expect(untrustedMultilineText('x'.repeat(50), 10)).toHaveLength(10);
    expect(untrustedMultilineText(42, 10)).toBe('');
  });
});
