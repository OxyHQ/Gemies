import { ChatTopToolbar } from '@oxy.so/bloom/chat-screen';
import { useCallback, useEffect, useMemo, useState } from 'react';
import { BackHandler, Platform } from 'react-native';
import { copyText } from '../../lib/clipboard';
import { useLabels } from '../../lib/labels';
import type { Message } from '../../runtime/types';
import { orderedSelection } from '../../runtime/thread/ordered-selection.generated';
import { useTimelineShape } from '../../hooks/useTimelineWindow';

import { type BubblePart, type Selection, selectionKey } from './message-selection-context';

const NONE = new Map<string, BubblePart>();
const NO_HISTORY: readonly Message[] = [];

export function useMessageSelection(
  scope: string | undefined,
  messages: readonly Message[],
  history: readonly Message[] = NO_HISTORY,
): Selection {
  const { t } = useLabels();
  const [state, setState] = useState({ scope, parts: NONE });
  const parts = state.scope === scope ? state.parts : NONE;
  const active = parts.size > 0;
  const live = useTimelineShape(active ? messages : NO_HISTORY);
  const earlier = useTimelineShape(active ? history : NO_HISTORY);
  const clear = useCallback(
    () => setState((prev) => (prev.parts.size ? { scope, parts: NONE } : prev)),
    [scope],
  );
  const toggle = useCallback(
    (part: BubblePart) => {
      setState((prev) => {
        const next = new Map(prev.scope === scope ? prev.parts : NONE);
        const key = selectionKey(part);
        if (!next.delete(key)) next.set(key, part);
        return { scope, parts: next };
      });
    },
    [scope],
  );

  // Reuse the transcript index across taps and text deltas. A live copy of a
  // paged message determines its position when history and live rows overlap.
  const positions = useMemo(() => {
    const byId = new Map<string, number>();
    earlier.forEach((row, index) => byId.set(row.id, index));
    live.forEach((row, index) => byId.set(row.id, earlier.length + index));
    return byId;
  }, [earlier, live]);
  const ordered = useMemo(
    () => orderedSelection([...parts.values()], (id) => positions.get(id)),
    [parts, positions],
  );
  useEffect(() => {
    if (state.scope === scope && ordered.length === parts.size) return;
    setState({ scope, parts: new Map(ordered.map((part) => [selectionKey(part), part])) });
  }, [state.scope, scope, ordered, parts]);

  useEffect(() => {
    if (!active) return;
    if (Platform.OS === 'android') {
      const handler = BackHandler.addEventListener('hardwareBackPress', () => {
        clear();
        return true;
      });
      return () => handler.remove();
    }
    if (Platform.OS !== 'web' || typeof document === 'undefined') return;
    const handleEscape = (event: KeyboardEvent) => {
      if (event.key !== 'Escape' || event.defaultPrevented) return;
      event.preventDefault();
      clear();
    };
    document.addEventListener('keydown', handleEscape);
    return () => document.removeEventListener('keydown', handleEscape);
  }, [active, clear]);

  const copy = useMemo(() => {
    const text = ordered
      .map((part) => part.text)
      .filter(Boolean)
      .join('\n');
    if (!text) return undefined;
    return () => {
      void copyText(text, t).then((success) => {
        if (success) setState((prev) => (prev.parts === parts ? { scope, parts: NONE } : prev));
      });
    };
  }, [ordered, parts, scope, t]);
  return useMemo(() => ({ parts, toggle, clear, copy }), [parts, toggle, clear, copy]);
}

export function MessageSelectionTopToolbar({ selection }: { selection: Selection }) {
  const { t } = useLabels();
  return (
    <ChatTopToolbar
      title=""
      selectionCount={selection.parts.size}
      onClearSelection={selection.clear}
      clearSelectionLabel={t('chat.cancelMessageSelection')}
      formatSelectionCount={(count) => t('chat.selectedMessages', { count })}
      onCopy={selection.copy}
      copyLabel={t('chat.copySelectedMessages')}
      divider={false}
      testID="gemie-message-selection"
    />
  );
}
