import { useCallback, useMemo, useRef, useState } from 'react';
import { findMatches, stepMatch, threadTurns } from '../runtime/thread/thread-find';
import type { Message } from '../runtime/types';

/** Ask the thread to bring a row into view. `request` tells two asks for the same row apart. */
export interface ThreadJumpTarget {
  id: string;
  request: number;
}

interface NavigationState {
  panel: 'find' | 'turns' | null;
  query: string;
  /** The match the reader is on, by message id: ids survive the rows changing around it. */
  activeId: string | null;
  jump: ThreadJumpTarget | null;
  /** Bumped each time find is asked for, so an open bar takes the caret back. */
  focusRequest: number;
}

const CLOSED: NavigationState = {
  panel: null,
  query: '',
  activeId: null,
  jump: null,
  focusRequest: 0,
};

const NOTHING: readonly string[] = [];

const jumpTo = (current: NavigationState, id: string): ThreadJumpTarget => ({
  id,
  request: (current.jump?.request ?? 0) + 1,
});

/**
 * Moving around a long thread: the find bar's query and current match, the list of turns, and the
 * row either of them asks the thread to show.
 *
 * Matches are numbered in reading order and a search starts on the newest, which is where the
 * reader already is. Only something the person does moves the thread: a reply streaming in can
 * add a match, and never scrolls to it.
 */
export function useThreadNavigation(rows: readonly Message[], conversationId: string | undefined) {
  const [state, setState] = useState<NavigationState & { owner: string | undefined }>({
    ...CLOSED,
    owner: conversationId,
  });
  // Another conversation has other words: nothing found or listed carries over.
  if (state.owner !== conversationId) setState({ ...CLOSED, owner: conversationId });

  // Read through a ref by the actions, which must not change identity per streamed token.
  const latestRows = useRef(rows);
  latestRows.current = rows;

  const finding = state.panel === 'find';
  const matches = useMemo(
    () => (finding ? findMatches(rows, state.query) : NOTHING),
    [finding, rows, state.query],
  );
  const found = state.activeId === null ? -1 : matches.indexOf(state.activeId);
  // A match that is gone (the reply was edited or regenerated) hands over to the newest.
  const current = found === -1 ? matches.length - 1 : found;

  const turns = useMemo(
    () => (state.panel === 'turns' ? threadTurns(rows) : []),
    [state.panel, rows],
  );

  const openFind = useCallback(() => {
    setState((s) => ({
      ...(s.panel === 'find' ? s : { ...CLOSED, owner: s.owner, jump: s.jump }),
      panel: 'find',
      focusRequest: s.focusRequest + 1,
    }));
  }, []);
  const openTurns = useCallback(() => {
    setState((s) => ({ ...CLOSED, owner: s.owner, jump: s.jump, panel: 'turns' }));
  }, []);
  const close = useCallback(() => {
    setState((s) =>
      s.panel === null ? s : { ...CLOSED, owner: s.owner, jump: s.jump, panel: null },
    );
  }, []);

  const setQuery = useCallback((query: string) => {
    const newest = findMatches(latestRows.current, query).at(-1) ?? null;
    setState((s) => ({
      ...s,
      query,
      activeId: newest,
      jump: newest === null ? s.jump : jumpTo(s, newest),
    }));
  }, []);

  const step = useCallback((delta: 1 | -1) => {
    setState((s) => {
      const ids = findMatches(latestRows.current, s.query);
      const at = s.activeId === null ? -1 : ids.indexOf(s.activeId);
      const next = ids[stepMatch(at === -1 ? ids.length - 1 : at, delta, ids.length)];
      return next === undefined ? s : { ...s, activeId: next, jump: jumpTo(s, next) };
    });
  }, []);
  const older = useCallback(() => step(-1), [step]);
  const newer = useCallback(() => step(1), [step]);

  /** Land on a turn from the list, and close the list over it. */
  const jumpToTurn = useCallback((id: string) => {
    setState((s) => ({ ...CLOSED, owner: s.owner, panel: null, jump: jumpTo(s, id) }));
  }, []);

  return {
    panel: state.panel,
    query: state.query,
    /** How many loaded messages hold the query. */
    total: matches.length,
    /** The current match's position, counted from 0 in reading order; -1 with none. */
    current,
    /** The message the thread marks: the current match, while find is open. */
    highlightedId: matches[current] ?? null,
    jump: state.jump,
    focusRequest: state.focusRequest,
    turns,
    openFind,
    openTurns,
    close,
    setQuery,
    older,
    newer,
    jumpToTurn,
  };
}

export type ThreadNavigation = ReturnType<typeof useThreadNavigation>;
