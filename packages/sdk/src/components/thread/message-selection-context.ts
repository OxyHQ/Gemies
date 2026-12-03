import { createContext, useContext } from 'react';

export interface BubblePart {
  messageId: string;
  index: number;
  text: string;
}

export const selectionKey = ({ messageId, index }: BubblePart) =>
  JSON.stringify([messageId, index]);
export interface Selection {
  parts: ReadonlyMap<string, BubblePart>;
  toggle: (part: BubblePart) => void;
  clear: () => void;
  copy?: () => void;
}

/** Each transcript owns its selection, including the read-only exchange opened over a chat. */
export const MessageSelectionContext = createContext<Selection | null>(null);
export const useMessageSelectionContext = () => useContext(MessageSelectionContext);
export const isPartSelected = (selection: Selection, part: BubblePart) =>
  selection.parts.has(selectionKey(part));
