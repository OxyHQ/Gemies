import { useStore, withStore } from '@oxy.so/bloom-data';
import { useCallback, useRef, useLayoutEffect } from 'react';
import { useGemieApi } from './api';
import { ConversationMessages } from './data/conversations';
import { ThreadMessages, threadMessageKey } from './data/threads';
import { isChatMessageMedia } from './message-media';
import { API_ROUTES } from './routes';
import type { ChatPoll, Message } from './types';

function withPoll(message: Pick<Message, 'content'>, poll: ChatPoll): Message['content'] {
  return Array.isArray(message.content)
    ? message.content.map((part) => (part.type === 'poll' ? poll : part))
    : message.content;
}

/** Use the confirmed count and the reader's selection for the live row and paginated history. */
export function usePollVote(
  activeId: string | undefined,
  setMessages: (change: (messages: Message[]) => Message[]) => void,
) {
  const api = useGemieApi();
  const store = useStore();
  const current = useRef(activeId);
  useLayoutEffect(() => {
    current.current = activeId;
    return () => {
      current.current = undefined;
    };
  }, [activeId]);
  return useCallback(
    async (id: string, optionId: string | null, scopedId = activeId) => {
      if (!scopedId) return;
      const { data } = await api.post<{ messageId: string; poll: ChatPoll }>(
        API_ROUTES.conversations.pollVote(scopedId, id),
        { optionId },
      );
      if (data.messageId !== id || data.poll?.type !== 'poll' || !isChatMessageMedia(data.poll))
        throw new Error('Invalid poll response');
      const update = (messages: Message[]) =>
        messages.map((m) => (m.id === id ? { ...m, content: withPoll(m, data.poll) } : m));
      withStore(store, () => {
        store.batch(() => {
          ConversationMessages.patch(scopedId, (held) => ({ messages: update(held.messages) }));
          const cursor = ThreadMessages.lookup('message', threadMessageKey(scopedId, id));
          if (cursor !== undefined)
            ThreadMessages.patch(cursor, (held) => ({ content: withPoll(held, data.poll) }));
        });
      });
      if (scopedId === current.current) setMessages(update);
    },
    [api, activeId, store, setMessages],
  );
}
