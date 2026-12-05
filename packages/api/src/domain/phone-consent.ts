/**
 * Consent to be called (docs/calls-api.md, "Consent to be called"): what counts as somebody
 * withdrawing it. Pure, so the phrases are tested in one place.
 *
 * Revoking is immediate: the first time the other end says it, on any call with that gemie, the
 * consent is revoked and the call winds down. A phrase that merely contains the word "stop" does not
 * count ("I can't stop laughing"); "stop" counts only as the whole of what was said, or inside a
 * request to stop calling.
 */

/** Phrases that mean "do not call me again", in the languages the gemie speaks. */
const STOP_PHRASES: readonly RegExp[] = [
  // English
  /\b(?:stop|quit|cease)\s+(?:calling|phoning|ringing|contacting)\b/,
  /\bdo(?:n'?t| not)\s+(?:call|phone|ring|contact)\s+(?:me|us)\b/,
  /\bdo(?:n'?t| not)\s+call\s+(?:again|anymore|any more)\b/,
  /\b(?:take|remove)\s+(?:me|my number)\s+(?:off|from)\b/,
  /\bnever\s+call\s+(?:me\s+)?again\b/,
  // Spanish
  /\bno\s+me\s+(?:llames?|llamen|llaméis|llamáis|vuelvas?\s+a\s+llamar|vuelvan\s+a\s+llamar)\b/,
  /\b(?:deja|dejen|dejad)\s+de\s+llamar(?:me)?\b/,
  /\bno\s+(?:vuelvas|vuelvan|volváis)\s+a\s+llamar(?:me)?\b/,
  /\b(?:borra|borren|elimina|eliminen)\s+(?:mi|me)\b.*\b(?:lista|número|numero)\b/,
  // Catalan
  /\bno\s+(?:em|ens)\s+(?:truquis|truqueu|tornis\s+a\s+trucar|torneu\s+a\s+trucar)\b/,
  /\b(?:deixa|deixeu)\s+de\s+trucar(?:-me)?\b/,
  // French
  /\bne\s+m['’]?\s*appel(?:ez|e|er|le|lez)\s+(?:plus|pas)\b/,
  /\b(?:arr[eê]te|arr[eê]tez)\s+(?:de\s+)?(?:m['’]?\s*)?appeler\b/,
  // German
  /\bruf(?:t)?\s+(?:mich|uns)\s+(?:bitte\s+)?nicht\s+(?:mehr\s+)?an\b/,
  /\bnicht\s+mehr\s+anrufen\b/,
  // Italian
  /\bnon\s+(?:chiamarmi|chiamatemi|chiamarci)\b/,
  /\bnon\s+(?:mi|ci)\s+(?:chiamare|chiamate|chiamar)\b/,
  /\b(?:smetti|smettete)\s+di\s+chiamar(?:mi|ci)?\b/,
  // Portuguese
  /\bn[aã]o\s+(?:me\s+)?(?:ligue|liguem|telefone|telefonem)\b/,
  /\bn[aã]o\s+me\s+(?:ligue|ligues)\s+mais\b/,
  /\bpare(?:m)?\s+de\s+(?:me\s+)?ligar\b/,
];

/** What was said, without case, accents' variants of punctuation or extra space. */
const normalise = (text: string): string =>
  text
    .toLowerCase()
    .replace(/[“”"«»]/g, '')
    .replace(/\s+/g, ' ')
    .trim();

/** Single words that, said on their own, mean stop. */
const STOP_ALONE = new Set([
  'stop',
  'stop it',
  'stop please',
  'please stop',
  'para',
  'para ya',
  'basta',
  'stoppt',
  'arrêtez',
  'arrêtez-vous',
  'arrête',
  'basta così',
  'pare',
  'pare por favor',
  'atura',
]);

export function isStopRequest(text: string): boolean {
  const said = normalise(text)
    .replace(/[.!?¡¿,;:]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
  if (said === '') return false;
  if (STOP_ALONE.has(said)) return true;
  return STOP_PHRASES.some((phrase) => phrase.test(said));
}

/** Evidence of how a consent was given. Stored with the row, never a secret. */
export type ConsentEvidence =
  | {
      readonly kind: 'inbound_call';
      readonly callId: string;
      readonly provider: string;
      readonly attestation: string;
    }
  | {
      readonly kind: 'app_confirm';
      readonly accountId: string;
      /** How the number was shown to be theirs: `verified_caller_id` or `sms_code`. */
      readonly via: 'verified_caller_id' | 'sms_code';
    };

export const CONSENT_REFUSAL_TEXT = 'This number has not agreed to receive a call from this gemie.';
