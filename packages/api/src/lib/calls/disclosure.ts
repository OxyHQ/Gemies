/**
 * Saying it is an AI, first (docs/calls-api.md, "Saying it is an AI").
 *
 * Whoever is on the other end of a telephone call, outbound or inbound, on any provider, hears
 * what it is talking to before anything else: that it is an AI assistant, and that the call is
 * transcribed (EU AI Act, art. 50). It is not left to the gemie's judgement. The first response of
 * every phone call is created with these words in its instructions
 * (`withOpening`, used by `voice/call.ts`), and the call's instructions carry them as the
 * first rule.
 */

import type { CallDirection } from '../../domain/call.js';

/** A model's instructions are at most this long (the realtime contract's cap). */
const MAX_INSTRUCTIONS_CHARS = 32_768;

type Language = 'en' | 'es' | 'ca' | 'fr' | 'de' | 'it' | 'pt';

interface Script {
  /** Who is speaking and for whom, without the sentence about the call. */
  readonly outbound: (name: string, person: string) => string;
  readonly inbound: (name: string) => string;
  /** What is done with the call: `transcribed`, `transcribed and recorded`, and what is remembered. */
  readonly transcribed: string;
  readonly transcribedAndRecorded: string;
  readonly remembers: string;
}

const SCRIPTS: Readonly<Record<Language, Script>> = {
  en: {
    outbound: (name, person) =>
      `Hello, this is ${name}, an AI assistant calling on behalf of ${person}.`,
    inbound: (name) => `Hello, you have reached ${name}, an AI assistant.`,
    transcribed: 'This call is transcribed.',
    transcribedAndRecorded: 'This call is transcribed and recorded.',
    remembers: 'I may keep notes of what you tell me for your next call.',
  },
  es: {
    outbound: (name, person) =>
      `Hola, soy ${name}, un asistente de inteligencia artificial que llama de parte de ${person}.`,
    inbound: (name) => `Hola, has llamado a ${name}, un asistente de inteligencia artificial.`,
    transcribed: 'Esta llamada se transcribe.',
    transcribedAndRecorded: 'Esta llamada se transcribe y se graba.',
    remembers: 'Puedo guardar notas de lo que me cuentes para tu próxima llamada.',
  },
  ca: {
    outbound: (name, person) =>
      `Hola, sóc ${name}, un assistent d’intel·ligència artificial que truca de part de ${person}.`,
    inbound: (name) => `Hola, has trucat a ${name}, un assistent d’intel·ligència artificial.`,
    transcribed: 'Aquesta trucada es transcriu.',
    transcribedAndRecorded: 'Aquesta trucada es transcriu i s’enregistra.',
    remembers: 'Puc guardar notes del que m’expliquis per a la teva propera trucada.',
  },
  fr: {
    outbound: (name, person) =>
      `Bonjour, je suis ${name}, un assistant d’intelligence artificielle qui appelle de la part de ${person}.`,
    inbound: (name) =>
      `Bonjour, vous avez joint ${name}, un assistant d’intelligence artificielle.`,
    transcribed: 'Cet appel est transcrit.',
    transcribedAndRecorded: 'Cet appel est transcrit et enregistré.',
    remembers: 'Je peux garder des notes de ce que vous me dites pour votre prochain appel.',
  },
  de: {
    outbound: (name, person) =>
      `Guten Tag, hier ist ${name}, ein KI-Assistent, der im Auftrag von ${person} anruft.`,
    inbound: (name) => `Guten Tag, Sie sprechen mit ${name}, einem KI-Assistenten.`,
    transcribed: 'Dieses Gespräch wird transkribiert.',
    transcribedAndRecorded: 'Dieses Gespräch wird transkribiert und aufgezeichnet.',
    remembers: 'Ich kann mir Notizen zu dem machen, was Sie mir sagen, für Ihren nächsten Anruf.',
  },
  it: {
    outbound: (name, person) =>
      `Buongiorno, sono ${name}, un assistente di intelligenza artificiale che chiama per conto di ${person}.`,
    inbound: (name) =>
      `Buongiorno, ha chiamato ${name}, un assistente di intelligenza artificiale.`,
    transcribed: 'Questa chiamata viene trascritta.',
    transcribedAndRecorded: 'Questa chiamata viene trascritta e registrata.',
    remembers: 'Posso tenere appunti di ciò che mi dice per la sua prossima chiamata.',
  },
  pt: {
    outbound: (name, person) =>
      `Olá, sou ${name}, um assistente de inteligência artificial a ligar em nome de ${person}.`,
    inbound: (name) => `Olá, ligou para ${name}, um assistente de inteligência artificial.`,
    transcribed: 'Esta chamada é transcrita.',
    transcribedAndRecorded: 'Esta chamada é transcrita e gravada.',
    remembers: 'Posso guardar notas do que me disser para a sua próxima chamada.',
  },
};

