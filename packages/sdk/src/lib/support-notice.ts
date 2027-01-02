/**
 * The words a support chat always shows (`GemieSupport`), in each language of Oxy's sites: that the
 * person is talking to an AI, and the way to a human. The first is a legal disclosure, so they have a
 * table with every language whole, instead of the chat's copy, which is English and Spanish.
 */

/**
 * The version of the AI notice, sent with every turn for the audit trail (EU AI Act, Art. 50). Change
 * it with the words of `notice`.
 */
export const AI_NOTICE_VERSION = '2027-01-v2';

interface SupportCopy {
  /** `{name}` is the gemie. */
  readonly notice: string;
  readonly talkToPerson: string;
}

export const SUPPORT_COPY = {
  ar: {
    notice: 'أنت تتحدث مع {name}، مساعد ذكي اصطناعي، وليس مع شخص.',
    talkToPerson: 'التحدث مع شخص',
  },
  bn: {
    notice: 'আপনি এআই সহকারী {name}-এর সঙ্গে কথা বলছেন, কোনো মানুষের সঙ্গে নয়।',
    talkToPerson: 'একজন মানুষের সঙ্গে কথা বলুন',
  },
  ca: {
    notice: 'Estàs parlant amb {name}, un assistent d’IA, no amb una persona.',
    talkToPerson: 'Parla amb una persona',
  },
  de: {
    notice: 'Sie sprechen mit {name}, einem KI-Assistenten, nicht mit einem Menschen.',
    talkToPerson: 'Mit einem Menschen sprechen',
  },
  en: {
    notice: 'You are talking to {name}, an AI assistant, not a person.',
    talkToPerson: 'Talk to a person',
  },
  es: {
    notice: 'Estás hablando con {name}, un asistente de IA, no con una persona.',
    talkToPerson: 'Hablar con una persona',
  },
  fr: {
    notice: 'Vous parlez à {name}, un assistant IA, pas à une personne.',
    talkToPerson: 'Parler à une personne',
  },
  hi: {
    notice: 'आप एआई सहायक {name} से बात कर रहे हैं, किसी इंसान से नहीं।',
    talkToPerson: 'किसी इंसान से बात करें',
  },
  id: {
    notice: 'Anda sedang berbicara dengan {name}, asisten AI, bukan manusia.',
    talkToPerson: 'Bicara dengan manusia',
  },
  it: {
    notice: 'Stai parlando con {name}, un assistente IA, non con una persona.',
    talkToPerson: 'Parla con una persona',
  },
  ja: {
    notice: 'AIアシスタントの{name}と会話しています。人間ではありません。',
    talkToPerson: '担当者と話す',
  },
  ko: {
    notice: '지금 대화 상대는 사람이 아닌 AI 어시스턴트, {name}입니다.',
    talkToPerson: '상담원과 대화하기',
  },
  pt: {
    notice: 'Você está falando com {name}, um assistente de IA, não com uma pessoa.',
    talkToPerson: 'Falar com uma pessoa',
  },
  ru: {
    notice: 'Вы общаетесь с {name}, ИИ-ассистентом, а не с человеком.',
    talkToPerson: 'Поговорить с человеком',
  },
  zh: {
    notice: '您正在与 AI 助手 {name} 对话，而不是真人。',
    talkToPerson: '联系真人',
  },
} as const satisfies Record<string, SupportCopy>;

/** The words in the language of `locale` (a BCP 47 tag), English for any other. */
export function supportCopy(locale: string, name: string): SupportCopy {
  const language = locale.toLowerCase().split('-')[0] as keyof typeof SUPPORT_COPY;
  const copy: SupportCopy = Object.hasOwn(SUPPORT_COPY, language)
    ? SUPPORT_COPY[language]
    : SUPPORT_COPY.en;
  return { ...copy, notice: copy.notice.replace('{name}', () => name) };
}
