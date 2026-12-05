import { ConversationInput, GemieThread, GemieWelcomeMessage, useLabels } from '@gemies/sdk';
import type { Message } from '@gemies/sdk/model';
import { AiChatContainer, type AiChatThreadHandle } from '@oxy.so/bloom/ai-chat';
import { useCallback, useEffect, useRef, useState, type ComponentRef, type ReactNode } from 'react';
import { Platform, type TextInput } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { KeyboardSafeAreaFloor } from '../../sdk/src/lib/keyboard';

interface PreviewConversation {
  id: string;
  title: string;
  updatedAt: string;
  messages: Message[];
}

function initialHistory(spanish: boolean): PreviewConversation[] {
  const createdAt = new Date().toISOString();
  return [
    {
      id: 'demo-weekend',
      title: spanish ? 'Ideas para el fin de semana' : 'Weekend ideas',
      updatedAt: createdAt,
      messages: [
        {
          id: 'weekend-1',
          role: 'user',
          content: spanish ? '¿Qué hacemos el sábado?' : 'What should we do on Saturday?',
          createdAt,
        },
        {
          id: 'weekend-2',
          role: 'assistant',
          content: spanish
            ? 'Podemos pasear por el río por la mañana y pasar por el mercado de camino a casa.'
            : 'We could walk along the river in the morning and stop at the market on the way home.',
          createdAt,
        },
      ],
    },
  ];
}

interface PreviewSession {
  history: PreviewConversation[];
  id?: string;
  turn: number;
}

function initialSession(spanish: boolean, resumeKey?: string): PreviewSession {
  if (resumeKey && Platform.OS === 'web' && typeof window !== 'undefined') {
    try {
      const saved = window.sessionStorage.getItem(resumeKey);
      if (saved) {
        const state: PreviewSession = JSON.parse(saved);
        if (
          Number.isSafeInteger(state.turn) &&
          Array.isArray(state.history) &&
          state.history.every((c) => typeof c?.id === 'string' && Array.isArray(c.messages))
        ) {
          return state;
        }
      }
    } catch {
      /* Storage may be disabled for this browser tab. */
    }
  }
  return { history: initialHistory(spanish), turn: 0 };
}

/** Only a live preview update saves a one-time snapshot of the chats in this tab. */
export function usePreviewChat(locale: string, initialDraft = '', resumeKey?: string) {
  const spanish = locale.startsWith('es');
  const [session, setSession] = useState(() => initialSession(spanish, resumeKey));
  const [draft, setDraft] = useState(initialDraft);
  const { id, history } = session;
  const appendDraft = useCallback((text: string) => {
    setDraft((previous) => (previous.trim() ? `${previous}\n${text}` : text));
  }, []);
  useEffect(() => {
    if (!resumeKey || Platform.OS !== 'web' || typeof window === 'undefined') return;
    try {
      window.sessionStorage.removeItem(resumeKey);
    } catch {
      /* Storage is optional. */
    }
    const save = () => {
      try {
        window.sessionStorage.setItem(resumeKey, JSON.stringify(session));
      } catch {
        /* Optional. */
      }
    };
    window.addEventListener('alia-preview:will-reload', save);
    return () => window.removeEventListener('alia-preview:will-reload', save);
  }, [resumeKey, session]);

  const open = (next?: string) => {
    setSession((current) => ({ ...current, id: next }));
    setDraft('');
  };
  const send = (value: string) => {
    const text = value.trim();
    if (!text) return;
    const createdAt = new Date().toISOString();
    const reply = spanish
      ? 'Claro. ¿Qué te gustaría priorizar?'
      : 'Sure. What would you like to prioritize?';
    setDraft('');
    setSession((current) => {
      const turn = current.turn + 1;
      const target = current.id ?? `preview-${turn}`;
      const prev = current.history.find((entry) => entry.id === target);
      const updated: PreviewConversation = {
        id: target,
        title: prev?.title ?? text,
        updatedAt: createdAt,
        messages: [
          ...(prev?.messages ?? []),
          { id: `note-${turn}`, role: 'user', content: text, createdAt },
          { id: `reply-${turn}`, role: 'assistant', content: reply, createdAt },
        ],
      };
      return {
        id: target,
        turn,
        history: [updated, ...current.history.filter((entry) => entry.id !== target)],
      };
    });
  };
  return {
    draft,
    setDraft,
    appendDraft,
    history,
    id,
    open,
    send,
    current: history.find((entry) => entry.id === id),
  };
}

export function NewChatPreview({
  chat,
  topToolbar,
  background,
  voiceButton,
  voiceControls,
  renderWelcomeScreen,
  detached,
}: {
  chat: ReturnType<typeof usePreviewChat>;
  topToolbar?: ReactNode;
  background?: ReactNode;
  voiceButton?: ReactNode;
  voiceControls?: ReactNode;
  detached: boolean;
  renderWelcomeScreen: (insertDraft: (text: string) => void) => ReactNode;
}) {
  const { t, greetingNamed } = useLabels();
  const { bottom } = useSafeAreaInsets();
  const bottomInset = Platform.OS !== 'web' && !detached ? bottom : 0;
  const { draft, setDraft, appendDraft, send, current } = chat;
  const threadRef = useRef<AiChatThreadHandle | null>(null);
  const showDeck = !current && !voiceControls;
  const inputRef = useRef<ComponentRef<typeof TextInput> | null>(null);
  const insertDraft = useCallback(
    (text: string) => {
      appendDraft(text);
      inputRef.current?.focus();
    },
    [appendDraft],
  );
  return (
    <AiChatContainer
      title={topToolbar ? undefined : t('chat.newChat')}
      topToolbar={topToolbar}
      background={background}
      surface={!topToolbar}
      floatingChrome
      composer={
        <>
          {voiceControls ?? (
            <ConversationInput
              inputRef={inputRef}
              value={draft}
              onValueChange={setDraft}
              onSubmit={() => send(draft)}
              emptyAction={voiceButton}
              disableKeyboardAvoidance
            />
          )}
          {bottomInset > 0 ? <KeyboardSafeAreaFloor inset={bottomInset} /> : null}
        </>
      }
    >
      <GemieThread
        messages={current?.messages ?? []}
        isLoading={false}
        threadRef={threadRef}
        emptyScreen={showDeck ? renderWelcomeScreen(insertDraft) : undefined}
        empty={<GemieWelcomeMessage greeting={greetingNamed('Nate')} />}
        readOnly
      />
    </AiChatContainer>
  );
}