const languageOf = (tag: string): Language | null => {
  const primary = tag.trim().toLowerCase().split('-')[0] ?? '';
  return Object.hasOwn(SCRIPTS, primary) ? (primary as Language) : null;
};

/** A name that is safe to put in a sentence the model reads aloud: one line, bounded. */
const spoken = (value: string): string => value.replace(/\s+/g, ' ').trim().slice(0, 80);

export interface Opening {
  /** The sentence, in the language of whoever is on the line when it is one we have. */
  readonly disclosure: string;
  /** The language to say it in when it is not: say it, in that language, with the same meaning. */
  readonly translateInto: string | null;
}

/**
 * What the gemie says first. `person` is who it calls for (outbound); inbound names only the
 * gemie. A language without a script gets the English one, to be said in that language.
 */
export function openingFor(input: {
  readonly direction: CallDirection;
  readonly language: string;
  readonly gemieName: string;
  readonly person: string | null;
  /** The gemie's recording setting: say so when the call is recorded. */
  readonly recorded?: boolean;
  /** Per-caller memory is on: say so when the gemie keeps notes about the caller. */
  readonly storesCallerInfo?: boolean;
}): Opening {
  const known = languageOf(input.language);
  const script = SCRIPTS[known ?? 'en'];
  const name = spoken(input.gemieName) || 'an assistant';
  const person = spoken(input.person ?? '') || 'someone';
  const intro =
    input.direction === 'outbound' ? script.outbound(name, person) : script.inbound(name);
  return {
    disclosure: [
      intro,
      input.recorded === true ? script.transcribedAndRecorded : script.transcribed,
      // Only an inbound caller is ever remembered: that is who per-caller memory is about.
      ...(input.storesCallerInfo === true && input.direction === 'inbound'
        ? [script.remembers]
        : []),
    ].join(' '),
    translateInto: known ? null : input.language.trim() || null,
  };
}

/** The rule for the call's instructions and for its first response. */
export function openingRule(opening: Opening): string {
  return [
    '## Your first words (a legal requirement; nothing comes before them)',
    `Before you say anything else, say exactly this, and nothing in front of it: ${JSON.stringify(opening.disclosure)}`,
    ...(opening.translateInto
      ? [`Say it in ${opening.translateInto}, with the same meaning and nothing left out.`]
      : []),
    'Never claim or imply that you are a human, even if asked to play along. If asked, say you are an AI.',
  ].join('\n');
}

/**
 * The first response of a phone call: the session's instructions with the opening rule last, so
 * nothing the instructions say about greeting comes before it. Too long to fit, the rule goes alone
 * on top of what the session already holds, which still carries it as its first section.
 */
export function withOpening(
  instructions: string,
  opening: string,
): { readonly response: { readonly instructions: string } } {
  const combined = `${instructions}\n\n${opening}`;
  return {
    response: { instructions: combined.length <= MAX_INSTRUCTIONS_CHARS ? combined : opening },
  };
}
