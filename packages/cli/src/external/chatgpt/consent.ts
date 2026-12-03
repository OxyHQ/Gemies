/**
 * The person's explicit, revocable opt-in to have their own ChatGPT plan answer their own Gemies
 * turns (Gemies ADR 0047). It is asked in plain words before anything is redeemed, kept here with
 * its version and time, and revocable at any moment here (`gemies consent --revoke`) or in Gemies
 * Settings. The daemon serves a turn only while it is active here AND Gemies last said it is active.
 */

/** Mirrored in the API (`CHATGPT_CONSENT_VERSION`): a new version asks again. */
export const CONSENT_VERSION = '2026-12-03.1';

export interface LocalConsent {
  readonly version: string;
  /** ISO time the person said yes. */
  readonly acceptedAt: string;
  /** ISO time they took it back here; absent while it stands. */
  readonly revokedAt?: string;
}

/** Whether a turn may be served on this computer's say-so. */
export function consentActive(consent: LocalConsent | undefined): boolean {
  return (
    consent !== undefined && consent.version === CONSENT_VERSION && consent.revokedAt === undefined
  );
}

export function grantConsent(now: Date = new Date()): LocalConsent {
  return { version: CONSENT_VERSION, acceptedAt: now.toISOString() };
}

export function revokeConsent(
  consent: LocalConsent | undefined,
  now: Date = new Date(),
): LocalConsent | undefined {
  if (!consent) return undefined;
  return { ...consent, revokedAt: now.toISOString() };
}

export const CONSENT_TEXT = [
  'Before connecting, please read this.',
  '',
  'If you say yes, your own ChatGPT plan will answer your own Gemies turns while this daemon runs on this computer:',
  '  - Only your own one-to-one chat turns with Gemies. Nothing else: no one else’s messages, no rooms,',
  '    no scheduled or automatic work.',
  '  - Your ChatGPT sign-in stays on this computer. Gemies never sees it.',
  '  - Those answers use your ChatGPT plan’s own usage allowance.',
  '  - You can take this back at any time, in Gemies Settings or here with `gemies consent --revoke`.',
].join('\n');

export interface ConsentIo {
  /** Asks one line of the person; null when there is nobody to ask (no terminal). */
  readonly ask: (question: string) => Promise<string | null>;
  readonly print: (line: string) => void;
}

/** True only for an explicit "y" or "yes". Anything else, and no terminal at all, is a no. */
export async function askConsent(io: ConsentIo): Promise<boolean> {
  io.print(CONSENT_TEXT);
  io.print('');
  const answer = await io.ask('Let your ChatGPT plan answer your own Gemies turns? [y/N] ');
  if (answer === null) {
    io.print('No terminal to ask in. Run this command yourself, in a terminal you are sitting at.');
    return false;
  }
  return /^y(es)?$/i.test(answer.trim());
}
