import { createContext, useContext } from 'react';
import type { GemieExchangeAddress } from '../runtime/gemie-conversations';

/**
 * How a card in the thread opens a conversation between gemies (ADR 0042): the chat that draws it
 * shows the conversation read-only over itself (`GemieChatContent`). `null` outside a chat — a
 * shared conversation, for one — where the card opens nothing.
 */
const GemieConversationOpener = createContext<((address: GemieExchangeAddress) => void) | null>(
  null,
);

export const GemieConversationOpenerProvider = GemieConversationOpener.Provider;

export function useOpenGemieConversation(): ((address: GemieExchangeAddress) => void) | null {
  return useContext(GemieConversationOpener);
}
