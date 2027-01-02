/**
 * How a customer gets back into a ticket they opened, and nobody else does.
 *
 * - A signed-in person reaches exactly the tickets whose `user_id` is their verified account.
 * - A visitor reaches exactly the ticket whose secret they were handed when they asked for a person:
 *   32 random bytes, kept by the widget for the tab, stored here only as a SHA-256 (the secret has
 *   enough entropy that a plain hash is the right tool). The widget's session id is NOT a secret and
 *   opens nothing; neither does an email address, whoever claims to own it.
 * - A ticket opened by email has neither, so no widget or token reaches it.
 *
 * Every refusal is the same 404 as a ticket that does not exist.
 */
import { createHash, randomBytes, timingSafeEqual } from 'node:crypto';

export function newTicketToken(): string {
  return randomBytes(32).toString('base64url');
}

export function hashTicketToken(token: string): string {
  return createHash('sha256').update(token).digest('hex');
}

const TOKEN_SHAPE = /^[A-Za-z0-9_-]{43}$/;

export function ticketTokenMatches(
  storedHash: string | null,
  presented: string | undefined,
): boolean {
  if (!storedHash || !presented || !TOKEN_SHAPE.test(presented)) return false;
  const a = Buffer.from(storedHash, 'hex');
  const b = Buffer.from(hashTicketToken(presented), 'hex');
  return a.length === b.length && timingSafeEqual(a, b);
}

export interface TicketOwnership {
  userId: string | null;
  customerTokenHash: string | null;
}

/** May this caller read and write this ticket as its customer? */
export function customerMayAccess(
  ticket: TicketOwnership,
  caller: { userId: string | null; token: string | undefined },
): boolean {
  if (ticket.userId !== null) return caller.userId !== null && caller.userId === ticket.userId;
  return ticketTokenMatches(ticket.customerTokenHash, caller.token);
}
