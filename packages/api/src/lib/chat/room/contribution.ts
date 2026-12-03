import { isDeepStrictEqual } from 'node:util';
import type { ToolInvocation } from '../../../domain/conversation.js';
import type { TranscriptRow } from './engine.js';
import { textOf } from './transcript.js';

const fold = (text: string) => text.normalize('NFKD').replace(/\p{M}/gu, '').toLowerCase();
const wordsOf = (text: string) =>
  fold(text).match(/[$€£]?[+-]?\p{N}+(?:[.,:]\p{N}+)*|[\p{L}][\p{L}\p{N}]*/gu) ?? [];

// Keep this list to standalone social phrases. A sentence that also delivers information
// must reach the fact comparison (or be considered on its merits by the selector).
const acknowledgements = new Set([
  'agreed',
  'i agree',
  'i concur',
  'sounds good',
  'got it',
  'understood',
  'acknowledged',
  'okay',
  'ok',
  'indeed',
  'thanks',
  'thank you',
  'thanks that was all',
  'thanks that s all',
  'you re welcome',
  'you are welcome',
  'hello',
  'hi',
  'de acuerdo',
  'estoy de acuerdo',
  'entendido',
  'entendida',
  'vale',
  'gracias',
  'gracias era eso',
  'gracias era todo',
  'de nada',
  'hola',
]);

export function isAcknowledgement(text: string): boolean {
  const clauses = text
    .split(/[.!?,;\n]+/u)
    .map((part) => wordsOf(part).join(' '))
    .filter(Boolean);
  return clauses.length === 0 || clauses.every((clause) => acknowledgements.has(clause));
}

// Only clear lexical equivalents. Preserve negation, quantities, names and distinctive words
// so that corrections and two different facts containing the same number survive the backstop.
const aliases = new Map([
  ['closes', 'close'],
  ['closing', 'close'],
  ['shuts', 'close'],
  ['shut', 'close'],
  ['cierra', 'close'],
  ['cierre', 'close'],
  ['recinto', 'venue'],
  ['opens', 'open'],
  ['opening', 'open'],
  ['abre', 'open'],
  ['apertura', 'open'],
  ['departs', 'depart'],
  ['leaves', 'depart'],
  ['departure', 'depart'],
  ['sale', 'depart'],
  ['salida', 'depart'],
  ['traslado', 'shuttle'],
  ['ends', 'end'],
  ['finishes', 'end'],
  ['termina', 'end'],
  ['acaba', 'end'],
  ['montaje', 'setup'],
]);

const grammar = new Set(['a', 'an', 'the', 'is', 'at', 'el', 'la', 'los', 'las', 'en']);
const hours = [
  'zero|cero',
  'one|una',
  'two|dos',
  'three|tres',
  'four|cuatro',
  'five|cinco',
  'six|seis',
  'seven|siete',
  'eight|ocho',
  'nine|nueve',
  'ten|diez',
  'eleven|once',
  'twelve|doce',
];
const clockWords = new Map(
  hours.flatMap((forms, hour) => forms.split('|').map((form) => [form, hour])),
);
const clockPattern = new RegExp(
  String.raw`\b(?:(at|a las?)\s+)?(${hours.join('|')}|[0-9]{1,2})(?::([0-5][0-9]))?(?:\s*(a\.?\s?m\.?|p\.?\s?m\.?|de la (?:manana|tarde|noche)))?\b`,
  'gu',
);

