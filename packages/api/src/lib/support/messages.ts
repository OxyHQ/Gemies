/**
 * What the support assistant says itself, without asking a model: a refusal that must not cost a
 * model turn, and the words for a limit reached. Each is in the 15 languages of the Oxy sites,
 * complete (`__tests__/messages.test.ts` refuses a missing key, an empty value or a lost
 * placeholder). `{name}` is the gemie's name (`SUPPORT_GEMIE_NAME`) and `{email}` the tenant's
 * support address; both are filled by `supportMessage`.
 */

export const SUPPORT_MESSAGE_LOCALES = [
  'ar',
  'bn',
  'ca',
  'de',
  'en',
  'es',
  'fr',
  'hi',
  'id',
  'it',
  'ja',
  'ko',
  'pt',
  'ru',
  'zh',
] as const;
export type SupportMessageLocale = (typeof SUPPORT_MESSAGE_LOCALES)[number];

export interface SupportMessages {
  /** A request that is not about the tenant: said instead of an answer. Carries `{name}`. */
  offTopic: string;
  /** The day's budget is spent or the service is overloaded. Carries `{email}`. */
  busy: string;
  /** The conversation reached its length limit. Carries `{email}`. */
  turnLimit: string;
}

const MESSAGES: Record<SupportMessageLocale, SupportMessages> = {
  en: {
    offTopic:
      'I’m {name}, Oxy’s support assistant, so I can only help with questions about Oxy and its products. Is there something about Oxy I can help you with?',
    busy: 'Support is very busy right now and I can’t answer more messages. Please press “Talk to a person” or write to {email}, and a teammate will get back to you.',
    turnLimit:
      'This conversation has reached its length limit. Please start a new one, or press “Talk to a person” or write to {email}.',
  },
  es: {
    offTopic:
      'Soy {name}, la asistente de soporte de Oxy, así que solo puedo ayudarte con preguntas sobre Oxy y sus productos. ¿Hay algo sobre Oxy en lo que pueda ayudarte?',
    busy: 'El soporte tiene mucha demanda ahora mismo y no puedo responder más mensajes. Pulsa «Hablar con una persona» o escribe a {email} y alguien del equipo te responderá.',
    turnLimit:
      'Esta conversación ha llegado a su límite de longitud. Empieza una nueva, o pulsa «Hablar con una persona» o escribe a {email}.',
  },
  ca: {
    offTopic:
      'Sóc {name}, l’assistent de suport d’Oxy, així que només et puc ajudar amb preguntes sobre Oxy i els seus productes. Hi ha alguna cosa sobre Oxy en què et pugui ajudar?',
    busy: 'El suport té molta demanda ara mateix i no puc respondre més missatges. Prem «Parla amb una persona» o escriu a {email} i algú de l’equip et respondrà.',
    turnLimit:
      'Aquesta conversa ha arribat al seu límit de longitud. Comença’n una de nova, o prem «Parla amb una persona» o escriu a {email}.',
  },
  fr: {
    offTopic:
      'Je suis {name}, l’assistante du support d’Oxy : je ne peux donc répondre qu’aux questions sur Oxy et ses produits. Puis-je vous aider sur un sujet lié à Oxy ?',
    busy: 'Le support est très sollicité en ce moment et je ne peux pas répondre à d’autres messages. Appuyez sur « Parler à une personne » ou écrivez à {email} : un membre de l’équipe vous répondra.',
    turnLimit:
      'Cette conversation a atteint sa longueur maximale. Commencez-en une nouvelle, ou appuyez sur « Parler à une personne » ou écrivez à {email}.',
  },
  de: {
    offTopic:
      'Ich bin {name}, die Support-Assistentin von Oxy, und kann daher nur Fragen zu Oxy und seinen Produkten beantworten. Gibt es etwas rund um Oxy, wobei ich helfen kann?',
    busy: 'Der Support ist gerade stark ausgelastet und ich kann keine weiteren Nachrichten beantworten. Bitte tippe auf „Mit einem Menschen sprechen“ oder schreibe an {email}, dann meldet sich jemand aus dem Team.',
    turnLimit:
      'Diese Unterhaltung hat ihre maximale Länge erreicht. Bitte beginne eine neue, tippe auf „Mit einem Menschen sprechen“ oder schreibe an {email}.',
  },
  it: {
    offTopic:
      'Sono {name}, l’assistente di supporto di Oxy, quindi posso aiutarti solo con domande su Oxy e sui suoi prodotti. C’è qualcosa su Oxy in cui posso esserti utile?',
    busy: 'Il supporto è molto richiesto in questo momento e non posso rispondere ad altri messaggi. Premi «Parla con una persona» o scrivi a {email}: qualcuno del team ti risponderà.',
    turnLimit:
      'Questa conversazione ha raggiunto il limite di lunghezza. Iniziane una nuova, oppure premi «Parla con una persona» o scrivi a {email}.',
  },
  pt: {
    offTopic:
      'Sou {name}, a assistente de suporte da Oxy, por isso só posso ajudar com perguntas sobre a Oxy e os seus produtos. Há algo sobre a Oxy em que eu possa ajudar?',
    busy: 'O suporte está com muita procura neste momento e não consigo responder a mais mensagens. Toque em «Falar com uma pessoa» ou escreva para {email} e alguém da equipa responderá.',
    turnLimit:
      'Esta conversa atingiu o limite de extensão. Comece uma nova, ou toque em «Falar com uma pessoa» ou escreva para {email}.',
  },
  ru: {
    offTopic:
      'Я {name}, ассистент поддержки Oxy, поэтому могу помогать только с вопросами об Oxy и её продуктах. Есть ли что-то об Oxy, с чем я могу помочь?',
    busy: 'Сейчас у поддержки очень много обращений, и я не могу отвечать на новые сообщения. Нажмите «Поговорить с человеком» или напишите на {email} — кто-то из команды ответит вам.',
    turnLimit:
      'Этот разговор достиг предельной длины. Начните новый, нажмите «Поговорить с человеком» или напишите на {email}.',
  },
  ar: {
    offTopic:
      'أنا {name}، مساعدة الدعم في Oxy، لذلك لا أستطيع المساعدة إلا في الأسئلة المتعلقة بـ Oxy ومنتجاتها. هل هناك شيء عن Oxy يمكنني مساعدتك فيه؟',
    busy: 'الدعم مزدحم جدًا الآن ولا أستطيع الرد على مزيد من الرسائل. اضغط «التحدث مع شخص» أو راسل {email} وسيردّ عليك أحد أفراد الفريق.',
    turnLimit:
      'وصلت هذه المحادثة إلى الحد الأقصى لطولها. ابدأ محادثة جديدة، أو اضغط «التحدث مع شخص» أو راسل {email}.',
  },
  bn: {
    offTopic:
      'আমি {name}, Oxy-র সাপোর্ট সহকারী, তাই শুধু Oxy ও এর পণ্য সম্পর্কিত প্রশ্নে সাহায্য করতে পারি। Oxy সম্পর্কে এমন কিছু আছে কি যাতে আমি আপনাকে সাহায্য করতে পারি?',
    busy: 'এই মুহূর্তে সাপোর্টে অনেক চাপ, তাই আমি আর বার্তার উত্তর দিতে পারছি না। “একজন মানুষের সঙ্গে কথা বলুন” চাপুন অথবা {email} ঠিকানায় লিখুন; দলের কেউ আপনাকে উত্তর দেবেন।',
    turnLimit:
      'এই কথোপকথন তার দৈর্ঘ্যের সীমায় পৌঁছেছে। নতুন একটি শুরু করুন, অথবা “একজন মানুষের সঙ্গে কথা বলুন” চাপুন বা {email} ঠিকানায় লিখুন।',
  },
  hi: {
    offTopic:
      'मैं {name} हूँ, Oxy की सपोर्ट सहायक, इसलिए केवल Oxy और उसके उत्पादों से जुड़े सवालों में मदद कर सकती हूँ। क्या Oxy के बारे में कुछ ऐसा है जिसमें मैं आपकी मदद कर सकूँ?',
    busy: 'इस समय सपोर्ट पर बहुत भीड़ है और मैं और संदेशों का जवाब नहीं दे सकती। “किसी इंसान से बात करें” दबाएँ या {email} पर लिखें; टीम का कोई सदस्य आपको जवाब देगा।',
    turnLimit:
      'यह बातचीत अपनी लंबाई की सीमा तक पहुँच गई है। नई बातचीत शुरू करें, या “किसी इंसान से बात करें” दबाएँ या {email} पर लिखें।',
  },
  id: {
    offTopic:
      'Saya {name}, asisten dukungan Oxy, jadi saya hanya bisa membantu pertanyaan tentang Oxy dan produknya. Adakah hal tentang Oxy yang bisa saya bantu?',
    busy: 'Dukungan sedang sangat ramai dan saya tidak bisa menjawab lebih banyak pesan. Tekan “Bicara dengan manusia” atau tulis ke {email}, dan seseorang dari tim akan membalas Anda.',
    turnLimit:
      'Percakapan ini sudah mencapai batas panjangnya. Mulailah yang baru, atau tekan “Bicara dengan manusia” atau tulis ke {email}.',
  },
  ja: {
    offTopic:
      '私はOxyのサポートアシスタント、{name}です。Oxyとその製品に関するご質問にのみお答えできます。Oxyについて、お手伝いできることはありますか？',
    busy: 'ただいまサポートが大変混み合っており、これ以上メッセージにお答えできません。「担当者と話す」を押すか、{email} までご連絡ください。チームの者がご返信します。',
    turnLimit:
      'この会話は長さの上限に達しました。新しい会話を始めるか、「担当者と話す」を押すか、{email} までご連絡ください。',
  },
  ko: {
    offTopic:
      '저는 Oxy의 지원 어시스턴트 {name}입니다. 그래서 Oxy와 Oxy 제품에 관한 질문만 도와드릴 수 있어요. Oxy에 대해 도와드릴 일이 있을까요?',
    busy: '지금 지원 문의가 매우 많아 더 이상 메시지에 답하기 어렵습니다. “상담원과 대화하기”를 누르거나 {email}로 문의해 주세요. 팀원이 답변드리겠습니다.',
    turnLimit:
      '이 대화는 길이 한도에 도달했습니다. 새 대화를 시작하거나 “상담원과 대화하기”를 누르거나 {email}로 문의해 주세요.',
  },
  zh: {
    offTopic:
      '我是 {name}，Oxy 的支持助手，因此只能回答与 Oxy 及其产品有关的问题。关于 Oxy，有什么我可以帮你的吗？',
    busy: '目前支持咨询量很大，我暂时无法回复更多消息。请点击“联系真人”，或发邮件至 {email}，团队成员会回复你。',
    turnLimit: '这段对话已达到长度上限。请开始新的对话，或点击“联系真人”，或发邮件至 {email}。',
  },
};

export const SUPPORT_MESSAGES: Readonly<Record<SupportMessageLocale, Readonly<SupportMessages>>> =
  MESSAGES;

/** The supported locale a BCP 47 tag asks for, by primary subtag, or `en`. */
export function supportMessageLocale(tag: string | undefined): SupportMessageLocale {
  const primary = (tag ?? 'en').trim().toLowerCase().split(/[-_]/)[0] ?? 'en';
  return (SUPPORT_MESSAGE_LOCALES as readonly string[]).includes(primary)
    ? (primary as SupportMessageLocale)
    : 'en';
}

export function supportMessage(
  key: keyof SupportMessages,
  locale: string | undefined,
  values: { name: string; email: string },
): string {
  return SUPPORT_MESSAGES[supportMessageLocale(locale)][key]
    .replaceAll('{name}', values.name)
    .replaceAll('{email}', values.email);
}
