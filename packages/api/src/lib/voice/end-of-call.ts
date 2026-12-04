/**
 * Whether what the person just said wraps the call up ("ya hablamos", "hablamos luego", "bye"), so
 * the gemie says goodbye and hangs up on its own (docs/calls-api.md, "Ending a call").
 *
 * Deterministic on purpose: a call that hangs up on somebody mid-thought is worse than one they have
 * to end themselves, so the rule is strict. What they said is read in clauses; the LAST ones must be
 * made of farewells and small talk and nothing else. "Vale, hablamos luego" ends the call;
 * "de eso ya hablamos", "nice to see you", "I have to go to the bank" and "¿nos vemos mañana?" do
 * not, because something besides a goodbye is in the clause, or it is a question.
 */

/** Goodbyes, lower case, without accents or apostrophes. */
const FAREWELLS = [
  // Spanish
  'adios',
  'adiosito',
  'chao',
  'chau',
  'hasta luego',
  'hasta pronto',
  'hasta manana',
  'hasta la proxima',
  'hasta la vista',
  'hasta otra',
  'nos vemos',
  'nos hablamos',
  'ya nos hablamos',
  'ya nos vemos',
  'ya hablamos',
  'ya hablaremos',
  'hablamos luego',
  'hablamos despues',
  'hablamos manana',
  'hablamos pronto',
  'hablamos mas tarde',
  'hablamos otro dia',
  'hablamos en otro momento',
  'luego hablamos',
  'despues hablamos',
  'manana hablamos',
  'te dejo',
  'tengo que colgar',
  'voy a colgar',
  'puedes colgar',
  'ya puedes colgar',
  'cuelga',
  'cuelga ya',
  // English
  'bye',
  'bye bye',
  'goodbye',
  'good bye',
  'goodnight',
  'good night',
  'see you',
  'see ya',
  'see you later',
  'see you soon',
  'see you tomorrow',
  'ill see you',
  'talk later',
  'talk soon',
  'talk to you later',
  'talk to you soon',
  'talk to you tomorrow',
  'ill talk to you later',
  'we can talk later',
  'lets talk later',
  'speak soon',
  'speak later',
  'speak to you later',
  'speak to you soon',
  'catch you later',
  'gotta go',
  'i gotta go',
  'i have to go',
  'i need to go',
  'ive got to go',
  'hang up',
  'hang up now',
  'you can hang up',
  'you can hang up now',
  // Catalan
  'adeu',
  'fins despres',
  'fins aviat',
  'fins dema',
  'ja parlem',
  'parlem despres',
  'ens veiem',
  // Portuguese
  'tchau',
  'ate logo',
  'ate mais',
  'ate amanha',
  'falamos depois',
  // French
  'au revoir',
  'a bientot',
  'a plus tard',
  'a demain',
  // Italian
  'arrivederci',
  'ci sentiamo',
  'a presto',
  'a domani',
  // German
  'tschuss',
  'auf wiedersehen',
  'bis spater',
  'bis bald',
] as const;

/**
 * What may sit beside a goodbye without changing what the sentence is. Whole phrases: "de", "eso"
 * or "that" on their own are not small talk, so "de eso ya hablamos" stays a sentence about
 * something.
 */
const SMALL_TALK = [
  // Spanish
  'ok',
  'okay',
  'vale',
  'venga',
  'bueno',
  'pues',
  'entonces',
  'nada',
  'nada mas',
  'eso es todo',
  'por ahora',
  'ya',
  'y',
  'si',
  'no',
  'claro',
  'listo',
  'perfecto',
  'genial',
  'de acuerdo',
  'gracias',
  'muchas gracias',
  'muchisimas gracias',
  'gracias por todo',
  'luego',
  'despues',
  'pronto',
  'manana',
  'otro rato',
  'otro dia',
  'que tengas un buen dia',
  'que tengas buen dia',
  'que te vaya bien',
  'que vaya bien',
  'cuidate',
  'amigo',
  'amiga',
  'tio',
  // English
  'yeah',
  'yes',
  'alright',
  'all right',
  'right',
  'well',
  'then',
  'so',
  'cool',
  'great',
  'perfect',
  'thanks',
  'thanks so much',
  'thanks a lot',
  'thank you',
  'thank you so much',
  'thank you very much',
  'thats it',
  'thats all',
  'thats it for now',
  'thats all for now',
  'for now',
  'later',
  'soon',
  'tomorrow',
  'tonight',
  'and',
  'now',
  'have a good one',
  'have a good day',
  'have a good night',
  'have a good evening',
  'have a good weekend',
  'have a nice day',
  'have a nice weekend',
  'take care',
  'man',
  'buddy',
  // Catalan, Portuguese, French, Italian, German
  'vinga',
  'merci',
  'doncs',
  'entao',
  'obrigado',
  'obrigada',
  'allez',
  'ciao',
  'danke',
] as const;

const phrases = (list: readonly string[], farewell: boolean) =>
  list.map((phrase) => ({ words: phrase.split(' '), farewell }));

const PHRASES = [...phrases(FAREWELLS, true), ...phrases(SMALL_TALK, false)];

/** Lower case, accents and apostrophes gone, so one spelling matches. */
function fold(text: string): string {
  return text
    .normalize('NFD')
    .replace(/\p{Diacritic}/gu, '')
    .toLowerCase()
    .replace(/['’]/g, '');
}

const words = (text: string): string[] => text.split(/[^\p{L}\p{N}]+/u).filter(Boolean);

/**
 * Read a clause as farewells, small talk and the gemie's name only. `null` when something else is
 * in it; otherwise whether a farewell is among them.
 */
function readClause(clause: readonly string[], names: ReadonlySet<string>): boolean | null {
  // `reached[i]`: the first i words can be read, and whether one reading holds a farewell.
  const reached: (boolean | undefined)[] = [false];
  const mark = (at: number, farewell: boolean) => {
    reached[at] = reached[at] === true || farewell;
  };
  for (let at = 0; at < clause.length; at++) {
    const farewellSoFar = reached[at];
    if (farewellSoFar === undefined) continue;
    if (names.has(clause[at]!)) mark(at + 1, farewellSoFar);
    for (const phrase of PHRASES)
      if (phrase.words.every((part, index) => clause[at + index] === part))
        mark(at + phrase.words.length, farewellSoFar || phrase.farewell);
  }
  return reached[clause.length] ?? null;
}

/**
 * Whether this utterance ends in a goodbye. `names` are what the person may call the gemie
 * ("adiós Pepe").
 */
export function isFarewell(utterance: string, names: readonly string[] = []): boolean {
  const folded = fold(utterance).trim();
  // Asking is not leaving: "¿nos vemos mañana?" waits for an answer.
  if (/\?[\s"')\]]*$/.test(folded)) return false;
  const known = new Set(names.flatMap((name) => words(fold(name))));
  const clauses = folded
    .split(/[.!?;,:…]+/u)
    .map(words)
    .filter((clause) => clause.length > 0);
  let farewell = false;
  for (let index = clauses.length - 1; index >= 0; index--) {
    const read = readClause(clauses[index]!, known);
    if (read === null) return farewell;
    farewell ||= read;
  }
  return farewell;
}
