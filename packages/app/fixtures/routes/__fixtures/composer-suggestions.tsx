import { ChatLabelsProvider } from '@/features/chat/ui/chat-labels-provider';
import { useTranslation } from '@/shared/i18n/use-translation';
import {
  ConversationInput,
  type GemieSuggestion,
  GemieThread,
  GemieWelcomeMessage,
  useComposerSuggestions,
  useLabels,
  useSuggestionQuery,
} from '@gemies/sdk';
import type { Message } from '@gemies/sdk/model';
import { AiChatContainer, type AiChatThreadHandle } from '@oxy.so/bloom/ai-chat';
import { useLocalSearchParams } from 'expo-router';
import { useCallback, useMemo, useRef, useState } from 'react';

const SUGGESTIONS: readonly GemieSuggestion[] = [
  { id: 'plan', text: 'Ayúdame a planificar las tareas de esta semana' },
  { id: 'ideas', text: 'Dame ideas para el próximo encuentro del equipo' },
  { id: 'notes', text: 'Resume mis notas de la reunión' },
  { id: 'reply', text: 'Escribe una respuesta para [nombre]', template: true },
];

export default function NewChatFixture() {
  return (
    <ChatLabelsProvider>
      <NewChatDemo />
    </ChatLabelsProvider>
  );
}

function NewChatDemo() {
  const { t, greetingNamed } = useLabels();
  const { t: translate } = useTranslation();
  const { intent } = useLocalSearchParams<{ intent?: string }>();
  const [draft, setDraft] = useState(() =>
    intent === 'agent' ? translate('agents.createViaChat') : '',
  );
  const [messages, setMessages] = useState<Message[]>([]);
  const threadRef = useRef<AiChatThreadHandle | null>(null);
  const nextTurn = useRef(0);
  const firstTurn = messages.length === 0;
  const query = useSuggestionQuery(draft, firstTurn);
  const matches = useMemo(() => {
    const search = query.toLocaleLowerCase();
    return search === ''
      ? []
      : SUGGESTIONS.filter(({ text }) => text.toLocaleLowerCase().includes(search));
  }, [query]);

  const send = useCallback((value: string) => {
    const text = value.trim();
    if (text === '') return;
    const id = ++nextTurn.current;
    const createdAt = new Date().toISOString();
    setDraft('');
    setMessages((current) => [
      ...current,
      { id: `note-${id}`, role: 'user', content: text, createdAt },
      {
        id: `reply-${id}`,
        role: 'assistant',
        content: 'Claro. Empecemos por lo más urgente.',
        createdAt,
      },
    ]);
  }, []);
  const pick = useCallback(
    ({ text, template }: GemieSuggestion) => {
      if (template) setDraft(text);
      else send(text);
    },
    [send],
  );
  const suggestions = useComposerSuggestions({
    draft,
    enabled: firstTurn,
    welcome: SUGGESTIONS,
    matches,
    onPick: pick,
  });

  return (
    <AiChatContainer
      title={t('chat.newChat')}
      floatingChrome
      composer={
        <ConversationInput
          value={draft}
          onValueChange={setDraft}
          onSubmit={() => send(draft)}
          onKeyPress={suggestions.onKeyPress}
          suggestions={{ ...suggestions, onPick: pick }}
          disableKeyboardAvoidance
        />
      }
    >
      <GemieThread
        messages={messages}
        isLoading={false}
        threadRef={threadRef}
        empty={<GemieWelcomeMessage greeting={greetingNamed('Nate')} />}
        readOnly
      />
    </AiChatContainer>
  );
}
