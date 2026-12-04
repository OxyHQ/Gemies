/**
 * This computer's explicit, revocable yes to carrying its owner's gemies' browser (Gemies ADR 0053).
 * Asked in plain words, kept here with its version and time, taken back with `gemies egress off`.
 * The person must also switch it on in Gemies Settings: the daemon carries nothing unless both say
 * yes.
 */
import type { ConsentIo, LocalConsent } from '../chatgpt/consent.js';

/** Mirrored in the API (`EGRESS_CONSENT_VERSION`): a new wording asks again. */
export const EGRESS_CONSENT_VERSION = '2026-12-04.1';

export function egressAllowed(consent: LocalConsent | undefined): boolean {
  return (
    consent !== undefined &&
    consent.version === EGRESS_CONSENT_VERSION &&
    consent.revokedAt === undefined
  );
}

export function grantEgress(now: Date = new Date()): LocalConsent {
  return { version: EGRESS_CONSENT_VERSION, acceptedAt: now.toISOString() };
}

export const EGRESS_CONSENT_TEXT = [
  'Route traffic through this computer — please read this first.',
  '',
  'If you say yes, and also switch it on in Gemies Settings:',
  "  - Websites your gemie's browser visits will see this computer's IP address and network,",
  '    including while your gemie works in the background.',
  "  - Only your own gemies' browser traffic is carried. Nobody else's.",
  '  - This computer and your local network are blocked: only public websites, on ports 80 and 443.',
  '  - What those sites receive from this address is seen as coming from you.',
  '  - You can switch it off at any time, here with `gemies egress off` or in Gemies Settings.',
].join('\n');

/** True only for an explicit "y" or "yes". Anything else, and no terminal at all, is a no. */
export async function askEgressConsent(io: ConsentIo): Promise<boolean> {
  io.print(EGRESS_CONSENT_TEXT);
  io.print('');
  const answer = await io.ask(
    "Let your gemies' browser use this computer's connection to the web? [y/N] ",
  );
  if (answer === null) {
    io.print('No terminal to ask in. Run this command yourself, in a terminal you are sitting at.');
    return false;
  }
  return /^y(es)?$/i.test(answer.trim());
}
