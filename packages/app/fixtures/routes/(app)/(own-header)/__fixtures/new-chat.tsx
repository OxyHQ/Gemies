import { KeyboardFrame } from '@/features/chat/ui/chat-workspace';
import { AliaWelcomeHeader, renderAliaWelcome } from '@/features/chat/ui/alia-welcome';
import { ChatLabelsProvider } from '@/features/chat/ui/chat-labels-provider';
import { useAliaComposer } from '@/features/chat/ui/composer/use-alia-composer';
import { useTranslation } from '@/shared/i18n/use-translation';
import { useColorScheme } from '@/shared/platform/useColorScheme';
import { AmbientField, ConversationInput, GemieThread, useLabels } from '@gemies/sdk';
import type { Message } from '@gemies/sdk/model';
import { AiChatContainer, type AiChatThreadHandle } from '@oxy.so/bloom/ai-chat';
import { useLocalSearchParams } from 'expo-router';
import { useRef, useState, type ComponentRef } from 'react';
import type { TextInput } from 'react-native';

export default function NewChatFixture() {
  return (
    <ChatLabelsProvider>
      <KeyboardFrame>
        <NewChatDemo />
      </KeyboardFrame>
    </ChatLabelsProvider>
  );
}

function NewChatDemo() {
  const { t } = useLabels();
  const { t: translate } = useTranslation();
  const { isDarkColorScheme } = useColorScheme();
  const { intent } = useLocalSearchParams<{ intent?: string }>();
  const [draft, setDraft] = useState(() =>
    intent === 'agent' ? translate('agents.createViaChat') : '',
  );
  const [readingWelcome, setReadingWelcome] = useState(false);
  const [messages, setMessages] = useState<Message[]>([]);
  const threadRef = useRef<AiChatThreadHandle | null>(null);
  const inputRef = useRef<ComponentRef<typeof TextInput> | null>(null);
  const controls = useAliaComposer({ draft: 'surface:welcome-preview' });

  function insertDraft(text: string) {
    setDraft((current) => (current.trim() ? `${current}\n${text}` : text));
    inputRef.current?.focus();
  }

  function send() {
    const content = draft.trim();
    if (!content) return;
    const createdAt = new Date().toISOString();
    setMessages((current) => [
      ...current,
      { id: `note-${current.length}`, role: 'user', content, createdAt },
      {
        id: `reply-${current.length}`,
        role: 'assistant',
        content: 'Claro. Empecemos por lo más urgente.',
        createdAt,
      },
    ]);
    setDraft('');
    controls.clearDraft();
  }

  return (
    <AiChatContainer
      title={t('chat.newChat')}
      header={messages.length === 0 ? <AliaWelcomeHeader reading={readingWelcome} /> : undefined}
      floatingChrome
      background={<AmbientField isDarkMode={isDarkColorScheme} intensity={1} />}
      composer={
        <ConversationInput
          {...controls.props}
          value={draft}
          onValueChange={setDraft}
          onSubmit={send}
          inputRef={inputRef}
          disableKeyboardAvoidance
        />
      }
    >
      <GemieThread
        messages={messages}
        isLoading={false}
        threadRef={threadRef}
        emptyScreen={renderAliaWelcome(insertDraft, setReadingWelcome)}
        readOnly
      />
    </AiChatContainer>
  );
}
