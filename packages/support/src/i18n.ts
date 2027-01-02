/**
 * Every string the support widget shows, in the 15 locales of the Oxy sites.
 *
 * One file on purpose: the launcher needs its label and tooltip at first paint, so the
 * dictionaries ship with the entry instead of behind a second request. A locale is a
 * complete `Messages` object, so `tsc` refuses a locale that lacks a key, and
 * `tests/i18n.test.ts` refuses an empty value, an untranslated English copy, and a
 * `{email}` placeholder that went missing in translation.
 *
 * `aiNoticeBanner` and `openingMessage` are the disclosure that EU AI Act Article 50(1)
 * asks for: the person is told, before and while they write, that they are talking to an
 * AI system. They are shown in the header and as the first message, and the version of the
 * wording the visitor saw (`aiNoticeVersion`) travels with every request.
 */

export const SUPPORT_LOCALES = [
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

export type SupportLocale = (typeof SUPPORT_LOCALES)[number];

/** The locales written right to left. */
export const RTL_LOCALES: readonly SupportLocale[] = ['ar'];

export interface Messages {
  launcherLabel: string;
  launcherTooltip: string;
  launcherUnread: string;
  panelLabel: string;
  closeLabel: string;
  defaultName: string;
  defaultSubtitle: string;
  aiNoticeBanner: string;
  openingMessage: string;
  messagesLabel: string;
  composerLabel: string;
  composerPlaceholder: string;
  send: string;
  assistantName: string;
  youName: string;
  typing: string;
  errorGeneric: string;
  errorNetwork: string;
  retry: string;
  talkToPerson: string;
  handoffIntro: string;
  handoffIntroSignedIn: string;
  handoffEmailLabel: string;
  handoffEmailInvalid: string;
  handoffSubmit: string;
  handoffSending: string;
  handoffSent: string;
  handoffFailed: string;
  handoffBack: string;
  /** Carries `{email}`: the support address, when the tenant has one. */
  handoffFallback: string;
  signInPrompt: string;
  signInAction: string;
  approvalTitle: string;
  approvalApprove: string;
  approvalReject: string;
  approvalApproved: string;
  approvalRejected: string;
  approvalExpired: string;
  approvalDone: string;
  approvalFailed: string;
  newConversation: string;
  /** Who a reply from the team is from, when the server names no one. */
  teamName: string;
  /** Shown while a person has the request: the visitor is writing to them, not to the assistant. */
  ticketNotice: string;
  ticketClosed: string;
}

export type MessageKey = keyof Messages;

const en: Messages = {
  launcherLabel: 'Open support chat',
  launcherTooltip: 'Need help? Chat with our AI assistant',
  launcherUnread: 'New message from support',
  panelLabel: 'Support chat',
  closeLabel: 'Close support chat',
  defaultName: 'Support',
  defaultSubtitle: 'AI assistant · a person is one click away',
  aiNoticeBanner: 'You are talking to an AI assistant, not a person.',
  openingMessage:
    'Hi! You are talking to an AI assistant. I can answer your questions, and you can ask to talk to a person at any time.',
  messagesLabel: 'Conversation',
  composerLabel: 'Your message',
  composerPlaceholder: 'Type your message…',
  send: 'Send',
  assistantName: 'AI assistant',
  youName: 'You',
  typing: 'The assistant is writing…',
  errorGeneric: 'Something went wrong. Please try again.',
  errorNetwork: "We can't reach support right now. Check your connection and try again.",
  retry: 'Try again',
  talkToPerson: 'Talk to a person',
  handoffIntro:
    'Leave your email and a person from our team will get back to you. They will see this conversation.',
  handoffIntroSignedIn:
    'A person from our team will get back to you through your account. They will see this conversation.',
  handoffEmailLabel: 'Your email',
  handoffEmailInvalid: 'Enter a valid email address.',
  handoffSubmit: 'Request a person',
  handoffSending: 'Sending…',
  handoffSent: 'Request sent. A person from our team will get back to you.',
  handoffFailed: "We couldn't send your request. Please try again.",
  handoffBack: 'Back to the chat',
  handoffFallback: 'You can also email us at {email}.',
  signInPrompt: 'Sign in to get help with your account.',
  signInAction: 'Sign in',
  approvalTitle: 'Your approval is needed',
  approvalApprove: 'Approve',
  approvalReject: 'Reject',
  approvalApproved: 'Approved',
  approvalRejected: 'Rejected',
  approvalExpired: 'Expired',
  approvalDone: 'Done',
  approvalFailed: 'Failed',
  newConversation: 'New conversation',
  teamName: 'Support team',
  ticketNotice:
    'You are writing to our support team, not the AI assistant. Their replies appear here and arrive by email too.',
  ticketClosed: 'This request is closed. Start a new conversation to write to support again.',
};

const ar: Messages = {
  launcherLabel: 'فتح محادثة الدعم',
  launcherTooltip: 'تحتاج مساعدة؟ تحدّث مع مساعدنا الذكي',
  launcherUnread: 'رسالة جديدة من الدعم',
  panelLabel: 'محادثة الدعم',
  closeLabel: 'إغلاق محادثة الدعم',
  defaultName: 'الدعم',
  defaultSubtitle: 'مساعد ذكي · شخص حقيقي على بُعد نقرة واحدة',
  aiNoticeBanner: 'أنت تتحدث مع مساعد ذكي اصطناعي، وليس مع شخص.',
  openingMessage:
    'مرحبًا! أنت تتحدث مع مساعد ذكي اصطناعي. يمكنني الإجابة عن أسئلتك، ويمكنك أن تطلب التحدث مع شخص في أي وقت.',
  messagesLabel: 'المحادثة',
  composerLabel: 'رسالتك',
  composerPlaceholder: 'اكتب رسالتك…',
  send: 'إرسال',
  assistantName: 'المساعد الذكي',
  youName: 'أنت',
  typing: 'المساعد يكتب…',
  errorGeneric: 'حدث خطأ ما. يُرجى المحاولة مرة أخرى.',
  errorNetwork: 'لا يمكننا الوصول إلى الدعم الآن. تحقّق من اتصالك وحاول مرة أخرى.',
  retry: 'حاول مرة أخرى',
  talkToPerson: 'التحدث مع شخص',
  handoffIntro: 'اترك بريدك الإلكتروني وسيتواصل معك أحد أفراد فريقنا. سيطّلع على هذه المحادثة.',
  handoffIntroSignedIn: 'سيتواصل معك أحد أفراد فريقنا عبر حسابك. سيطّلع على هذه المحادثة.',
  handoffEmailLabel: 'بريدك الإلكتروني',
  handoffEmailInvalid: 'أدخل عنوان بريد إلكتروني صالحًا.',
  handoffSubmit: 'طلب التحدث مع شخص',
  handoffSending: 'جارٍ الإرسال…',
  handoffSent: 'تم إرسال طلبك. سيتواصل معك أحد أفراد فريقنا.',
  handoffFailed: 'تعذّر إرسال طلبك. يُرجى المحاولة مرة أخرى.',
  handoffBack: 'العودة إلى المحادثة',
  handoffFallback: 'يمكنك أيضًا مراسلتنا عبر {email}.',
  signInPrompt: 'سجّل الدخول للحصول على مساعدة بخصوص حسابك.',
  signInAction: 'تسجيل الدخول',
  approvalTitle: 'مطلوب موافقتك',
  approvalApprove: 'موافقة',
  approvalReject: 'رفض',
  approvalApproved: 'تمت الموافقة',
  approvalRejected: 'تم الرفض',
  approvalExpired: 'انتهت الصلاحية',
  approvalDone: 'تم التنفيذ',
  approvalFailed: 'فشل التنفيذ',
  newConversation: 'محادثة جديدة',
  teamName: 'فريق الدعم',
  ticketNotice:
    'أنت تكتب الآن إلى فريق الدعم، وليس إلى المساعد الذكي. ستظهر ردودهم هنا وتصلك أيضًا عبر البريد الإلكتروني.',
  ticketClosed: 'تم إغلاق هذا الطلب. ابدأ محادثة جديدة لمراسلة الدعم من جديد.',
};

const bn: Messages = {
  launcherLabel: 'সাপোর্ট চ্যাট খুলুন',
  launcherTooltip: 'সাহায্য দরকার? আমাদের এআই সহকারীর সঙ্গে কথা বলুন',
  launcherUnread: 'সাপোর্ট থেকে নতুন বার্তা',
  panelLabel: 'সাপোর্ট চ্যাট',
  closeLabel: 'সাপোর্ট চ্যাট বন্ধ করুন',
  defaultName: 'সাপোর্ট',
  defaultSubtitle: 'এআই সহকারী · একটি ক্লিকেই একজন মানুষ',
  aiNoticeBanner: 'আপনি একজন এআই সহকারীর সঙ্গে কথা বলছেন, কোনো মানুষের সঙ্গে নয়।',
  openingMessage:
    'হ্যালো! আপনি একজন এআই সহকারীর সঙ্গে কথা বলছেন। আমি আপনার প্রশ্নের উত্তর দিতে পারি, আর যেকোনো সময় আপনি একজন মানুষের সঙ্গে কথা বলতে চাইতে পারেন।',
  messagesLabel: 'কথোপকথন',
  composerLabel: 'আপনার বার্তা',
  composerPlaceholder: 'আপনার বার্তা লিখুন…',
  send: 'পাঠান',
  assistantName: 'এআই সহকারী',
  youName: 'আপনি',
  typing: 'সহকারী লিখছে…',
  errorGeneric: 'কিছু একটা ভুল হয়েছে। অনুগ্রহ করে আবার চেষ্টা করুন।',
  errorNetwork: 'এই মুহূর্তে সাপোর্টের সঙ্গে সংযোগ করা যাচ্ছে না। আপনার সংযোগ পরীক্ষা করে আবার চেষ্টা করুন।',
  retry: 'আবার চেষ্টা করুন',
  talkToPerson: 'একজন মানুষের সঙ্গে কথা বলুন',
  handoffIntro: 'আপনার ইমেইল দিন, আমাদের টিমের একজন আপনাকে উত্তর দেবেন। তিনি এই কথোপকথনটি দেখতে পাবেন।',
  handoffIntroSignedIn:
    'আমাদের টিমের একজন আপনার অ্যাকাউন্টের মাধ্যমে আপনাকে উত্তর দেবেন। তিনি এই কথোপকথনটি দেখতে পাবেন।',
  handoffEmailLabel: 'আপনার ইমেইল',
  handoffEmailInvalid: 'একটি সঠিক ইমেইল ঠিকানা দিন।',
  handoffSubmit: 'একজন মানুষকে অনুরোধ করুন',
  handoffSending: 'পাঠানো হচ্ছে…',
  handoffSent: 'অনুরোধ পাঠানো হয়েছে। আমাদের টিমের একজন আপনাকে উত্তর দেবেন।',
  handoffFailed: 'আপনার অনুরোধ পাঠানো যায়নি। অনুগ্রহ করে আবার চেষ্টা করুন।',
  handoffBack: 'চ্যাটে ফিরে যান',
  handoffFallback: 'আপনি আমাদের {email} ঠিকানায় ইমেইলও করতে পারেন।',
  signInPrompt: 'আপনার অ্যাকাউন্ট নিয়ে সাহায্য পেতে সাইন ইন করুন।',
  signInAction: 'সাইন ইন',
  approvalTitle: 'আপনার অনুমোদন দরকার',
  approvalApprove: 'অনুমোদন করুন',
  approvalReject: 'প্রত্যাখ্যান করুন',
  approvalApproved: 'অনুমোদিত',
  approvalRejected: 'প্রত্যাখ্যাত',
  approvalExpired: 'মেয়াদ শেষ',
  approvalDone: 'সম্পন্ন',
  approvalFailed: 'ব্যর্থ',
  newConversation: 'নতুন কথোপকথন',
  teamName: 'সাপোর্ট টিম',
  ticketNotice:
    'আপনি এখন আমাদের সাপোর্ট টিমকে লিখছেন, এআই সহকারীকে নয়। তাদের উত্তর এখানে দেখা যাবে এবং ইমেইলেও পাঠানো হবে।',
  ticketClosed: 'এই অনুরোধটি বন্ধ হয়ে গেছে। আবার সাপোর্টে লিখতে নতুন কথোপকথন শুরু করুন।',
};

const ca: Messages = {
  launcherLabel: 'Obre el xat d’assistència',
  launcherTooltip: 'Necessites ajuda? Xateja amb el nostre assistent d’IA',
  launcherUnread: 'Missatge nou de l’assistència',
  panelLabel: 'Xat d’assistència',
  closeLabel: 'Tanca el xat d’assistència',
  defaultName: 'Assistència',
  defaultSubtitle: 'Assistent d’IA · una persona a un clic',
  aiNoticeBanner: 'Estàs parlant amb un assistent d’IA, no amb una persona.',
  openingMessage:
    'Hola! Estàs parlant amb un assistent d’IA. Puc respondre les teves preguntes, i en qualsevol moment pots demanar parlar amb una persona.',
  messagesLabel: 'Conversa',
  composerLabel: 'El teu missatge',
  composerPlaceholder: 'Escriu el teu missatge…',
  send: 'Envia',
  assistantName: 'Assistent d’IA',
  youName: 'Tu',
  typing: 'L’assistent està escrivint…',
  errorGeneric: 'Alguna cosa ha anat malament. Torna-ho a provar.',
  errorNetwork:
    'Ara mateix no podem connectar amb l’assistència. Comprova la connexió i torna-ho a provar.',
  retry: 'Torna-ho a provar',
  talkToPerson: 'Parla amb una persona',
  handoffIntro:
    'Deixa’ns el teu correu i una persona de l’equip et respondrà. Veurà aquesta conversa.',
  handoffIntroSignedIn:
    'Una persona de l’equip et respondrà a través del teu compte. Veurà aquesta conversa.',
  handoffEmailLabel: 'El teu correu electrònic',
  handoffEmailInvalid: 'Introdueix una adreça electrònica vàlida.',
  handoffSubmit: 'Demana una persona',
  handoffSending: 'S’està enviant…',
  handoffSent: 'Sol·licitud enviada. Una persona de l’equip et respondrà.',
  handoffFailed: 'No hem pogut enviar la sol·licitud. Torna-ho a provar.',
  handoffBack: 'Torna al xat',
  handoffFallback: 'També ens pots escriure a {email}.',
  signInPrompt: 'Inicia la sessió per rebre ajuda amb el teu compte.',
  signInAction: 'Inicia la sessió',
  approvalTitle: 'Cal la teva aprovació',
  approvalApprove: 'Aprova',
  approvalReject: 'Rebutja',
  approvalApproved: 'Aprovat',
  approvalRejected: 'Rebutjat',
  approvalExpired: 'Caducat',
  approvalDone: 'Fet',
  approvalFailed: 'Ha fallat',
  newConversation: 'Conversa nova',
  teamName: 'Equip de suport',
  ticketNotice:
    'Ara escrius a l’equip de suport, no a l’assistent d’IA. Les seves respostes apareixeran aquí i també te les enviarem per correu electrònic.',
  ticketClosed:
    'Aquesta sol·licitud està tancada. Inicia una conversa nova per tornar a escriure al suport.',
};

const de: Messages = {
  launcherLabel: 'Support-Chat öffnen',
  launcherTooltip: 'Brauchen Sie Hilfe? Chatten Sie mit unserem KI-Assistenten',
  launcherUnread: 'Neue Nachricht vom Support',
  panelLabel: 'Support-Chat',
  closeLabel: 'Support-Chat schließen',
  defaultName: 'Kundenservice',
  defaultSubtitle: 'KI-Assistent · ein Mensch ist nur einen Klick entfernt',
  aiNoticeBanner: 'Sie sprechen mit einem KI-Assistenten, nicht mit einem Menschen.',
  openingMessage:
    'Hallo! Sie sprechen mit einem KI-Assistenten. Ich kann Ihre Fragen beantworten, und Sie können jederzeit darum bitten, mit einem Menschen zu sprechen.',
  messagesLabel: 'Unterhaltung',
  composerLabel: 'Ihre Nachricht',
  composerPlaceholder: 'Nachricht eingeben…',
  send: 'Senden',
  assistantName: 'KI-Assistent',
  youName: 'Sie',
  typing: 'Der Assistent schreibt…',
  errorGeneric: 'Etwas ist schiefgelaufen. Bitte versuchen Sie es erneut.',
  errorNetwork:
    'Wir erreichen den Support gerade nicht. Prüfen Sie Ihre Verbindung und versuchen Sie es erneut.',
  retry: 'Erneut versuchen',
  talkToPerson: 'Mit einem Menschen sprechen',
  handoffIntro:
    'Hinterlassen Sie Ihre E-Mail-Adresse, und jemand aus unserem Team meldet sich bei Ihnen. Die Person sieht diese Unterhaltung.',
  handoffIntroSignedIn:
    'Jemand aus unserem Team meldet sich über Ihr Konto bei Ihnen. Die Person sieht diese Unterhaltung.',
  handoffEmailLabel: 'Ihre E-Mail-Adresse',
  handoffEmailInvalid: 'Geben Sie eine gültige E-Mail-Adresse ein.',
  handoffSubmit: 'Menschen anfragen',
  handoffSending: 'Wird gesendet…',
  handoffSent: 'Anfrage gesendet. Jemand aus unserem Team meldet sich bei Ihnen.',
  handoffFailed: 'Wir konnten Ihre Anfrage nicht senden. Bitte versuchen Sie es erneut.',
  handoffBack: 'Zurück zum Chat',
  handoffFallback: 'Sie können uns auch per E-Mail an {email} schreiben.',
  signInPrompt: 'Melden Sie sich an, um Hilfe zu Ihrem Konto zu erhalten.',
  signInAction: 'Anmelden',
  approvalTitle: 'Ihre Freigabe ist erforderlich',
  approvalApprove: 'Freigeben',
  approvalReject: 'Ablehnen',
  approvalApproved: 'Freigegeben',
  approvalRejected: 'Abgelehnt',
  approvalExpired: 'Abgelaufen',
  approvalDone: 'Erledigt',
  approvalFailed: 'Fehlgeschlagen',
  newConversation: 'Neue Unterhaltung',
  teamName: 'Support-Team',
  ticketNotice:
    'Sie schreiben jetzt an unser Support-Team, nicht an den KI-Assistenten. Die Antworten erscheinen hier und kommen auch per E-Mail.',
  ticketClosed:
    'Diese Anfrage ist geschlossen. Starten Sie eine neue Unterhaltung, um dem Support erneut zu schreiben.',
};

const es: Messages = {
  launcherLabel: 'Abrir el chat de soporte',
  launcherTooltip: '¿Necesitas ayuda? Chatea con nuestro asistente de IA',
  launcherUnread: 'Mensaje nuevo de soporte',
  panelLabel: 'Chat de soporte',
  closeLabel: 'Cerrar el chat de soporte',
  defaultName: 'Soporte',
  defaultSubtitle: 'Asistente de IA · una persona a un clic',
  aiNoticeBanner: 'Estás hablando con un asistente de IA, no con una persona.',
  openingMessage:
    '¡Hola! Estás hablando con un asistente de IA. Puedo responder tus preguntas, y en cualquier momento puedes pedir hablar con una persona.',
  messagesLabel: 'Conversación',
  composerLabel: 'Tu mensaje',
  composerPlaceholder: 'Escribe tu mensaje…',
  send: 'Enviar',
  assistantName: 'Asistente de IA',
  youName: 'Tú',
  typing: 'El asistente está escribiendo…',
  errorGeneric: 'Algo salió mal. Inténtalo de nuevo.',
  errorNetwork:
    'Ahora mismo no podemos conectar con soporte. Revisa tu conexión e inténtalo de nuevo.',
  retry: 'Reintentar',
  talkToPerson: 'Hablar con una persona',
  handoffIntro: 'Déjanos tu correo y una persona del equipo te responderá. Verá esta conversación.',
  handoffIntroSignedIn:
    'Una persona del equipo te responderá a través de tu cuenta. Verá esta conversación.',
  handoffEmailLabel: 'Tu correo electrónico',
  handoffEmailInvalid: 'Introduce una dirección de correo válida.',
  handoffSubmit: 'Pedir una persona',
  handoffSending: 'Enviando…',
  handoffSent: 'Solicitud enviada. Una persona del equipo te responderá.',
  handoffFailed: 'No pudimos enviar tu solicitud. Inténtalo de nuevo.',
  handoffBack: 'Volver al chat',
  handoffFallback: 'También puedes escribirnos a {email}.',
  signInPrompt: 'Inicia sesión para recibir ayuda con tu cuenta.',
  signInAction: 'Iniciar sesión',
  approvalTitle: 'Necesitamos tu aprobación',
  approvalApprove: 'Aprobar',
  approvalReject: 'Rechazar',
  approvalApproved: 'Aprobado',
  approvalRejected: 'Rechazado',
  approvalExpired: 'Caducado',
  approvalDone: 'Hecho',
  approvalFailed: 'Falló',
  newConversation: 'Conversación nueva',
  teamName: 'Equipo de soporte',
  ticketNotice:
    'Ahora estás escribiendo al equipo de soporte, no al asistente de IA. Sus respuestas aparecerán aquí y también te llegarán por correo.',
  ticketClosed:
    'Esta solicitud está cerrada. Empieza una conversación nueva para volver a escribir a soporte.',
};

const fr: Messages = {
  launcherLabel: 'Ouvrir le chat d’assistance',
  launcherTooltip: 'Besoin d’aide ? Discutez avec notre assistant IA',
  launcherUnread: 'Nouveau message de l’assistance',
  panelLabel: 'Chat d’assistance',
  closeLabel: 'Fermer le chat d’assistance',
  defaultName: 'Assistance',
  defaultSubtitle: 'Assistant IA · une personne à un clic',
  aiNoticeBanner: 'Vous parlez à un assistant IA, pas à une personne.',
  openingMessage:
    'Bonjour ! Vous parlez à un assistant IA. Je peux répondre à vos questions, et vous pouvez à tout moment demander à parler à une personne.',
  messagesLabel: 'Discussion',
  composerLabel: 'Votre message',
  composerPlaceholder: 'Écrivez votre message…',
  send: 'Envoyer',
  assistantName: 'Assistant IA',
  youName: 'Vous',
  typing: 'L’assistant écrit…',
  errorGeneric: 'Une erreur s’est produite. Veuillez réessayer.',
  errorNetwork:
    'Nous ne parvenons pas à joindre l’assistance pour le moment. Vérifiez votre connexion et réessayez.',
  retry: 'Réessayer',
  talkToPerson: 'Parler à une personne',
  handoffIntro:
    'Laissez votre adresse e-mail et une personne de l’équipe vous répondra. Elle verra cette conversation.',
  handoffIntroSignedIn:
    'Une personne de l’équipe vous répondra via votre compte. Elle verra cette conversation.',
  handoffEmailLabel: 'Votre adresse e-mail',
  handoffEmailInvalid: 'Saisissez une adresse e-mail valide.',
  handoffSubmit: 'Demander une personne',
  handoffSending: 'Envoi en cours…',
  handoffSent: 'Demande envoyée. Une personne de l’équipe vous répondra.',
  handoffFailed: 'Nous n’avons pas pu envoyer votre demande. Veuillez réessayer.',
  handoffBack: 'Retour au chat',
  handoffFallback: 'Vous pouvez aussi nous écrire à {email}.',
  signInPrompt: 'Connectez-vous pour obtenir de l’aide avec votre compte.',
  signInAction: 'Se connecter',
  approvalTitle: 'Votre approbation est nécessaire',
  approvalApprove: 'Approuver',
  approvalReject: 'Refuser',
  approvalApproved: 'Approuvé',
  approvalRejected: 'Refusé',
  approvalExpired: 'Expiré',
  approvalDone: 'Terminé',
  approvalFailed: 'Échec',
  newConversation: 'Nouvelle conversation',
  teamName: 'Équipe d’assistance',
  ticketNotice:
    'Vous écrivez maintenant à l’équipe d’assistance, et non à l’assistant IA. Ses réponses s’affichent ici et vous parviennent aussi par e-mail.',
  ticketClosed:
    'Cette demande est clôturée. Démarrez une nouvelle conversation pour écrire de nouveau à l’assistance.',
};

const hi: Messages = {
  launcherLabel: 'सहायता चैट खोलें',
  launcherTooltip: 'मदद चाहिए? हमारे एआई सहायक से बात करें',
  launcherUnread: 'सहायता से नया संदेश',
  panelLabel: 'सहायता चैट',
  closeLabel: 'सहायता चैट बंद करें',
  defaultName: 'सहायता',
  defaultSubtitle: 'एआई सहायक · एक क्लिक पर एक इंसान',
  aiNoticeBanner: 'आप एक एआई सहायक से बात कर रहे हैं, किसी इंसान से नहीं।',
  openingMessage:
    'नमस्ते! आप एक एआई सहायक से बात कर रहे हैं। मैं आपके सवालों के जवाब दे सकता हूँ, और आप किसी भी समय किसी इंसान से बात करने के लिए कह सकते हैं।',
  messagesLabel: 'बातचीत',
  composerLabel: 'आपका संदेश',
  composerPlaceholder: 'अपना संदेश लिखें…',
  send: 'भेजें',
  assistantName: 'एआई सहायक',
  youName: 'आप',
  typing: 'सहायक लिख रहा है…',
  errorGeneric: 'कुछ गड़बड़ हो गई। कृपया फिर से कोशिश करें।',
  errorNetwork: 'अभी हम सहायता से जुड़ नहीं पा रहे हैं। अपना कनेक्शन जाँचें और फिर से कोशिश करें।',
  retry: 'फिर से कोशिश करें',
  talkToPerson: 'किसी इंसान से बात करें',
  handoffIntro: 'अपना ईमेल छोड़ें, हमारी टीम का कोई सदस्य आपसे संपर्क करेगा। वे यह बातचीत देख सकेंगे।',
  handoffIntroSignedIn: 'हमारी टीम का कोई सदस्य आपके खाते के ज़रिए आपसे संपर्क करेगा। वे यह बातचीत देख सकेंगे।',
  handoffEmailLabel: 'आपका ईमेल',
  handoffEmailInvalid: 'कृपया मान्य ईमेल पता दर्ज करें।',
  handoffSubmit: 'इंसान से बात का अनुरोध करें',
  handoffSending: 'भेजा जा रहा है…',
  handoffSent: 'अनुरोध भेज दिया गया। हमारी टीम का कोई सदस्य आपसे संपर्क करेगा।',
  handoffFailed: 'हम आपका अनुरोध नहीं भेज सके। कृपया फिर से कोशिश करें।',
  handoffBack: 'चैट पर वापस जाएँ',
  handoffFallback: 'आप हमें {email} पर ईमेल भी कर सकते हैं।',
  signInPrompt: 'अपने खाते में मदद पाने के लिए साइन इन करें।',
  signInAction: 'साइन इन करें',
  approvalTitle: 'आपकी मंज़ूरी चाहिए',
  approvalApprove: 'मंज़ूर करें',
  approvalReject: 'अस्वीकार करें',
  approvalApproved: 'मंज़ूर किया गया',
  approvalRejected: 'अस्वीकार किया गया',
  approvalExpired: 'समय समाप्त',
  approvalDone: 'पूरा हुआ',
  approvalFailed: 'विफल',
  newConversation: 'नई बातचीत',
  teamName: 'सहायता टीम',
  ticketNotice:
    'आप अब हमारी सहायता टीम को लिख रहे हैं, एआई सहायक को नहीं। उनके जवाब यहाँ दिखेंगे और ईमेल से भी आपको मिलेंगे।',
  ticketClosed: 'यह अनुरोध बंद हो चुका है। सहायता टीम को फिर से लिखने के लिए नई बातचीत शुरू करें।',
};

const id: Messages = {
  launcherLabel: 'Buka obrolan dukungan',
  launcherTooltip: 'Butuh bantuan? Ngobrol dengan asisten AI kami',
  launcherUnread: 'Pesan baru dari dukungan',
  panelLabel: 'Obrolan dukungan',
  closeLabel: 'Tutup obrolan dukungan',
  defaultName: 'Dukungan',
  defaultSubtitle: 'Asisten AI · manusia hanya satu klik lagi',
  aiNoticeBanner: 'Anda sedang berbicara dengan asisten AI, bukan manusia.',
  openingMessage:
    'Halo! Anda sedang berbicara dengan asisten AI. Saya bisa menjawab pertanyaan Anda, dan Anda dapat meminta untuk berbicara dengan manusia kapan saja.',
  messagesLabel: 'Percakapan',
  composerLabel: 'Pesan Anda',
  composerPlaceholder: 'Ketik pesan Anda…',
  send: 'Kirim',
  assistantName: 'Asisten AI',
  youName: 'Anda',
  typing: 'Asisten sedang menulis…',
  errorGeneric: 'Terjadi kesalahan. Silakan coba lagi.',
  errorNetwork:
    'Kami tidak dapat menghubungi dukungan saat ini. Periksa koneksi Anda lalu coba lagi.',
  retry: 'Coba lagi',
  talkToPerson: 'Bicara dengan manusia',
  handoffIntro:
    'Tinggalkan surel Anda dan seseorang dari tim kami akan menghubungi Anda. Mereka akan melihat percakapan ini.',
  handoffIntroSignedIn:
    'Seseorang dari tim kami akan menghubungi Anda melalui akun Anda. Mereka akan melihat percakapan ini.',
  handoffEmailLabel: 'Surel Anda',
  handoffEmailInvalid: 'Masukkan alamat surel yang valid.',
  handoffSubmit: 'Minta bicara dengan manusia',
  handoffSending: 'Mengirim…',
  handoffSent: 'Permintaan terkirim. Seseorang dari tim kami akan menghubungi Anda.',
  handoffFailed: 'Kami tidak dapat mengirim permintaan Anda. Silakan coba lagi.',
  handoffBack: 'Kembali ke obrolan',
  handoffFallback: 'Anda juga dapat mengirim surel ke {email}.',
  signInPrompt: 'Masuk untuk mendapatkan bantuan terkait akun Anda.',
  signInAction: 'Masuk',
  approvalTitle: 'Persetujuan Anda diperlukan',
  approvalApprove: 'Setujui',
  approvalReject: 'Tolak',
  approvalApproved: 'Disetujui',
  approvalRejected: 'Ditolak',
  approvalExpired: 'Kedaluwarsa',
  approvalDone: 'Selesai',
  approvalFailed: 'Gagal',
  newConversation: 'Percakapan baru',
  teamName: 'Tim dukungan',
  ticketNotice:
    'Anda sedang menulis kepada tim dukungan kami, bukan asisten AI. Balasan mereka muncul di sini dan juga dikirim lewat e-mail.',
  ticketClosed:
    'Permintaan ini sudah ditutup. Mulai percakapan baru untuk menulis kembali ke dukungan.',
};

const it: Messages = {
  launcherLabel: 'Apri la chat di assistenza',
  launcherTooltip: 'Ti serve aiuto? Scrivi al nostro assistente IA',
  launcherUnread: 'Nuovo messaggio dall’assistenza',
  panelLabel: 'Chat di assistenza',
  closeLabel: 'Chiudi la chat di assistenza',
  defaultName: 'Assistenza',
  defaultSubtitle: 'Assistente IA · una persona a un clic',
  aiNoticeBanner: 'Stai parlando con un assistente IA, non con una persona.',
  openingMessage:
    'Ciao! Stai parlando con un assistente IA. Posso rispondere alle tue domande e in qualsiasi momento puoi chiedere di parlare con una persona.',
  messagesLabel: 'Conversazione',
  composerLabel: 'Il tuo messaggio',
  composerPlaceholder: 'Scrivi il tuo messaggio…',
  send: 'Invia',
  assistantName: 'Assistente IA',
  youName: 'Tu',
  typing: 'L’assistente sta scrivendo…',
  errorGeneric: 'Qualcosa è andato storto. Riprova.',
  errorNetwork:
    'Al momento non riusciamo a contattare l’assistenza. Controlla la connessione e riprova.',
  retry: 'Riprova',
  talkToPerson: 'Parla con una persona',
  handoffIntro:
    'Lascia la tua email e una persona del team ti risponderà. Vedrà questa conversazione.',
  handoffIntroSignedIn:
    'Una persona del team ti risponderà tramite il tuo account. Vedrà questa conversazione.',
  handoffEmailLabel: 'La tua email',
  handoffEmailInvalid: 'Inserisci un indirizzo email valido.',
  handoffSubmit: 'Richiedi una persona',
  handoffSending: 'Invio in corso…',
  handoffSent: 'Richiesta inviata. Una persona del team ti risponderà.',
  handoffFailed: 'Non siamo riusciti a inviare la richiesta. Riprova.',
  handoffBack: 'Torna alla chat',
  handoffFallback: 'Puoi anche scriverci a {email}.',
  signInPrompt: 'Accedi per ricevere aiuto con il tuo account.',
  signInAction: 'Accedi',
  approvalTitle: 'Serve la tua approvazione',
  approvalApprove: 'Approva',
  approvalReject: 'Rifiuta',
  approvalApproved: 'Approvato',
  approvalRejected: 'Rifiutato',
  approvalExpired: 'Scaduto',
  approvalDone: 'Completato',
  approvalFailed: 'Non riuscito',
  newConversation: 'Nuova conversazione',
  teamName: 'Team di supporto',
  ticketNotice:
    'Stai scrivendo al team di supporto, non all’assistente IA. Le sue risposte compaiono qui e ti arrivano anche via e-mail.',
  ticketClosed:
    'Questa richiesta è chiusa. Avvia una nuova conversazione per scrivere di nuovo al supporto.',
};

const ja: Messages = {
  launcherLabel: 'サポートチャットを開く',
  launcherTooltip: 'お困りですか？AIアシスタントに質問できます',
  launcherUnread: 'サポートから新しいメッセージ',
  panelLabel: 'サポートチャット',
  closeLabel: 'サポートチャットを閉じる',
  defaultName: 'サポート',
  defaultSubtitle: 'AIアシスタント · ワンクリックで担当者につながります',
  aiNoticeBanner: 'AIアシスタントと会話しています。人間ではありません。',
  openingMessage:
    'こんにちは！AIアシスタントと会話しています。ご質問にお答えします。担当者との会話をご希望の場合は、いつでもお申し付けください。',
  messagesLabel: '会話',
  composerLabel: 'メッセージ',
  composerPlaceholder: 'メッセージを入力…',
  send: '送信',
  assistantName: 'AIアシスタント',
  youName: 'あなた',
  typing: 'アシスタントが入力中…',
  errorGeneric: '問題が発生しました。もう一度お試しください。',
  errorNetwork: '現在サポートに接続できません。接続を確認して、もう一度お試しください。',
  retry: '再試行',
  talkToPerson: '担当者と話す',
  handoffIntro:
    'メールアドレスを残していただければ、担当者がご連絡します。担当者はこの会話を確認できます。',
  handoffIntroSignedIn: '担当者がアカウント経由でご連絡します。担当者はこの会話を確認できます。',
  handoffEmailLabel: 'メールアドレス',
  handoffEmailInvalid: '有効なメールアドレスを入力してください。',
  handoffSubmit: '担当者を依頼する',
  handoffSending: '送信中…',
  handoffSent: '依頼を送信しました。担当者がご連絡します。',
  handoffFailed: '依頼を送信できませんでした。もう一度お試しください。',
  handoffBack: 'チャットに戻る',
  handoffFallback: '{email} 宛にメールでもお問い合わせいただけます。',
  signInPrompt: 'アカウントに関するサポートを受けるにはサインインしてください。',
  signInAction: 'サインイン',
  approvalTitle: '承認が必要です',
  approvalApprove: '承認する',
  approvalReject: '却下する',
  approvalApproved: '承認済み',
  approvalRejected: '却下済み',
  approvalExpired: '期限切れ',
  approvalDone: '完了',
  approvalFailed: '失敗',
  newConversation: '新しい会話',
  teamName: 'サポートチーム',
  ticketNotice:
    '現在、AIアシスタントではなくサポートチームにメッセージを送っています。返信はここに表示され、メールでも届きます。',
  ticketClosed:
    'この依頼は終了しました。もう一度サポートに連絡するには、新しい会話を始めてください。',
};

const ko: Messages = {
  launcherLabel: '지원 채팅 열기',
  launcherTooltip: '도움이 필요하신가요? AI 어시스턴트와 대화해 보세요',
  launcherUnread: '지원팀의 새 메시지',
  panelLabel: '지원 채팅',
  closeLabel: '지원 채팅 닫기',
  defaultName: '고객 지원',
  defaultSubtitle: 'AI 어시스턴트 · 클릭 한 번으로 상담원 연결',
  aiNoticeBanner: '지금 AI 어시스턴트와 대화하고 있으며, 사람이 아닙니다.',
  openingMessage:
    '안녕하세요! 지금 AI 어시스턴트와 대화하고 계십니다. 궁금한 점에 답해 드리고, 언제든 상담원과의 대화를 요청하실 수 있습니다.',
  messagesLabel: '대화',
  composerLabel: '내 메시지',
  composerPlaceholder: '메시지를 입력하세요…',
  send: '보내기',
  assistantName: 'AI 어시스턴트',
  youName: '나',
  typing: '어시스턴트가 작성 중…',
  errorGeneric: '문제가 발생했습니다. 다시 시도해 주세요.',
  errorNetwork: '지금은 지원팀에 연결할 수 없습니다. 네트워크 연결을 확인하고 다시 시도해 주세요.',
  retry: '다시 시도',
  talkToPerson: '상담원과 대화하기',
  handoffIntro:
    '이메일을 남겨 주시면 팀의 담당자가 답변드립니다. 담당자는 이 대화 내용을 볼 수 있습니다.',
  handoffIntroSignedIn:
    '팀의 담당자가 회원님의 계정으로 답변드립니다. 담당자는 이 대화 내용을 볼 수 있습니다.',
  handoffEmailLabel: '이메일',
  handoffEmailInvalid: '올바른 이메일 주소를 입력해 주세요.',
  handoffSubmit: '상담원 요청',
  handoffSending: '보내는 중…',
  handoffSent: '요청을 보냈습니다. 팀의 담당자가 답변드립니다.',
  handoffFailed: '요청을 보내지 못했습니다. 다시 시도해 주세요.',
  handoffBack: '채팅으로 돌아가기',
  handoffFallback: '{email}(으)로 이메일을 보내셔도 됩니다.',
  signInPrompt: '계정 관련 도움을 받으려면 로그인하세요.',
  signInAction: '로그인',
  approvalTitle: '승인이 필요합니다',
  approvalApprove: '승인',
  approvalReject: '거절',
  approvalApproved: '승인됨',
  approvalRejected: '거절됨',
  approvalExpired: '만료됨',
  approvalDone: '완료됨',
  approvalFailed: '실패함',
  newConversation: '새 대화',
  teamName: '지원 팀',
  ticketNotice:
    '지금은 AI 어시스턴트가 아니라 지원 팀에 메시지를 보내고 있습니다. 답변은 여기에 표시되고 이메일로도 전달됩니다.',
  ticketClosed: '이 요청은 종료되었습니다. 지원 팀에 다시 문의하려면 새 대화를 시작하세요.',
};

const pt: Messages = {
  launcherLabel: 'Abrir o chat de suporte',
  launcherTooltip: 'Precisa de ajuda? Converse com o nosso assistente de IA',
  launcherUnread: 'Nova mensagem do suporte',
  panelLabel: 'Chat de suporte',
  closeLabel: 'Fechar o chat de suporte',
  defaultName: 'Suporte',
  defaultSubtitle: 'Assistente de IA · uma pessoa a um clique',
  aiNoticeBanner: 'Você está falando com um assistente de IA, não com uma pessoa.',
  openingMessage:
    'Olá! Você está falando com um assistente de IA. Posso responder às suas perguntas, e você pode pedir para falar com uma pessoa a qualquer momento.',
  messagesLabel: 'Conversa',
  composerLabel: 'Sua mensagem',
  composerPlaceholder: 'Digite sua mensagem…',
  send: 'Enviar',
  assistantName: 'Assistente de IA',
  youName: 'Você',
  typing: 'O assistente está escrevendo…',
  errorGeneric: 'Algo deu errado. Tente novamente.',
  errorNetwork:
    'Não conseguimos falar com o suporte agora. Verifique sua conexão e tente novamente.',
  retry: 'Tentar novamente',
  talkToPerson: 'Falar com uma pessoa',
  handoffIntro: 'Deixe seu e-mail e uma pessoa da equipe vai responder. Ela verá esta conversa.',
  handoffIntroSignedIn:
    'Uma pessoa da equipe vai responder pela sua conta. Ela verá esta conversa.',
  handoffEmailLabel: 'Seu e-mail',
  handoffEmailInvalid: 'Digite um endereço de e-mail válido.',
  handoffSubmit: 'Pedir uma pessoa',
  handoffSending: 'Enviando…',
  handoffSent: 'Pedido enviado. Uma pessoa da equipe vai responder.',
  handoffFailed: 'Não conseguimos enviar o seu pedido. Tente novamente.',
  handoffBack: 'Voltar ao chat',
  handoffFallback: 'Você também pode escrever para {email}.',
  signInPrompt: 'Entre para receber ajuda com a sua conta.',
  signInAction: 'Entrar',
  approvalTitle: 'Precisamos da sua aprovação',
  approvalApprove: 'Aprovar',
  approvalReject: 'Recusar',
  approvalApproved: 'Aprovado',
  approvalRejected: 'Recusado',
  approvalExpired: 'Expirado',
  approvalDone: 'Concluído',
  approvalFailed: 'Falhou',
  newConversation: 'Nova conversa',
  teamName: 'Equipe de suporte',
  ticketNotice:
    'Você está escrevendo para a equipe de suporte, não para o assistente de IA. As respostas aparecem aqui e também chegam por e-mail.',
  ticketClosed:
    'Este pedido foi encerrado. Inicie uma nova conversa para escrever ao suporte novamente.',
};

const ru: Messages = {
  launcherLabel: 'Открыть чат поддержки',
  launcherTooltip: 'Нужна помощь? Напишите нашему ИИ-ассистенту',
  launcherUnread: 'Новое сообщение от поддержки',
  panelLabel: 'Чат поддержки',
  closeLabel: 'Закрыть чат поддержки',
  defaultName: 'Поддержка',
  defaultSubtitle: 'ИИ-ассистент · человек в один клик',
  aiNoticeBanner: 'Вы общаетесь с ИИ-ассистентом, а не с человеком.',
  openingMessage:
    'Здравствуйте! Вы общаетесь с ИИ-ассистентом. Я отвечу на ваши вопросы, а если захотите поговорить с человеком, просто попросите об этом в любой момент.',
  messagesLabel: 'Переписка',
  composerLabel: 'Ваше сообщение',
  composerPlaceholder: 'Введите сообщение…',
  send: 'Отправить',
  assistantName: 'ИИ-ассистент',
  youName: 'Вы',
  typing: 'Ассистент печатает…',
  errorGeneric: 'Что-то пошло не так. Попробуйте ещё раз.',
  errorNetwork:
    'Сейчас не удаётся связаться с поддержкой. Проверьте подключение и попробуйте ещё раз.',
  retry: 'Повторить',
  talkToPerson: 'Поговорить с человеком',
  handoffIntro:
    'Оставьте свою почту, и сотрудник команды свяжется с вами. Он увидит эту переписку.',
  handoffIntroSignedIn:
    'Сотрудник команды свяжется с вами через вашу учётную запись. Он увидит эту переписку.',
  handoffEmailLabel: 'Ваша почта',
  handoffEmailInvalid: 'Введите корректный адрес электронной почты.',
  handoffSubmit: 'Позвать человека',
  handoffSending: 'Отправка…',
  handoffSent: 'Запрос отправлен. Сотрудник команды свяжется с вами.',
  handoffFailed: 'Не удалось отправить запрос. Попробуйте ещё раз.',
  handoffBack: 'Вернуться в чат',
  handoffFallback: 'Вы также можете написать нам на {email}.',
  signInPrompt: 'Войдите, чтобы получить помощь по вашей учётной записи.',
  signInAction: 'Войти',
  approvalTitle: 'Нужно ваше подтверждение',
  approvalApprove: 'Подтвердить',
  approvalReject: 'Отклонить',
  approvalApproved: 'Подтверждено',
  approvalRejected: 'Отклонено',
  approvalExpired: 'Срок истёк',
  approvalDone: 'Выполнено',
  approvalFailed: 'Не удалось',
  newConversation: 'Новая переписка',
  teamName: 'Команда поддержки',
  ticketNotice:
    'Вы пишете команде поддержки, а не ИИ-ассистенту. Ответы появятся здесь и придут вам по электронной почте.',
  ticketClosed: 'Этот запрос закрыт. Начните новый диалог, чтобы снова написать в поддержку.',
};

const zh: Messages = {
  launcherLabel: '打开客服聊天',
  launcherTooltip: '需要帮助？和我们的 AI 助手聊聊',
  launcherUnread: '来自客服的新消息',
  panelLabel: '客服聊天',
  closeLabel: '关闭客服聊天',
  defaultName: '客服',
  defaultSubtitle: 'AI 助手 · 一键转接真人',
  aiNoticeBanner: '您正在与 AI 助手对话，而不是真人。',
  openingMessage: '您好！您正在与 AI 助手对话。我可以回答您的问题，您也可以随时要求转接真人。',
  messagesLabel: '对话',
  composerLabel: '您的消息',
  composerPlaceholder: '输入您的消息…',
  send: '发送',
  assistantName: 'AI 助手',
  youName: '您',
  typing: '助手正在输入…',
  errorGeneric: '出了点问题，请重试。',
  errorNetwork: '目前无法连接客服。请检查网络连接后重试。',
  retry: '重试',
  talkToPerson: '联系真人',
  handoffIntro: '留下您的邮箱，我们团队的成员会与您联系。对方将能看到这段对话。',
  handoffIntroSignedIn: '我们团队的成员会通过您的账户与您联系。对方将能看到这段对话。',
  handoffEmailLabel: '您的邮箱',
  handoffEmailInvalid: '请输入有效的邮箱地址。',
  handoffSubmit: '请求转接真人',
  handoffSending: '发送中…',
  handoffSent: '请求已发送。我们团队的成员会与您联系。',
  handoffFailed: '无法发送您的请求，请重试。',
  handoffBack: '返回聊天',
  handoffFallback: '您也可以发送邮件至 {email}。',
  signInPrompt: '登录后即可获得账户相关的帮助。',
  signInAction: '登录',
  approvalTitle: '需要您的确认',
  approvalApprove: '批准',
  approvalReject: '拒绝',
  approvalApproved: '已批准',
  approvalRejected: '已拒绝',
  approvalExpired: '已过期',
  approvalDone: '已完成',
  approvalFailed: '已失败',
  newConversation: '新对话',
  teamName: '支持团队',
  ticketNotice:
    '您现在是在给支持团队写信，而不是给 AI 助手。他们的回复会显示在这里，也会通过邮件发送给您。',
  ticketClosed: '此请求已关闭。请开始新的对话，再次联系支持团队。',
};

export const MESSAGES: Readonly<Record<SupportLocale, Readonly<Messages>>> = {
  ar,
  bn,
  ca,
  de,
  en,
  es,
  fr,
  hi,
  id,
  it,
  ja,
  ko,
  pt,
  ru,
  zh,
};

const LOCALE_SET: ReadonlySet<string> = new Set(SUPPORT_LOCALES);

/**
 * The supported locale a BCP 47 tag asks for, or `en`. Matching is by primary subtag, so
 * `pt-BR`, `zh-Hant-TW` and `es_MX` resolve to `pt`, `zh` and `es`; anything else (or
 * nothing) is English.
 */
export function resolveLocale(input: string | null | undefined): SupportLocale {
  if (typeof input !== 'string') return 'en';
  const primary = input.trim().toLowerCase().split(/[-_]/)[0] ?? '';
  return LOCALE_SET.has(primary) ? (primary as SupportLocale) : 'en';
}

export function isRtl(locale: SupportLocale): boolean {
  return RTL_LOCALES.includes(locale);
}

/** A message in `locale`, with `{name}` placeholders filled from `values`. */
export function translate(
  locale: SupportLocale,
  key: MessageKey,
  values?: Readonly<Record<string, string>>,
): string {
  const template = MESSAGES[locale][key];
  if (values === undefined) return template;
  return template.replace(/\{(\w+)\}/g, (whole, name: string) => values[name] ?? whole);
}
