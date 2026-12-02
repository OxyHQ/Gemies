import type { ReactionPicker } from '@oxy.so/bloom/chat-composer';
import { createContext, useContext } from 'react';

/**
 * Bloom's emoji bar, which a bubble's react button opens (`ChatBubble`). It is the only part of
 * `@oxy.so/bloom/chat-composer` the conversation draws.
 *
 * Every entry but `@gemies/sdk/ask/lean` brings Bloom's own (`./default-reaction-picker`, imported
 * for its effect next to the chat). `@gemies/sdk/ask/lean` brings none, so a host on it hands its
 * own (`reactionPicker` on the provider): an app that loads Bloom's composer behind an `import()`
 * of its own keeps it out of its first paint instead of sharing it between its chunk and the
 * sheet's. With none, a bubble has no react button; the reactions it already has still show.
 */
export type GemieReactionPicker = typeof ReactionPicker;

let fallback: GemieReactionPicker | null = null;

/** Called once by `./default-reaction-picker`, the only SDK module that imports the picker. */
export function provideDefaultReactionPicker(picker: GemieReactionPicker): void {
  fallback = picker;
}

const ReactionPickerContext = createContext<GemieReactionPicker | null>(null);

/** The host's own picker (`reactionPicker`), over the entry's default. */
export const GemieReactionPickerProvider = ReactionPickerContext.Provider;

/** The picker to draw with: the host's, else the entry's default; `null` when there is neither. */
export function useReactionPicker(): GemieReactionPicker | null {
  return useContext(ReactionPickerContext) ?? fallback;
}
