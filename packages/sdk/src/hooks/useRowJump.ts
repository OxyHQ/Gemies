import type { AiChatThreadHandle } from '@oxy.so/bloom/ai-chat';
import { type ComponentRef, type RefObject, useCallback, useLayoutEffect, useRef } from 'react';
import type { View } from 'react-native';
import type { ThreadJumpTarget } from './useThreadNavigation';
import { nextFrame } from './useTimelineWindow';

/**
 * A mounted view: a row of the thread, or the list that holds them. An interface rather than an
 * alias, so a declaration that returns one can name it (see `TextInputHandle`).
 */
export interface RowView extends ComponentRef<typeof View> {}

/**
 * The room the find bar takes at the top of the thread, px: its card at its tallest, with the
 * line about unloaded history. The thread keeps that much clear while it marks a match.
 */
export const FIND_BAR_CLEARANCE = 104;

interface Options {
  /** The row asked for, if any. A new `request` asks again. */
  target: ThreadJumpTarget | null | undefined;
  /** Every row's id, in reading order. */
  ids: readonly string[];
  /** Mount the row at this index (`useTimelineWindow.reveal`). */
  reveal: (index: number) => void;
  threadRef: RefObject<AiChatThreadHandle | null>;
  /** Room to leave above the row, px: what floats over the top of the thread. */
  clearance: number;
}

/**
 * Bring a row into view.
 *
 * Bloom's thread scrolls to an offset, not to an index, so the row is first mounted (it may be
 * above the window) and then measured against the list. It is measured when the jump is made
 * rather than remembered from its layout: a row's position changes whenever anything above it
 * does, and on web no layout event says so.
 */
export function useRowJump({ target, ids, reveal, threadRef, clearance }: Options) {
  const rows = useRef(new Map<string, RowView>());
  const listRef = useRef<RowView | null>(null);
  const waiting = useRef<string | null>(null);
  const latest = useRef({ ids, reveal });
  useLayoutEffect(() => {
    latest.current = { ids, reveal };
  });

  const registerRow = useCallback((id: string, node: RowView | null) => {
    if (node === null) rows.current.delete(id);
    else rows.current.set(id, node);
  }, []);

  const request = target?.request;
  const targetId = target?.id;
  useLayoutEffect(() => {
    if (request === undefined || targetId === undefined) return;
    const index = latest.current.ids.indexOf(targetId);
    if (index === -1) return;
    waiting.current = targetId;
    latest.current.reveal(index);
  }, [request, targetId]);

  // After every commit, because the row asked for may mount a render after it was asked for.
  useLayoutEffect(() => {
    const id = waiting.current;
    const row = id === null ? undefined : rows.current.get(id);
    const list = listRef.current;
    if (row === undefined || list === null) return;
    waiting.current = null;
    // A frame later, once the rows revealed with it have laid out.
    nextFrame(() => {
      row.measureLayout(list, (_x, y) => {
        threadRef.current?.scrollToOffset({ offset: Math.max(0, y - clearance) });
      });
    });
  });

  return { listRef, registerRow };
}