function factWords(text: string): string[] {
  const clocks = fold(text).replace(clockPattern, (match, prefix, hourText, minuteText, period) => {
    if (!prefix && !minuteText && !period) return match;
    const hour = clockWords.get(hourText) ?? Number(hourText);
    if (hour > 23 || (period && (hour < 1 || hour > 12))) return match;
    const minute = Number(minuteText ?? 0);
    if (period) {
      const pm = period.startsWith('p') || period.endsWith('tarde') || period.endsWith('noche');
      return `clock${((hour % 12) + (pm ? 12 : 0)) * 60 + minute}`;
    }
    // An unqualified spoken hour may agree with the same hour in a known clock time.
    // Unambiguous 24-hour times and explicit AM/PM never compare across different times.
    return minuteText || hour > 12 ? `clock${hour * 60 + minute}` : `hour${(hour % 12) * 60}`;
  });
  return wordsOf(clocks)
    .filter((word) => !grammar.has(word))
    .map((word) => aliases.get(word) ?? word);
}

const isClock = (word: string) => /^(?:clock|hour)\d+$/u.test(word);

function sameClock(left: string, right: string): boolean {
  if (left === right) return true;
  const [unqualified, explicit] = left.startsWith('hour') ? [left, right] : [right, left];
  return (
    unqualified.startsWith('hour') &&
    explicit.startsWith('clock') &&
    Number(unqualified.slice(4)) === Number(explicit.slice(5)) % (12 * 60)
  );
}

function sameFact(left: string[], right: string[]): boolean {
  if (left.length !== right.length || left.length < 2) return false;
  if (left.every((word, index) => word === right[index])) return true;
  const leftClocks = left.filter(isClock);
  const rightClocks = right.filter(isClock);
  // Move a single time across a sentence only when both subject and predicate still match.
  // Reordering several times could swap what they refer to.
  if (left.length < 3 || leftClocks.length !== 1 || rightClocks.length !== 1) return false;
  const [leftClock] = leftClocks;
  const [rightClock] = rightClocks;
  const rightWords = right.filter((word) => !isClock(word));
  return (
    !!leftClock &&
    !!rightClock &&
    sameClock(leftClock, rightClock) &&
    left.filter((word) => !isClock(word)).every((word, index) => word === rightWords[index])
  );
}

// Sentence boundaries exclude punctuation within clock times, decimals and abbreviations.
const separateClauses = /[!?;\n]+|(?<!\b[aApP]|\b[mM])\.(?=\s|$)/u;

/** Match facts against the person's request and the replies already posted for that request. */
export function isRedundantContribution(draft: string, previous: readonly string[]): boolean {
  const known = previous
    .flatMap((text) => [text, ...text.split(separateClauses)])
    .map((text) => ({
      words: wordsOf(text).join(' '),
      facts: factWords(text),
    }));
  const repeats = (text: string) => {
    const words = wordsOf(text).join(' ');
    const facts = factWords(text);
    return known.some((prior) => words === prior.words || sameFact(facts, prior.facts));
  };
  if (isAcknowledgement(draft) || repeats(draft)) return true;
  return draft.split(separateClauses).every((part) => isAcknowledgement(part) || repeats(part));
}

export function currentRoomTexts(
  trigger: TranscriptRow | undefined,
  replies: readonly TranscriptRow[],
) {
  return [
    textOf(trigger?.content),
    ...replies.filter((row) => row.role === 'assistant').map((row) => textOf(row.content)),
  ];
}

// A new visible artifact can be substantive even when its introductory text is the same.
// Compare the canvas payload, ignoring server-generated identities and other tool output.
export function hasNewCanvas(
  draft: readonly ToolInvocation[],
  previous: readonly TranscriptRow[],
): boolean {
  const canvases = (calls: readonly ToolInvocation[]) =>
    calls.flatMap((call) => {
      if (
        call?.toolName !== 'canvas' ||
        call.state !== 'result' ||
        !call.result ||
        typeof call.result !== 'object'
      )
        return [];
      const { type, title, data } = call.result as {
        type?: unknown;
        title?: unknown;
        data?: unknown;
      };
      return typeof type === 'string' && typeof title === 'string' ? [{ type, title, data }] : [];
    });
  const known = previous.flatMap((row) => canvases(row.toolInvocations ?? []));
  return canvases(draft).some((canvas) => !known.some((prior) => isDeepStrictEqual(canvas, prior)));
}
